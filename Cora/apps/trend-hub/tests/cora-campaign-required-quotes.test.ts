import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '../lib/cora/campaign';
import { planSeed, validateProposedContentPlan } from '../lib/cora/campaign-model';
import { PreparationStore } from '../lib/cora/preparation';
import { campaignFollowup, startCampaignFollowup } from '../lib/cora/campaign-followup';
import { stopExecution } from '../lib/cora/execution-stop';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('owner@strictquote.test', 'synthetic-password'),
    other = s.signup('other@strictquote.test', 'synthetic-password');
  const c = s.clients.save(u.id, {
    name: '합성 원문 검수',
    audience: '담당자',
    goal: '자료 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '교육',
    avoid: '성장 보장',
    accent: '#205b4a',
  });
  strategyAction(s, u.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
      knowledge: [
        {
          id: 'fact',
          title: '첫 자료',
          text: '원문 보관은 게시 승인이 아닙니다.',
          enabled: true,
          url: '',
        },
        {
          id: 'second',
          title: '둘째 자료',
          text: '사람이 선택한 자료만 사용합니다.',
          enabled: true,
          url: '',
        },
        { id: 'unused', title: '숨긴 자료', text: 'UNSELECTED_SOURCE', enabled: true, url: '' },
      ],
    },
  });
  strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, u.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '원문 보관과 게시',
      readerQuestion: '보관하면 게시인가?',
      angle: '단계 구분',
      outline: '질문, 자료, 행동',
      sourceIds: ['fact'],
      slideCount: 3,
    };
  const old = campaignAction(s, u.id, c.id, {
      action: 'create',
      requestKey: 'manual',
      briefId: brief.id,
      plan,
    }).entry,
    p = s.module('preparation', db => new PreparationStore(db));
  const input = {
    requestKey: 'strict',
    briefId: brief.id,
    count: 1,
    sourceIds: ['fact'],
    requireSourceQuotes: true,
  };
  const proposal = {
    ...plan,
    outlineSteps: ['독자 질문', '확인된 원문', '사람의 다음 판단'],
    sourceQuotes: [{ sourceId: 'fact', quote: '원문 보관은 게시 승인이 아닙니다.' }],
  };
  const response = (plans: unknown[], cost: number | null = 0) => ({
    provider: 'fixture',
    model: 'fixture',
    cost,
    text: JSON.stringify({ plans }),
  });
  return { s, u, other, c, p, brief, plan, old, input, proposal, response };
}
test('strict mode checks every used source exactly while optional/manual legacy remains compatible', () => {
  const f = fixture();
  try {
    const v = {
      ...f.proposal,
      sourceIds: ['fact', 'second'],
      sourceQuotes: [...f.proposal.sourceQuotes, { sourceId: 'second', quote: '선택한 자료만' }],
    };
    assert.equal(validateProposedContentPlan(v, f.brief, true).sourceQuotes?.length, 2);
    for (const patch of [
      { sourceQuotes: undefined },
      { sourceQuotes: [] },
      { sourceIds: ['fact', 'second'] },
      { sourceQuotes: [{ sourceId: 'fact', quote: '게시 승인을 받았습니다.' }] },
      { sourceQuotes: [...f.proposal.sourceQuotes, ...f.proposal.sourceQuotes] },
      { sourceQuotes: [{ sourceId: 'unused', quote: 'UNSELECTED_SOURCE' }] },
    ])
      assert.throws(
        () => validateProposedContentPlan({ ...f.proposal, ...patch }, f.brief, true),
        /AI_OUTPUT_FORMAT/
      );
    assert.ok(validateProposedContentPlan({ ...f.proposal, sourceQuotes: undefined }, f.brief));
    assert.equal(
      campaignState(f.s, f.u.id, f.c.id, f.old.id).history[0].plan.sourceQuotes,
      undefined
    );
  } finally {
    f.s.close();
  }
});
test('one invalid candidate rejects entire strict batch and retains zero/null receipt with no replay calls', async () => {
  for (const cost of [0, null]) {
    const f = fixture();
    try {
      let calls = 0;
      const b = { ...f.input, count: 2 },
        gen = async () => {
          calls++;
          return f.response(
            [f.proposal, { ...f.proposal, title: '둘째 질문', sourceQuotes: undefined }],
            cost
          );
        };
      await assert.rejects(proposeCampaign(f.s, f.u.id, f.c.id, b, gen), /AI_OUTPUT_FORMAT/);
      const replay = await proposeCampaign(f.s, f.u.id, f.c.id, b, gen);
      assert.equal(calls, 1);
      assert.equal(replay.reused, true);
      assert.equal(replay.run?.state, 'failed');
      assert.equal(replay.run?.data.cost, cost);
      assert.equal(replay.run?.data.requireSourceQuotes, true);
      assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
      assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    } finally {
      f.s.close();
    }
  }
});
test('nonboolean mode and foreign actor reject before reservations; same key changing mode conflicts', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const gen = async () => {
      calls++;
      return f.response([f.proposal]);
    };
    for (const mode of [null, 'true', 1, {}, []])
      await assert.rejects(
        proposeCampaign(f.s, f.u.id, f.c.id, { ...f.input, requireSourceQuotes: mode }, gen),
        /인용 필수/
      );
    await assert.rejects(proposeCampaign(f.s, f.other.id, f.c.id, f.input, gen), /NOT_FOUND/);
    assert.equal(f.p.runs(f.u.id, f.c.id).length, 0);
    const done = await proposeCampaign(f.s, f.u.id, f.c.id, f.input, gen);
    assert.equal(done.run?.state, 'succeeded');
    await assert.rejects(
      proposeCampaign(f.s, f.u.id, f.c.id, { ...f.input, requireSourceQuotes: false }, gen),
      /CONFLICT/
    );
    assert.equal((await proposeCampaign(f.s, f.u.id, f.c.id, f.input, gen)).reused, true);
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('legacy omitted and explicit false replay alike, successful strict prompt isolates selected sources', async () => {
  const f = fixture();
  try {
    let calls = 0,
      prompt = '';
    const legacy = { ...f.input, requireSourceQuotes: undefined };
    await proposeCampaign(f.s, f.u.id, f.c.id, legacy, async () => {
      calls++;
      return f.response([{ ...f.proposal, sourceQuotes: undefined }]);
    });
    assert.equal(
      (
        await proposeCampaign(
          f.s,
          f.u.id,
          f.c.id,
          { ...legacy, requireSourceQuotes: false },
          async () => {
            calls++;
            return f.response([]);
          }
        )
      ).reused,
      true
    );
    await proposeCampaign(f.s, f.u.id, f.c.id, { ...f.input, requestKey: 'new' }, async (_u, p) => {
      prompt = p;
      return f.response([f.proposal]);
    });
    assert.equal(calls, 1);
    assert.match(prompt, /원문 인용 필수 모드/);
    assert.doesNotMatch(prompt, /UNSELECTED_SOURCE/);
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('explicit followup inherits strict rule server-side even with caller relaxation and preserves failed parent', async () => {
  const f = fixture();
  try {
    await assert.rejects(
      proposeCampaign(f.s, f.u.id, f.c.id, f.input, async () =>
        f.response([{ ...f.proposal, sourceQuotes: undefined }])
      ),
      /AI_OUTPUT_FORMAT/
    );
    const parent = f.p.runs(f.u.id, f.c.id)[0],
      before = JSON.stringify(parent),
      v = campaignFollowup(f.s, f.u.id, f.c.id, parent.id, { count: 1, sourceIds: ['fact'] });
    assert.equal(v.requireSourceQuotes, true);
    let calls = 0;
    const b = {
      action: 'proposal-followup',
      clientId: f.c.id,
      id: parent.id,
      briefId: v.brief.id,
      context: v.context,
      count: v.count,
      sourceIds: v.sourceIds,
      confirm: true,
      requireSourceQuotes: false,
    };
    await assert.rejects(
      startCampaignFollowup(f.s, f.u.id, b, async () => {
        calls++;
        return f.response([{ ...f.proposal, sourceQuotes: undefined }]);
      }),
      /AI_OUTPUT_FORMAT/
    );
    const repeat = await startCampaignFollowup(f.s, f.u.id, b, async () => {
      calls++;
      return f.response([f.proposal]);
    });
    assert.equal(calls, 1);
    assert.equal(repeat.reused, true);
    assert.equal(f.p.runById(f.u.id, f.c.id, repeat.id)?.data.requireSourceQuotes, true);
    assert.equal(JSON.stringify(f.p.runById(f.u.id, f.c.id, parent.id)), before);
    assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
  } finally {
    f.s.close();
  }
});
test('stop or brand change during valid strict response blocks application and still records receipt', async () => {
  for (const mode of ['stop', 'brand']) {
    const f = fixture();
    try {
      let release!: () => void;
      const wait = new Promise<void>(r => (release = r)),
        pending = proposeCampaign(f.s, f.u.id, f.c.id, f.input, async () => {
          await wait;
          return f.response([f.proposal]);
        });
      const r = f.p.runs(f.u.id, f.c.id)[0];
      if (mode === 'stop')
        stopExecution(f.s, f.u.id, { action: 'stop', clientId: f.c.id, id: r.id, confirm: true });
      else f.s.clients.save(f.u.id, { ...f.c, voice: '새 말투' }, f.c.id, 1);
      release();
      await assert.rejects(pending, /RUN_STOPPED|STALE_CONTEXT/);
      assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.data.cost, 0);
      assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
    } finally {
      f.s.close();
    }
  }
});
test('strict run and exact quotes survive cold reopen and versioned export without changing manual history', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'required-quotes-')),
    f = fixture(join(dir, 'synthetic.sqlite'));
  let closed = false;
  try {
    const out = await proposeCampaign(f.s, f.u.id, f.c.id, f.input, async () =>
      f.response([f.proposal])
    );
    assert.ok('entries' in out);
    const id = out.entries[0].id;
    f.s.close();
    closed = true;
    const s = new CoraStore(join(dir, 'synthetic.sqlite'));
    try {
      const state = campaignState(s, f.u.id, f.c.id, id);
      assert.equal(state.proposals[0].data.requireSourceQuotes, true);
      assert.deepEqual(
        campaignExport(s, f.u.id, f.c.id, id, 1).request.plan.sourceQuotes,
        f.proposal.sourceQuotes
      );
      assert.equal(state.entries.find(v => v.id === f.old.id)?.version, 1);
      let calls = 0;
      assert.equal(
        (
          await proposeCampaign(s, f.u.id, f.c.id, f.input, async () => {
            calls++;
            return f.response([]);
          })
        ).reused,
        true
      );
      assert.equal(calls, 0);
    } finally {
      s.close();
    }
  } finally {
    if (!closed) f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
