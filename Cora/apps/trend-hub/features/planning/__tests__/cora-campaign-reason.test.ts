import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { blankAnswers, emptyStrategy } from '@/features/planning/services/strategy-model';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '@/features/planning/services/campaign';
import { planSeed, type ContentPlan } from '@/features/planning/services/campaign-model';
import { preparationModules } from '@/features/planning/services/preparation-service';
import { usageSettlement } from '@/lib/ai/usage-settlement';

function fixture() {
  const s = new CoraStore(':memory:', { moneyBudgetPolicy: null }),
    owner = s.signup('reason@synthetic.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '추천 이유 합성',
    audience: '자료 검토자',
    goal: '원문 확인',
    accent: '#205b4a',
  });
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '사람 방향 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '원문',
        text: '자료실에서는 출처와 사람의 해석을 구분해 기록합니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, client.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, client.id, {
    action: 'confirm',
    version: 1,
    brandVersion: client.version,
  });
  const brief = strategyState(s, owner.id, client.id).briefs[0];
  const plan = {
    ...planSeed(brief),
    title: '사람이 작성 중인 기획',
    readerQuestion: '자료를 어디서 확인할까?',
    angle: '',
    outline: '원문 확인\n다음 행동',
    sourceIds: ['fact'],
    slideCount: 2,
  };
  const historical = campaignAction(s, owner.id, client.id, {
    action: 'create',
    requestKey: 'manual',
    briefId: brief.id,
    plan,
  }).entry;
  const { p } = preparationModules(s);
  usageSettlement(s);
  const db = s.module('reason-inspect', d => d);
  const snapshot = (omit: string[] = []) =>
    JSON.stringify({
      schema: db
        .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
        .all(),
      tables: (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
          name: string;
        }[]
      )
        .filter(r => !omit.includes(r.name))
        .map(r => ({
          name: r.name,
          rows: db.prepare('SELECT * FROM "' + r.name + '" ORDER BY rowid').all(),
        })),
    });
  const proposal = (format: ContentPlan['format'], angle: string, title = '출처 확인 순서') => ({
    ...plan,
    format,
    angle,
    title,
    outlineSteps: ['원문을 확인한다', '해석을 구분한다'],
    sourceQuotes: [{ sourceId: 'fact', quote: draft.knowledge[0].text }],
  });
  return { s, owner, client, brief, historical, p, snapshot, proposal };
}
type Fixture = ReturnType<typeof fixture>;
async function rejectsWholeBatch(
  f: Fixture,
  plans: ReturnType<Fixture['proposal']>[],
  strict = false
) {
  const before = f.snapshot(['preparation_runs', 'work_items', 'usage_settlement_receipts']);
  const input = {
    requestKey: 'missing-reason',
    briefId: f.brief.id,
    count: plans.length,
    sourceIds: ['fact'],
    requireSourceQuotes: strict,
  };
  let calls = 0;
  const generate = async () => {
    calls++;
    return {
      text: JSON.stringify({ plans }),
      provider: 'mock',
      model: 'mock',
      cost: 0,
      providerCost: { currency: 'USD', amount: '0.002', source: 'provider_response' },
    };
  };
  await assert.rejects(
    proposeCampaign(f.s, f.owner.id, f.client.id, input, generate),
    /AI_OUTPUT_FORMAT/
  );
  assert.equal(calls, 1);
  assert.equal(f.snapshot(['preparation_runs', 'work_items', 'usage_settlement_receipts']), before);
  const run = f.p.runs(f.owner.id, f.client.id)[0];
  assert.equal(run.state, 'failed');
  assert.equal(run.error, 'AI_OUTPUT_FORMAT');
  assert.equal(run.data.cost, 0);
  assert.ok(run.data.responseReceiptAt);
  assert.equal('planIds' in run.data, false);
  assert.equal(f.p.callCount(f.owner.id, f.client.id, Date.now()), 1);
  const usageRun = f.s.scopedItems(f.owner.id, f.client.id).find(v => v.kind === 'run')!;
  assert.equal(
    (usageSettlement(f.s).detail(f.owner.id, usageRun.id).layers.provider as { amount: string })
      .amount,
    '0.002'
  );
  assert.equal(f.p.items(f.owner.id, f.client.id).length, 0);
  assert.deepEqual(f.s.list(f.owner.id), []);
  assert.deepEqual(f.s.reviews(f.owner.id), []);
  assert.deepEqual(f.s.publications(f.owner.id), []);
  const final = f.snapshot();
  const replay = await proposeCampaign(f.s, f.owner.id, f.client.id, input, generate);
  assert.equal(replay.reused, true);
  assert.equal(replay.run?.id, run.id);
  assert.equal(calls, 1);
  assert.equal(f.snapshot(), final);
}

