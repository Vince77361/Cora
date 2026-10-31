import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { executionHistory, executionStatus } from '../lib/cora/executions';
import { preparationModules, prepareBatch, revisePrepared } from '../lib/cora/preparation-service';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, proposeCampaign } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { releaseDenial } from '../lib/cora/release';
import { executionDetail, executionInput } from '../lib/cora/execution-detail';

function fixture(database = ':memory:') {
  const s = new CoraStore(database),
    u = s.signup('owner@s9.test', 'synthetic-password'),
    other = s.signup('other@s9.test', 'synthetic-password'),
    editor = s.signup('editor@s9.test', 'synthetic-password');
  const input = {
      name: '합성 자료실',
      audience: '운영자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '교육',
      avoid: '성과 보장',
      accent: '#205b4a',
    },
    c = s.clients.save(u.id, input),
    c2 = s.clients.save(u.id, { ...input, name: '다른 합성 고객사' });
  strategyAction(s, u.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
      knowledge: [
        {
          id: 'fact',
          title: '확인 자료',
          text: '합성 자료실은 질문과 출처를 함께 기록합니다.',
          url: '',
          enabled: true,
        },
      ],
    },
  });
  strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, u.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '출처는 어디서 확인할까?',
      readerQuestion: '무슨 사실을 사용할까?',
      angle: '출처 확인',
      outline: '질문, 확인된 자료, 행동',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const v = campaignAction(s, u.id, c.id, {
    action: 'create',
    requestKey: 'create',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, u.id, c.id, {
    action: 'update',
    id: v.id,
    version: 1,
    stage: 'selected',
    decision: '자료로 답할 수 있다',
    plan,
  }).entry;
  const { p } = preparationModules(s);
  const generate = async () => ({
    text: JSON.stringify({
      candidates: [
        {
          title: '출처 확인 기준',
          reason: '독자 질문',
          sourceIds: ['strategy:' + brief.id + ':fact'],
          slides: [0, 1, 2].map(i => ({ headline: '기준 ' + i, body: '확인된 내용 ' + i })),
          caption: '원문을 확인하세요.',
        },
      ],
    }),
    provider: 'contract-fixture',
    model: 'fixture',
    cost: null,
  });
  return { s, u, other, editor, c, c2, p, brief, plan, selected, generate };
}

