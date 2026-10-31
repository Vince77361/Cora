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

import { executionFollowup, startExecutionFollowup } from '../lib/cora/execution-followup';
import { stopExecution } from '../lib/cora/execution-stop';

function parent(
  f: ReturnType<typeof fixture>,
  key = 'parent',
  state = 'failed',
  error = 'AI_OUTPUT_FORMAT',
  kind: 'batch' | 'revision' = 'batch',
  extra = {}
) {
  const data = { campaignId: f.selected.id, campaignVersion: 2, ...extra },
    r = f.p.reserve(f.u.id, f.c.id, key, kind, data, Date.now());
  if (state !== 'running') f.p.finish(f.u.id, r.id, state, error, data, Date.now());
  return f.p.runById(f.u.id, f.c.id, r.id)!;
}
function payload(f: ReturnType<typeof fixture>, id: string) {
  const v = executionFollowup(f.s, f.u.id, f.c.id, id);
  return {
    action: 'followup',
    clientId: f.c.id,
    id,
    context: v.context,
    campaign: { id: v.campaign.id, version: v.campaign.version },
    confirm: true,
  };
}
test('preview is scoped/current/side effect free, ignores original raw instructions and never expires a running record', () => {
  const f = fixture();
  try {
    const r = parent(f, 'parent', 'failed', 'AI_OUTPUT_FORMAT', 'batch', {
        prompt: 'PRIVATE_PROMPT',
        inputSnapshot: { version: 1, note: 'PRIVATE_NOTE' },
      }),
      old = f.p.runById(f.u.id, f.c.id, r.id),
      profile = f.p.profile(f.u.id, f.c.id);
    const v = executionFollowup(f.s, f.u.id, f.c.id, r.id);
    assert.equal(v.canStart, true);
    assert.equal(v.count, 1);
    assert.equal(v.slideCount, 3);
    assert.deepEqual(v.sources, [{ id: 'fact', title: '확인 자료' }]);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_/);
    assert.match(v.context, /^[a-f0-9]{64}$/);
    assert.equal(v.context, executionFollowup(f.s, f.u.id, f.c.id, r.id).context);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), old);
    assert.deepEqual(f.p.profile(f.u.id, f.c.id), profile);
    const stale = f.p.reserve(f.u.id, f.c.id, 'running', 'batch', {}, Date.now() - 20 * 60000);
    assert.ok(executionFollowup(f.s, f.u.id, f.c.id, r.id).blockers.some(b => b.code === 'BUSY'));
    assert.equal(f.p.runById(f.u.id, f.c.id, stale.id)?.state, 'running');
  } finally {
    f.s.close();
  }
});
test('new batch reserves exactly once, concurrent/late duplicate is idempotent even after context changes and parent is preserved', async () => {
  const f = fixture();
  try {
    const r = parent(f),
      b = payload(f, r.id),
      old = f.p.runById(f.u.id, f.c.id, r.id);
    let calls = 0,
      release!: () => void;
    const wait = new Promise<void>(resolve => (release = resolve)),
      deps = {
        generate: async () => {
          calls++;
          await wait;
          return f.generate();
        },
      };
    const first = startExecutionFollowup(f.s, f.u.id, b, deps);
    const second = await startExecutionFollowup(f.s, f.u.id, b, deps);
    assert.equal(second.reused, true);
    assert.equal(second.state, 'running');
    release();
    const done = await first;
    assert.equal(done.id, second.id);
    assert.equal(done.state, 'succeeded');
    assert.equal(calls, 1);
    assert.equal(f.p.callCount(f.u.id, f.c.id, Date.now()), 2);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), old);
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(f.u.id, f.c.id, { ...profile.settings, count: 3 }, profile.version, Date.now());
    assert.equal((await startExecutionFollowup(f.s, f.u.id, b, deps)).reused, true);
    assert.equal(calls, 1);
    const preview = executionFollowup(f.s, f.u.id, f.c.id, r.id);
    assert.equal(preview.canStart, false);
    assert.equal(preview.previous?.id, done.id);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { id: done.id }).runs[0].followupOf, r.id);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 1);
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('profile/plan/memory/brief/brand changes after consent reject before reservation or provider', async () => {
  const mutations = [
    (f: ReturnType<typeof fixture>) => {
      const p = f.p.profile(f.u.id, f.c.id);
      f.p.saveProfile(f.u.id, f.c.id, { ...p.settings, count: 3 }, p.version, Date.now());
    },
    (f: ReturnType<typeof fixture>) => {
      campaignAction(f.s, f.u.id, f.c.id, {
        action: 'update',
        id: f.selected.id,
        version: 2,
        plan: { ...f.plan, title: '새 구성' },
        stage: 'selected',
        decision: '변경',
      });
    },
    (f: ReturnType<typeof fixture>) => {
      f.p.remember(
        f.u.id,
        f.c.id,
        null as unknown as string,
        'brand',
        'caption',
        '새 말투',
        Date.now()
      );
    },
    (f: ReturnType<typeof fixture>) => {
      const state = strategyState(f.s, f.u.id, f.c.id);
      strategyAction(f.s, f.u.id, f.c.id, {
        action: 'save',
        version: 1,
        draft: {
          ...state.profile.draft,
          answers: { ...state.profile.draft.answers, promise: '새 목표' },
        },
      });
      strategyAction(f.s, f.u.id, f.c.id, { action: 'confirm', version: 2, brandVersion: 1 });
    },
    (f: ReturnType<typeof fixture>) => {
      f.s.clients.save(f.u.id, { ...f.c, voice: '새 말투' }, f.c.id, 1);
    },
  ];
  for (const mutate of mutations) {
    const f = fixture();
    try {
      const r = parent(f),
        b = payload(f, r.id);
      mutate(f);
      let calls = 0;
      await assert.rejects(
        startExecutionFollowup(f.s, f.u.id, b, {
          generate: async () => {
            calls++;
            return f.generate();
          },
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
test('current client/global quota, active work and inventory are rechecked after preview', async () => {
  for (const type of ['client', 'account', 'running', 'inventory']) {
    const f = fixture();
    try {
      const r = parent(f),
        b = payload(f, r.id);
      let calls = 0;
      if (type === 'client') {
        for (let i = 0; i < 2; i++) parent(f, 'limit' + i);
      }
      if (type === 'account') {
        for (let i = 0; i < 10; i++)
          f.s.addScopedItem(f.u.id, f.c2.id, 'run', '합성 호출 예약', {});
      }
      if (type === 'running') parent(f, 'active', 'running');
      if (type === 'inventory') {
        const profile = f.p.profile(f.u.id, f.c.id);
        f.p.saveProfile(
          f.u.id,
          f.c.id,
          { ...profile.settings, maxBacklog: 1 },
          profile.version,
          Date.now()
        );
        const v = payload(f, r.id);
        Object.assign(b, v);
        await prepareBatch(f.s, f.u.id, f.c.id, 'inventory', { generate: f.generate }, false, {
          id: f.selected.id,
          version: 2,
        });
      }
      const v = executionFollowup(f.s, f.u.id, f.c.id, r.id);
      assert.equal(v.canStart, false, type);
      assert.ok(v.blockers.length);
      await assert.rejects(
        startExecutionFollowup(f.s, f.u.id, b, {
          generate: async () => {
            calls++;
            return f.generate();
          },
        }),
        /CALL_LIMIT|BUSY|BACKLOG_LIMIT/
      );
      assert.equal(calls, 0);
      assert.equal(f.p.run(f.u.id, f.c.id, 'followup:' + r.id), null);
    } finally {
      f.s.close();
    }
  }
});
test('unknown/stopped/generic provider failure/running/success/proposal/revision never use this new batch path', async () => {
  for (const [state, error, kind, extra] of [
    ['unknown', 'USER_STOPPED', 'batch', {}],
    ['unknown', 'RUN_EXPIRED', 'batch', {}],
    ['failed', 'PRIVATE_PROVIDER_ERROR', 'batch', {}],
    ['running', '', 'batch', {}],
    ['succeeded', '', 'batch', {}],
    ['failed', 'AI_OUTPUT_FORMAT', 'batch', { campaignProposal: true }],
    ['failed', 'AI_OUTPUT_FORMAT', 'revision', {}],
  ] as const) {
    const f = fixture();
    try {
      const r = parent(f, 'parent', state, error, kind, extra);
      assert.throws(() => executionFollowup(f.s, f.u.id, f.c.id, r.id), /FOLLOWUP_UNAVAILABLE/);
      let calls = 0;
      await assert.rejects(
        startExecutionFollowup(
          f.s,
          f.u.id,
          {
            action: 'followup',
            clientId: f.c.id,
            id: r.id,
            context: 'a'.repeat(64),
            campaign: { id: f.selected.id, version: 2 },
            confirm: true,
          },
          {
            generate: async () => {
              calls++;
              return f.generate();
            },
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
test('owner/scope/confirmation/hash/current selected plan and revoked membership are enforced', async () => {
  const f = fixture();
  try {
    const r = parent(f),
      b = payload(f, r.id);
    let calls = 0;
    const deps = {
      generate: async () => {
        calls++;
        return f.generate();
      },
    };
    assert.throws(() => executionFollowup(f.s, f.other.id, f.c.id, r.id), /NOT_FOUND/);
    assert.throws(() => executionFollowup(f.s, f.u.id, f.c2.id, r.id), /NOT_FOUND/);
    const m = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.throws(() => executionFollowup(f.s, f.editor.id, f.c.id, r.id), /OWNER_REQUIRED/);
    await assert.rejects(startExecutionFollowup(f.s, f.editor.id, b, deps), /OWNER_REQUIRED/);
    for (const bad of [
      { ...b, confirm: false },
      { ...b, context: 'garbage' },
      { ...b, campaign: { id: f.selected.id, version: 2.5 } },
      { ...b, id: '../file' },
    ])
      await assert.rejects(startExecutionFollowup(f.s, f.u.id, bad, deps), /FOLLOWUP_INVALID/);
    await assert.rejects(
      startExecutionFollowup(f.s, f.u.id, { ...b, context: 'a'.repeat(64) }, deps),
      /STALE_CONTEXT/
    );
    await assert.rejects(
      startExecutionFollowup(
        f.s,
        f.u.id,
        { ...b, campaign: { id: 'not-this-plan', version: 2 } },
        deps
      ),
      /STALE_CONTEXT/
    );
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: f.plan,
      stage: 'held',
      decision: '검토',
    });
    const next = executionFollowup(f.s, f.u.id, f.c.id, r.id);
    assert.ok(next.blockers.some(b => b.code === 'PLAN_SELECTION'));
    assert.equal(next.canStart, false);
    assert.equal(calls, 0);
  } finally {
    f.s.close();
  }
});
test('failed child never repeats automatically and stopping child discards late output with parent/reservation intact', async () => {
  const f = fixture();
  try {
    const r = parent(f),
      b = payload(f, r.id);
    let calls = 0;
    const deps = {
      generate: async () => {
        calls++;
        throw new Error('AI_OUTPUT_FORMAT');
      },
    };
    await assert.rejects(startExecutionFollowup(f.s, f.u.id, b, deps), /AI_OUTPUT_FORMAT/);
    const again = await startExecutionFollowup(f.s, f.u.id, b, deps);
    assert.equal(again.state, 'failed');
    assert.equal(again.reused, true);
    assert.equal(calls, 1);
    assert.equal(executionFollowup(f.s, f.u.id, f.c.id, r.id).canStart, false);
    const next = payload(f, again.id);
    let release!: () => void;
    const wait = new Promise<void>(resolve => (release = resolve));
    const promise = startExecutionFollowup(f.s, f.u.id, next, {
        generate: async () => {
          calls++;
          await wait;
          return f.generate();
        },
      }),
      child = f.p.run(f.u.id, f.c.id, 'followup:' + again.id)!;
    stopExecution(f.s, f.u.id, { action: 'stop', clientId: f.c.id, id: child.id, confirm: true });
    release();
    await assert.rejects(promise, /RUN_STOPPED/);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'failed');
    assert.equal(f.p.callCount(f.u.id, f.c.id, Date.now()), 3);
    assert.equal(calls, 2);
  } finally {
    f.s.close();
  }
});
test('cold restart duplicate keeps lineage/only one invocation and focused scope still rejects generic retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-followup-')),
    db = join(dir, 'studio.sqlite'),
    f = fixture(db);
  let closed = false;
  try {
    const r = parent(f),
      b = payload(f, r.id),
      done = await startExecutionFollowup(f.s, f.u.id, b, { generate: f.generate });
    f.s.close();
    closed = true;
    const reopened = new CoraStore(db);
    try {
      let calls = 0;
      const repeated = await startExecutionFollowup(reopened, f.u.id, b, {
        generate: async () => {
          calls++;
          return f.generate();
        },
      });
      assert.equal(repeated.id, done.id);
      assert.equal(repeated.reused, true);
      assert.equal(calls, 0);
      assert.equal(executionFollowup(reopened, f.u.id, f.c.id, r.id).previous?.id, done.id);
    } finally {
      reopened.close();
    }
    assert.equal(releaseDenial('/api/cora/executions', 'POST', { action: 'followup' }), null);
    assert.ok(releaseDenial('/api/cora/executions', 'POST', { action: 'retry' }));
  } finally {
    if (!closed) f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
