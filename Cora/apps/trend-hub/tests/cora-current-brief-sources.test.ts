import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState, strategyModule } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { prepareBatch, preparationModules } from '../lib/cora/preparation-service';
import { defaults } from '../lib/cora/preparation-model';
import { campaignFollowup, startCampaignFollowup } from '../lib/cora/campaign-followup';
import { productionRequestAction } from '../lib/cora/production-requests';

function fixture() {
  const s = new CoraStore(':memory:'),
    u = s.signup('sources@synthetic.test', 'synthetic-password');
  const c = s.clients.save(u.id, {
    name: '합성 자료실',
    audience: '독자',
    goal: '출처 구별',
    voice: '차분',
    visualRules: '여백',
    pillars: '자료',
    avoid: '과장',
    accent: '#205b4a',
  });
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'removed',
        title: '삭제할 자료',
        text: 'REMOVED_SOURCE_SENTINEL 자료는 이전 저장본에만 남아야 합니다.',
        url: '',
        enabled: true,
      },
      {
        id: 'keep',
        title: '계속 사용할 자료',
        text: 'RETAINED_SOURCE_SENTINEL 자료는 사람이 다시 확인한 사실입니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, u.id, c.id, { action: 'save', version: 0, draft });
  const brief = strategyAction(s, u.id, c.id, {
    action: 'confirm',
    version: 1,
    brandVersion: c.version,
  }).brief!;
  const plan = {
    ...planSeed(brief),
    title: '자료를 구별하는 방법',
    readerQuestion: '어떤 출처를 사용할까?',
    outline: '질문, 사실, 행동',
    sourceIds: ['removed'],
    count: 1,
    slideCount: 3,
  };
  const created = campaignAction(s, u.id, c.id, {
    action: 'create',
    requestKey: 'initial',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, u.id, c.id, {
    action: 'update',
    id: created.id,
    version: 1,
    plan,
    stage: 'selected',
    decision: '사람이 선택한 근거',
  }).entry;
  const { p } = preparationModules(s);
  p.saveProfile(u.id, c.id, { ...defaults, count: 1, slideCount: 3 }, 0, Date.now());
  return { s, u, c, draft, brief, plan, created, selected, p };
}
type Fixture = ReturnType<typeof fixture>;
function remove(f: Fixture, mode: 'delete' | 'disable') {
  const knowledge =
    mode === 'delete'
      ? f.draft.knowledge.filter(k => k.id !== 'removed')
      : f.draft.knowledge.map(k => ({ ...k, enabled: k.id === 'removed' ? false : k.enabled }));
  strategyAction(f.s, f.u.id, f.c.id, {
    action: 'save',
    version: 1,
    draft: { ...f.draft, knowledge },
  });
}
function response(f: Fixture, kind: 'proposal' | 'batch', source = 'removed', brief = f.brief) {
  return {
    provider: 'local-contract-fixture',
    model: 'fixture',
    cost: 0,
    text: JSON.stringify(
      kind === 'proposal'
        ? {
            plans: [
              {
                ...f.plan,
                angle: '선택한 사실을 독자의 질문에 연결하는 합성 기획입니다.',
                sourceIds: [source],
                outlineSteps: ['독자의 질문', '자료의 사실', '확인할 행동'],
              },
            ],
          }
        : {
            candidates: [
              {
                title: '자료를 확인하는 기준',
                reason: '사람이 선택한 사실',
                sourceIds: ['strategy:' + brief.id + ':' + source],
                slides: Array.from({ length: 3 }, (_, i) => ({
                  headline: '자료 기준 ' + i,
                  body: '서로 다른 확인 방법 ' + i,
                })),
                caption: '기록한 출처를 확인해 보세요.',
              },
            ],
          }
    ),
  };
}
const input = (f: Fixture, key: string, brief = f.brief, source = 'removed') => ({
  requestKey: key,
  briefId: brief.id,
  count: 1,
  sourceIds: [source],
});
const snapshot = (s: CoraStore) =>
  s.module(
    'sources-test-snapshot',
    db => () =>
      JSON.stringify(
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
            name: string;
          }[]
        ).map(t => [
          t.name,
          db.prepare('SELECT * FROM "' + t.name.replaceAll('"', '""') + '" ORDER BY rowid').all(),
        ])
      )
  )();