import { campaignFollowup, startCampaignFollowup } from '../lib/cora/campaign-followup';
import { proposalFollowupKey } from '../lib/cora/campaign-followup-context';
import { campaignState } from '../lib/cora/campaign';
import { stopExecution } from '../lib/cora/execution-stop';
function failed(
  f: ReturnType<typeof fixture>,
  state = 'failed',
  error = 'AI_OUTPUT_FORMAT',
  proposal = true
) {
  const data = {
      campaignProposal: proposal,
      briefId: f.brief.id,
      prompt: 'PRIVATE_OLD_PROMPT',
      sourceIds: ['PRIVATE_OLD_SOURCE'],
      feedbackRefs: [{ id: 'PRIVATE_OLD_FEEDBACK', version: 8 }],
    },
    r = f.p.reserve(f.u.id, f.c.id, 'old', 'batch', data, Date.now());
  if (state !== 'running') f.p.finish(f.u.id, r.id, state, error, data, Date.now());
  return r.id;
}
function payload(f: ReturnType<typeof fixture>, id: string) {
  const v = campaignFollowup(f.s, f.u.id, f.c.id, id);
  return {
    action: 'proposal-followup',
    clientId: f.c.id,
    id,
    briefId: v.brief.id,
    context: v.context,
    count: v.count,
    sourceIds: v.sourceIds,
    confirm: true,
  };
}
function good(f: ReturnType<typeof fixture>) {
  return {
    text: JSON.stringify({
      plans: [
        {
          ...f.plan,
          outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'],
          title: '새 사실 질문',
        },
      ],
    }),
    provider: 'fixture',
    model: 'fixture',
    cost: 0,
  };
}
test('proposal preview uses latest confirmed sources, excludes old raw input, preserves parent/settings and never expires work', () => {
  const f = fixture();
  try {
    const id = failed(f),
      before = f.p.runById(f.u.id, f.c.id, id),
      v = campaignFollowup(f.s, f.u.id, f.c.id, id);
    assert.equal(v.canStart, true);
    assert.equal(v.count, 1);
    assert.deepEqual(v.sourceIds, ['fact']);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_/);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, id), before);
    const old = f.p.reserve(f.u.id, f.c.id, 'running', 'batch', {}, Date.now() - 700000);
    assert.equal(campaignFollowup(f.s, f.u.id, f.c.id, id).blockers[0].code, 'BUSY');
    assert.equal(f.p.runById(f.u.id, f.c.id, old.id)?.state, 'running');
  } finally {
    f.s.close();
  }
});
test('explicit separate proposal has one child and concurrent/cold duplicate never repeats or changes parent/candidates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proposal-followup-')),
    file = join(dir, 'synthetic.sqlite'),
    f = fixture(file);
  let closed = false;
  try {
    const id = failed(f),
      b = payload(f, id),
      before = f.p.runById(f.u.id, f.c.id, id);
    let calls = 0,
      prompt = '',
      release!: () => void;
    const wait = new Promise<void>(r => (release = r)),
      gen = async (_o: string, p: string) => {
        calls++;
        prompt = p;
        await wait;
        return good(f);
      };
    const first = startCampaignFollowup(f.s, f.u.id, b, gen),
      dupe = await startCampaignFollowup(f.s, f.u.id, b, gen);
    assert.equal(dupe.reused, true);
    release();
    const done = await first;
    assert.equal(done.id, dupe.id);
    assert.equal(done.state, 'succeeded');
    assert.equal(calls, 1);
    assert.doesNotMatch(prompt, /PRIVATE_/);
    assert.match(prompt, /<reviewed-editorial-feedback>\[\]<\/reviewed-editorial-feedback>/);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, id), before);
    assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 2);
    assert.equal(campaignState(f.s, f.u.id, f.c.id).entries[0].stage, 'candidate');
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.callCount(f.u.id, f.c.id, Date.now()), 2);
    assert.equal(f.s.generationCount(f.u.id), 1);
    assert.equal(campaignFollowup(f.s, f.u.id, f.c.id, id).canStart, false);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { id: done.id }).runs[0].followupOf, id);
    f.s.close();
    closed = true;
    const s = new CoraStore(file);
    try {
      assert.equal(
        (
          await startCampaignFollowup(s, f.u.id, b, async () => {
            calls++;
            return good(f);
          })
        ).id,
        done.id
      );
      assert.equal(calls, 1);
    } finally {
      s.close();
    }
  } finally {
    if (!closed) f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('confirmation/source/count/scope errors and private editor cannot reserve or call', async () => {
  const f = fixture();
  try {
    const id = failed(f),
      b = payload(f, id);
    let calls = 0;
    const gen = async () => {
      calls++;
      return good(f);
    };
    const m = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.throws(() => campaignFollowup(f.s, f.editor.id, f.c.id, id), /OWNER_REQUIRED/);
    assert.throws(() => campaignFollowup(f.s, f.other.id, f.c.id, id), /NOT_FOUND/);
    await assert.rejects(startCampaignFollowup(f.s, f.editor.id, b, gen), /OWNER_REQUIRED/);
    for (const change of [
      { confirm: false },
      { sourceIds: [] },
      { sourceIds: ['missing'] },
      { sourceIds: ['fact', 'fact'] },
      { count: 1.5 },
      { count: 4 },
      { context: 'bad' },
      { id: '../x' },
    ])
      await assert.rejects(
        startCampaignFollowup(f.s, f.u.id, { ...b, ...change }, gen),
        /FOLLOWUP_INVALID|STALE_CONTEXT/
      );
    assert.equal(calls, 0);
    assert.equal(f.p.runs(f.u.id, f.c.id).length, 1);
    assert.equal(
      releaseDenial('/api/cora/executions', 'POST', { action: 'proposal-followup' }),
      null
    );
    assert.ok(releaseDenial('/api/cora/executions', 'POST', { action: 'retry' }));
  } finally {
    f.s.close();
  }
});
test('unknown/stopped/generic provider/running/succeeded/non-proposal never qualify', async () => {
  for (const [state, error, proposal] of [
    ['unknown', 'USER_STOPPED', true],
    ['unknown', 'RUN_EXPIRED', true],
    ['failed', 'PROVIDER_FAILURE', true],
    ['running', '', true],
    ['succeeded', '', true],
    ['failed', 'AI_OUTPUT_FORMAT', false],
  ] as const) {
    const f = fixture();
    try {
      const id = failed(f, state, error, proposal);
      assert.throws(() => campaignFollowup(f.s, f.u.id, f.c.id, id), /FOLLOWUP_UNAVAILABLE/);
      let calls = 0;
      await assert.rejects(
        startCampaignFollowup(
          f.s,
          f.u.id,
          {
            action: 'proposal-followup',
            clientId: f.c.id,
            id,
            briefId: f.brief.id,
            count: 1,
            sourceIds: ['fact'],
            context: 'a'.repeat(64),
            confirm: true,
          },
          async () => {
            calls++;
            return good(f);
          }
        ),
        /FOLLOWUP_UNAVAILABLE/
      );
      assert.equal(calls, 0);
    } finally {
      f.s.close();
    }
  }
});
test('changed brief/brand/settings/memory/selection after preview reject with no reservation or call', async () => {
  for (const mode of ['brief', 'brand', 'profile', 'memory', 'selection']) {
    const f = fixture();
    try {
      const id = failed(f),
        b = payload(f, id);
      if (mode === 'brief') {
        const profile = strategyState(f.s, f.u.id, f.c.id).profile;
        strategyAction(f.s, f.u.id, f.c.id, {
          action: 'save',
          version: profile.version,
          draft: { ...profile.draft, answers: { ...profile.draft.answers, promise: '새 목표' } },
        });
        strategyAction(f.s, f.u.id, f.c.id, { action: 'confirm', version: 2, brandVersion: 1 });
      }
      if (mode === 'brand') f.s.clients.save(f.u.id, { ...f.c, voice: '새 말투' }, f.c.id, 1);
      if (mode === 'profile') {
        const v = f.p.profile(f.u.id, f.c.id);
        f.p.saveProfile(f.u.id, f.c.id, { ...v.settings, count: 2 }, v.version, Date.now());
      }
      if (mode === 'memory')
        f.p.remember(
          f.u.id,
          f.c.id,
          null as unknown as string,
          'brand',
          'caption',
          '새 규칙',
          Date.now()
        );
      if (mode === 'selection') b.count = 2;
      let calls = 0;
      await assert.rejects(
        startCampaignFollowup(f.s, f.u.id, b, async () => {
          calls++;
          return good(f);
        }),
        /STALE_CONTEXT/
      );
      assert.equal(calls, 0);
      assert.equal(f.p.runs(f.u.id, f.c.id).length, 1);
    } finally {
      f.s.close();
    }
  }
});
test('current quotas and active work are checked again after preview', async () => {
  for (const mode of ['account', 'client', 'running']) {
    const f = fixture();
    try {
      const id = failed(f),
        b = payload(f, id);
      if (mode === 'account')
        for (let i = 0; i < 10; i++) f.s.addScopedItem(f.u.id, f.c2.id, 'run', '합성 예약', {});
      if (mode === 'client')
        for (let i = 0; i < 2; i++) {
          const r = f.p.reserve(f.u.id, f.c.id, 'limit' + i, 'batch', {}, Date.now());
          f.p.finish(f.u.id, r.id, 'failed', '', {}, Date.now());
        }
      if (mode === 'running') f.p.reserve(f.u.id, f.c.id, 'active', 'batch', {}, Date.now());
      assert.equal(campaignFollowup(f.s, f.u.id, f.c.id, id).canStart, false);
      let calls = 0;
      await assert.rejects(
        startCampaignFollowup(f.s, f.u.id, b, async () => {
          calls++;
          return good(f);
        }),
        /CALL_LIMIT|BUSY/
      );
      assert.equal(calls, 0);
      assert.equal(f.p.run(f.u.id, f.c.id, 'campaign-ideas:' + proposalFollowupKey(id)), null);
    } finally {
      f.s.close();
    }
  }
});
test('failed child is retained and identical delivery never retries automatically', async () => {
  const f = fixture();
  try {
    const id = failed(f),
      b = payload(f, id);
    let calls = 0;
    const gen = async () => {
      calls++;
      return { ...good(f), text: 'broken json' };
    };
    await assert.rejects(startCampaignFollowup(f.s, f.u.id, b, gen), /AI_OUTPUT_FORMAT/);
    const repeat = await startCampaignFollowup(f.s, f.u.id, b, gen);
    assert.equal(repeat.state, 'failed');
    assert.equal(repeat.reused, true);
    assert.equal(calls, 1);
    assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
    assert.equal(campaignFollowup(f.s, f.u.id, f.c.id, id).canStart, false);
    assert.equal(f.p.runById(f.u.id, f.c.id, repeat.id)?.data.cost, 0);
  } finally {
    f.s.close();
  }
});
test('stop or brand-memory change during response blocks late candidate creation and preserves receipt/parent', async () => {
  for (const mode of ['stop', 'memory']) {
    const f = fixture();
    try {
      const id = failed(f),
        b = payload(f, id),
        before = f.p.runById(f.u.id, f.c.id, id);
      let release!: () => void;
      const wait = new Promise<void>(r => (release = r)),
        first = startCampaignFollowup(f.s, f.u.id, b, async () => {
          await wait;
          return good(f);
        });
      const child = f.p.run(f.u.id, f.c.id, 'campaign-ideas:' + proposalFollowupKey(id))!;
      if (mode === 'stop')
        stopExecution(f.s, f.u.id, {
          action: 'stop',
          clientId: f.c.id,
          id: child.id,
          confirm: true,
        });
      else
        f.p.remember(
          f.u.id,
          f.c.id,
          null as unknown as string,
          'brand',
          'caption',
          '새 규칙',
          Date.now()
        );
      release();
      await assert.rejects(first, /RUN_STOPPED|STALE_CONTEXT/);
      assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
      assert.deepEqual(f.p.runById(f.u.id, f.c.id, id), before);
      assert.equal(f.p.runById(f.u.id, f.c.id, child.id)?.data.cost, 0);
    } finally {
      f.s.close();
    }
  }
});