test('RF020 a new AI carousel without a recommendation reason is rejected before storing candidates', async () => {
  const f = fixture();
  try {
    await rejectsWholeBatch(f, [f.proposal('carousel', '')]);
  } finally {
    f.s.close();
  }
});
test('RF020 whitespace-only AI video reason cannot become a saved empty explanation', async () => {
  const f = fixture();
  try {
    await rejectsWholeBatch(f, [f.proposal('short_video', ' \n\t　 ')]);
  } finally {
    f.s.close();
  }
});
test('RF020 a missing reason in the second candidate rejects the whole strict-quote batch and retains the charge receipt', async () => {
  const f = fixture();
  try {
    await rejectsWholeBatch(
      f,
      [
        f.proposal('carousel', '독자가 원문을 확인할 수 있도록 한다.'),
        f.proposal('short_video', '', '다른 후보'),
      ],
      true
    );
  } finally {
    f.s.close();
  }
});
test('RF020 distinct carousel and video reasons survive proposal history and export without automatic selection or retry', async () => {
  const f = fixture();
  try {
    const plans = [
      f.proposal('carousel', '독자가 원문과 해석을\n구분하도록 돕는다.'),
      f.proposal('short_video', '출처를 찾는 과정을 장면으로 보여 준다.', '장면으로 확인'),
    ];
    const input = {
      requestKey: 'valid',
      briefId: f.brief.id,
      count: 2,
      sourceIds: ['fact'],
      requireSourceQuotes: true,
    };
    let calls = 0;
    const generate = async () => {
      calls++;
      return { text: JSON.stringify({ plans }), provider: 'mock', model: 'mock', cost: null };
    };
    const out = await proposeCampaign(f.s, f.owner.id, f.client.id, input, generate);
    assert.ok('entries' in out);
    out.entries.forEach((v, i) => {
      assert.equal(v.plan.angle, plans[i].angle);
      assert.equal(v.stage, 'candidate');
      assert.equal(
        campaignState(f.s, f.owner.id, f.client.id, v.id, 1).view?.plan.angle,
        plans[i].angle
      );
      assert.equal(
        campaignExport(f.s, f.owner.id, f.client.id, v.id, 1).request.plan.angle,
        plans[i].angle
      );
    });
    assert.deepEqual(
      campaignState(f.s, f.owner.id, f.client.id, f.historical.id, 1).view,
      f.historical
    );
    assert.equal(f.p.items(f.owner.id, f.client.id).length, 0);
    assert.deepEqual(f.s.list(f.owner.id), []);
    const before = f.snapshot();
    assert.equal(
      (await proposeCampaign(f.s, f.owner.id, f.client.id, input, generate)).reused,
      true
    );
    assert.equal(calls, 1);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('RF020 incomplete human and historical reasons remain editable and reads do not upgrade or rewrite them', () => {
  const f = fixture();
  try {
    const edited = campaignAction(f.s, f.owner.id, f.client.id, {
      action: 'update',
      id: f.historical.id,
      version: 1,
      plan: { ...f.historical.plan, title: '사람이 직접 수정 중' },
      stage: 'held',
      decision: '이유를 검토하는 중',
    }).entry;
    assert.equal(edited.plan.angle, '');
    assert.equal(edited.stage, 'held');
    const before = f.snapshot();
    assert.equal(campaignExport(f.s, f.owner.id, f.client.id, edited.id, 1).request.plan.angle, '');
    const state = campaignState(f.s, f.owner.id, f.client.id, edited.id, 2);
    assert.deepEqual(
      state.history.map(v => v.plan.angle),
      ['', '']
    );
    assert.equal(state.view?.plan.title, '사람이 직접 수정 중');
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