test('deleted or disabled saved facts block new planning before provider/reservation while historical briefs remain unchanged', async () => {
  for (const mode of ['delete', 'disable'] as const) {
    const f = fixture();
    try {
      const historical = campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2);
      remove(f, mode);
      const before = snapshot(f.s);
      let calls = 0;
      await assert.rejects(
        proposeCampaign(f.s, f.u.id, f.c.id, input(f, mode), async () => {
          calls++;
          return response(f, 'proposal');
        }),
        /STALE_CONTEXT/
      );
      assert.equal(calls, 0);
      assert.equal(snapshot(f.s), before);
      assert.deepEqual(campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2), historical);
      assert.deepEqual(strategyState(f.s, f.u.id, f.c.id).briefs[0], f.brief);
    } finally {
      f.s.close();
    }
  }
});
test('selected and ordinary batches cannot reuse deleted or disabled facts before a new human confirmation', async () => {
  for (const mode of ['delete', 'disable'] as const)
    for (const selected of [true, false]) {
      const f = fixture();
      try {
        remove(f, mode);
        const before = snapshot(f.s);
        let calls = 0;
        await assert.rejects(
          prepareBatch(
            f.s,
            f.u.id,
            f.c.id,
            'new-batch',
            {
              generate: async () => {
                calls++;
                return response(f, 'batch');
              },
            },
            false,
            selected ? { id: f.selected.id, version: 2 } : undefined
          ),
          /STALE_CONTEXT/
        );
        assert.equal(calls, 0);
        assert.equal(snapshot(f.s), before);
        assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
      } finally {
        f.s.close();
      }
    }
});
test('saved source changes during the sole response discard whole planning/selected/ordinary batches and retain failure receipts without retry', async () => {
  for (const mode of ['delete', 'disable'] as const)
    for (const kind of ['proposal', 'selected', 'ordinary'] as const) {
      const f = fixture();
      try {
        const before = campaignState(f.s, f.u.id, f.c.id).entries;
        let calls = 0;
        const generate = async () => {
          calls++;
          remove(f, mode);
          return response(f, kind === 'proposal' ? 'proposal' : 'batch');
        };
        const run = () =>
          kind === 'proposal'
            ? proposeCampaign(f.s, f.u.id, f.c.id, input(f, 'late'), generate)
            : prepareBatch(
                f.s,
                f.u.id,
                f.c.id,
                'late',
                { generate },
                false,
                kind === 'selected' ? { id: f.selected.id, version: 2 } : undefined
              );
        await assert.rejects(run(), /STALE_CONTEXT/);
        assert.equal(calls, 1);
        assert.equal(f.s.list(f.u.id).length, 0);
        assert.deepEqual(campaignState(f.s, f.u.id, f.c.id).entries, before);
        const retained = f.p.runs(f.u.id, f.c.id)[0];
        assert.equal(retained.state, 'failed');
        assert.equal(retained.data.cost, 0);
        assert.equal((await run()).reused, true);
        assert.equal(calls, 1);
        assert.deepEqual(f.p.runs(f.u.id, f.c.id)[0], retained);
      } finally {
        f.s.close();
      }
    }
});
test('new creation/selection requires the current saved brief but historical held edits and exports remain available', () => {
  const f = fixture();
  try {
    const historical = campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2);
    remove(f, 'delete');
    assert.throws(
      () =>
        campaignAction(f.s, f.u.id, f.c.id, {
          action: 'create',
          requestKey: 'stale',
          briefId: f.brief.id,
          plan: f.plan,
        }),
      /STALE_CONTEXT/
    );
    assert.throws(
      () =>
        campaignAction(f.s, f.u.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: f.plan,
          stage: 'selected',
          decision: '옛 출처로 다시 선택',
        }),
      /STALE_CONTEXT/
    );
    const held = campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: f.plan,
      stage: 'held',
      decision: '현재 자료를 다시 확인',
    }).entry;
    assert.equal(held.stage, 'held');
    assert.deepEqual(campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2), historical);
  } finally {
    f.s.close();
  }
});
test('explicit new confirmation removes facts from new prompts/handoffs/drafts and keeps old saved evidence', async () => {
  for (const mode of ['delete', 'disable'] as const) {
    const f = fixture();
    try {
      const historical = campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2);
      remove(f, mode);
      const brief = strategyAction(f.s, f.u.id, f.c.id, {
        action: 'confirm',
        version: 2,
        brandVersion: f.c.version,
      }).brief!;
      assert.deepEqual(
        brief.knowledge.map(k => k.id),
        ['keep']
      );
      let planning = '',
        batch = '';
      const out = await proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        input(f, 'current', brief, 'keep'),
        async (_owner, prompt) => {
          planning = prompt;
          return response(f, 'proposal', 'keep', brief);
        }
      );
      assert.ok('entries' in out);
      const entry = out.entries[0];
      const selected = campaignAction(f.s, f.u.id, f.c.id, {
        action: 'update',
        id: entry.id,
        version: 1,
        plan: entry.plan,
        stage: 'selected',
        decision: '현재 확인된 자료만',
      }).entry;
      const handoff = productionRequestAction(f.s, f.u.id, f.c.id, {
        action: 'enqueue',
        confirm: true,
        campaignId: selected.id,
        campaignVersion: 2,
      }).request;
      await prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'current-batch',
        {
          generate: async (_owner, prompt) => {
            batch = prompt;
            return response(f, 'batch', 'keep', brief);
          },
        },
        false,
        { id: selected.id, version: 2 }
      );
      const saved = f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!;
      for (const text of [planning, batch, JSON.stringify(handoff), JSON.stringify(saved)]) {
        assert.match(text, /RETAINED_SOURCE_SENTINEL/);
        assert.doesNotMatch(text, /REMOVED_SOURCE_SENTINEL/);
      }
      assert.equal(f.s.list(f.u.id).length, 1);
      assert.equal(saved.workStatus, 'draft');
      assert.equal(saved.postedUrl, '');
      assert.deepEqual(handoff.packet.policy, { automaticGeneration: false, publishing: false });
      assert.deepEqual(campaignExport(f.s, f.u.id, f.c.id, f.selected.id, 2), historical);
    } finally {
      f.s.close();
    }
  }
});
test('separate proposal follow-up cannot use removed facts from an unconfirmed saved profile or consume a child reservation', async () => {
  const f = fixture();
  try {
    const parent = f.p.reserve(
      f.u.id,
      f.c.id,
      'failed-parent',
      'batch',
      { campaignProposal: true },
      Date.now()
    );
    f.p.finish(f.u.id, parent.id, 'failed', 'AI_OUTPUT_FORMAT', parent.data, Date.now());
    const ready = campaignFollowup(f.s, f.u.id, f.c.id, parent.id);
    assert.equal(ready.canStart, true);
    const payload = {
      action: 'proposal-followup',
      clientId: f.c.id,
      id: parent.id,
      briefId: ready.brief.id,
      context: ready.context,
      count: ready.count,
      sourceIds: ready.sourceIds,
      confirm: true,
    };
    remove(f, 'delete');
    const before = snapshot(f.s);
    let calls = 0;
    assert.throws(() => campaignFollowup(f.s, f.u.id, f.c.id, parent.id), /STALE_CONTEXT/);
    await assert.rejects(
      startCampaignFollowup(f.s, f.u.id, payload, async () => {
        calls++;
        return response(f, 'proposal');
      }),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 0);
    assert.equal(snapshot(f.s), before);
  } finally {
    f.s.close();
  }
});
test('same saved-profile version with a newly curated proposal also needs explicit reconfirmation before or after generation', async () => {
  for (const late of [false, true]) {
    const f = fixture();
    try {
      const m = strategyModule(f.s),
        proposal = {
          summary: '새로운 편집 방향',
          series: [
            {
              title: '확인한 자료',
              format: 'carousel',
              reason: '사실을 설명한다',
              sourceIds: ['keep'],
              observe: '저장',
            },
          ],
          questions: [],
        };
      const curate = () => {
        m.reserve(f.u.id, f.c.id, 'proposal-fixture');
        m.finish(f.u.id, f.c.id, 'proposal-fixture', 'succeeded', 1, proposal);
      };
      if (!late) curate();
      let calls = 0;
      await assert.rejects(
        proposeCampaign(f.s, f.u.id, f.c.id, input(f, 'proposal-change'), async () => {
          calls++;
          if (late) curate();
          return response(f, 'proposal');
        }),
        /STALE_CONTEXT/
      );
      assert.equal(calls, late ? 1 : 0);
      assert.equal(campaignState(f.s, f.u.id, f.c.id).entries.length, 1);
      assert.deepEqual(strategyState(f.s, f.u.id, f.c.id).briefs[0], f.brief);
    } finally {
      f.s.close();
    }
  }
});
test('editing confirmed fact bytes fences use, while a newly added fact stays excluded until confirmation', async () => {
  for (const field of ['title', 'text', 'url'] as const) {
    const f = fixture();
    try {
      const knowledge = f.draft.knowledge.map(k =>
        k.id === 'removed'
          ? {
              ...k,
              [field]:
                field === 'url'
                  ? 'https://example.com/changed'
                  : 'CHANGED_SOURCE_SENTINEL ' + k[field],
            }
          : k
      );
      strategyAction(f.s, f.u.id, f.c.id, {
        action: 'save',
        version: 1,
        draft: { ...f.draft, knowledge },
      });
      let calls = 0;
      await assert.rejects(
        proposeCampaign(f.s, f.u.id, f.c.id, input(f, field), async () => {
          calls++;
          return response(f, 'proposal');
        }),
        /STALE_CONTEXT/
      );
      assert.equal(calls, 0);
    } finally {
      f.s.close();
    }
  }
  const f = fixture();
  try {
    strategyAction(f.s, f.u.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: {
        ...f.draft,
        answers: { ...f.draft.answers, promise: '미확정 새 목표 문구' },
        knowledge: [
          ...f.draft.knowledge,
          {
            id: 'new',
            title: '추가 미확정 자료',
            text: 'UNCONFIRMED_NEW_SOURCE_SENTINEL 아직 브리프에 포함되지 않은 자료입니다.',
            url: '',
            enabled: true,
          },
        ],
      },
    });
    let prompt = '';
    const out = await proposeCampaign(
      f.s,
      f.u.id,
      f.c.id,
      input(f, 'unchanged-confirmed-facts'),
      async (_owner, p) => {
        prompt = p;
        return response(f, 'proposal');
      }
    );
    assert.ok('entries' in out);
    assert.match(prompt, /REMOVED_SOURCE_SENTINEL/);
    assert.doesNotMatch(prompt, /UNCONFIRMED_NEW_SOURCE_SENTINEL|미확정 새 목표 문구/);
  } finally {
    f.s.close();
  }
});
