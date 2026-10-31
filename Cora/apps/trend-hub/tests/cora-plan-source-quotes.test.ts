import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '../lib/cora/campaign';
import {
  validateContentPlan,
  validateProposedContentPlan,
  validatePlanSourceQuotes,
  planSeed,
} from '../lib/cora/campaign-model';
import { campaignRecovery } from '../lib/cora/campaign-recovery';
import { productionRequestAction, productionRequestState } from '../lib/cora/production-requests';
import { preparationState, prepareBatch } from '../lib/cora/preparation-service';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@quote.test', 'synthetic-password'),
    other = s.signup('other@quote.test', 'synthetic-password'),
    editor = s.signup('editor@quote.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '인용 검수실',
    audience: '담당자',
    goal: '근거 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '성장 보장',
    accent: '#205b4a',
  });
  const text = '원문을 그대로 보관합니다.\n검토는 게시 승인이 아닙니다. <검수> & 표시';
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      { id: 'fact', title: '선택 자료', text, url: '', enabled: true },
      { id: 'unused', title: '제외 자료', text: 'OTHER_SOURCE', url: '', enabled: true },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, owner.id, c.id).briefs[0];
  const plan = {
    ...planSeed(brief),
    title: '게시와 검토를 구분하자',
    readerQuestion: '검토하면 게시인가?',
    angle: '단계를 분리',
    outline: '질문\n근거\n실행',
    captionNotes: '초안을 확인',
    slideCount: 3,
    sourceIds: ['fact'],
    sourceQuotes: [{ sourceId: 'fact', quote: '검토는 게시 승인이 아닙니다.' }],
  };
  const input = { action: 'create', requestKey: 'create', briefId: brief.id, plan };
  return { s, owner, other, editor, c, text, draft, brief, plan, input };
}
test('exact quotes preserve source whitespace and reject fabrication, normalization, wrong source and duplicate/oversize fields', () => {
  const f = fixture();
  try {
    assert.deepEqual(validateContentPlan(f.plan, f.brief).sourceQuotes, f.plan.sourceQuotes);
    assert.equal(
      validateContentPlan(
        { ...f.plan, sourceQuotes: [{ sourceId: 'fact', quote: f.text }] },
        f.brief
      ).sourceQuotes?.[0].quote,
      f.text
    );
    for (const sourceQuotes of [
      [{ sourceId: 'fact', quote: '성장 보장' }],
      [{ sourceId: 'unused', quote: 'OTHER_SOURCE' }],
      [{ sourceId: 'fact', quote: '원문을 그대로 보관합니다. 검토는 게시 승인이 아닙니다.' }],
      [...f.plan.sourceQuotes, ...f.plan.sourceQuotes],
      [{ sourceId: 'fact', quote: 'x'.repeat(1001) }],
      [{ sourceId: 'fact', quote: '  ' }],
      [{ sourceId: 'fact', quote: '검토는 게시 승인이 아닙니다.', title: 'forged' }],
      Array.from({ length: 6 }, (_, i) => ({ sourceId: String(i), quote: 'a' })),
      null,
    ])
      assert.throws(() => validateContentPlan({ ...f.plan, sourceQuotes }, f.brief));
    assert.deepEqual(validatePlanSourceQuotes(undefined), []);
    const { sourceQuotes, ...legacy } = f.plan;
    assert.deepEqual(validateContentPlan(legacy, f.brief), legacy);
    assert.equal(
      'sourceQuotes' in validateContentPlan({ ...f.plan, sourceQuotes: [] }, f.brief),
      false
    );
  } finally {
    f.s.close();
  }
});
test('formal save has owner/tenant/CAS boundaries, immutable past quotes, explicit clearing and scoped export', () => {
  const f = fixture();
  try {
    const a = campaignAction(f.s, f.owner.id, f.c.id, f.input).entry;
    const selected = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: a.id,
      version: 1,
      stage: 'selected',
      decision: '원문 검토',
      plan: f.plan,
    }).entry;
    const changed = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: a.id,
      version: 2,
      stage: 'held',
      decision: '다른 문장 검토',
      plan: { ...f.plan, sourceQuotes: [{ sourceId: 'fact', quote: '원문을 그대로 보관합니다.' }] },
    }).entry;
    assert.equal(changed.version, 3);
    assert.deepEqual(
      campaignExport(f.s, f.owner.id, f.c.id, a.id, 2).request.plan.sourceQuotes,
      f.plan.sourceQuotes
    );
    assert.throws(() => campaignExport(f.s, f.other.id, f.c.id, a.id, 2), /NOT_FOUND/);
    assert.throws(
      () =>
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: a.id,
          version: 2,
          stage: 'candidate',
          decision: '',
          plan: f.plan,
        }),
      /CONFLICT/
    );
    const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]);
    f.s.team.respond(f.editor.id, invite.id, true, invite.version);
    assert.deepEqual(
      campaignExport(f.s, f.editor.id, f.c.id, a.id, 2).request.plan.sourceQuotes,
      selected.plan.sourceQuotes
    );
    assert.throws(() => campaignAction(f.s, f.editor.id, f.c.id, f.input), /소유자/);
    const cleared = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: a.id,
      version: 3,
      stage: 'candidate',
      decision: '',
      plan: { ...f.plan, sourceQuotes: [] },
    }).entry;
    assert.equal(cleared.plan.sourceQuotes, undefined);
    assert.equal(campaignState(f.s, f.owner.id, f.c.id, a.id).history.length, 4);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).briefs[0], f.brief);
  } finally {
    f.s.close();
  }
});
test('recovery preserves unfinished quotes separately, then formal save checks original source without repairing them', () => {
  const f = fixture();
  try {
    const recovery = {
      id: '',
      version: 0,
      briefId: f.brief.id,
      decision: '',
      plan: {
        ...f.plan,
        title: '',
        sourceQuotes: [{ sourceId: 'fact', quote: '아직 작성 중인 문장' }],
      },
    };
    const saved = campaignRecovery(f.s, f.owner.id, f.c.id, {
      operation: 'put',
      recoveryVersion: 0,
      recovery,
    });
    assert.equal(saved.payload?.plan.sourceQuotes?.[0].quote, '아직 작성 중인 문장');
    assert.throws(
      () => campaignAction(f.s, f.owner.id, f.c.id, { ...f.input, plan: saved.payload?.plan }),
      /title|원문/
    );
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 0);
    assert.throws(() => campaignRecovery(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.throws(
      () =>
        campaignRecovery(f.s, f.owner.id, f.c.id, {
          operation: 'put',
          recoveryVersion: 0,
          recovery,
        }),
      /CONFLICT/
    );
    assert.throws(
      () =>
        campaignRecovery(f.s, f.owner.id, f.c.id, {
          operation: 'put',
          recoveryVersion: 1,
          recovery: {
            ...recovery,
            plan: {
              ...recovery.plan,
              sourceQuotes: [{ sourceId: 'unused', quote: 'OTHER_SOURCE' }],
            },
          },
        }),
      /출처/
    );
  } finally {
    f.s.close();
  }
});
test('AI quotes if returned are validated as exact selected source text; absence remains compatible, malformed quotes reject', () => {
  const f = fixture();
  try {
    const proposal = { ...f.plan, outlineSteps: ['질문', '자료', '행동'] };
    assert.deepEqual(
      validateProposedContentPlan(proposal, f.brief).sourceQuotes,
      f.plan.sourceQuotes
    );
    assert.throws(
      () =>
        validateProposedContentPlan(
          { ...proposal, sourceQuotes: [{ sourceId: 'fact', quote: '없는 원문' }] },
          f.brief
        ),
      /원문/
    );
    const { sourceQuotes, ...old } = proposal;
    assert.equal(validateProposedContentPlan(old, f.brief).sourceQuotes, undefined);
  } finally {
    f.s.close();
  }
});
test('invalid provider quote saves no candidates and makes one call only; valid quote replay preserves one run', async () => {
  for (const valid of [false, true]) {
    const f = fixture();
    try {
      let calls = 0;
      const input = { requestKey: 'ideas', briefId: f.brief.id, count: 1, sourceIds: ['fact'] };
      const generate = async (_u: string, p: string) => {
        calls++;
        assert.match(p, /sourceQuotes/);
        assert.doesNotMatch(p, /OTHER_SOURCE/);
        return {
          text: JSON.stringify({
            plans: [
              {
                ...f.plan,
                sourceQuotes: [{ sourceId: 'fact', quote: valid ? '検査' : '없는 원문' }],
                outlineSteps: ['질문', '자료', '행동'],
              },
            ],
          }),
          provider: 'mock',
          model: 'mock',
          cost: null,
        };
      };
      if (!valid) {
        await assert.rejects(proposeCampaign(f.s, f.owner.id, f.c.id, input, generate), /원문/);
        assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 0);
        assert.equal(preparationState(f.s, f.owner.id, f.c.id).runs[0].state, 'failed');
      } else {
        const ok = async (u: string, p: string) => {
          const result = await generate(u, p);
          return { ...result, text: result.text.replace('検査', '검토는 게시 승인이 아닙니다.') };
        };
        await proposeCampaign(f.s, f.owner.id, f.c.id, input, ok);
        await proposeCampaign(f.s, f.owner.id, f.c.id, input, ok);
        assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 1);
        assert.deepEqual(
          campaignState(f.s, f.owner.id, f.c.id).entries[0].plan.sourceQuotes,
          f.plan.sourceQuotes
        );
      }
      assert.equal(calls, 1);
    } finally {
      f.s.close();
    }
  }
});
test('selected source quotes pass to fixed production packet and batch prompt without unselected facts or approvals', async () => {
  const f = fixture();
  try {
    const a = campaignAction(f.s, f.owner.id, f.c.id, f.input).entry;
    const selected = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: a.id,
      version: 1,
      stage: 'selected',
      decision: '원문 검토',
      plan: f.plan,
    }).entry;
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, {
      action: 'enqueue',
      campaignId: a.id,
      campaignVersion: 2,
      confirm: true,
    }).request;
    assert.deepEqual(
      productionRequestState(f.s, f.owner.id, f.c.id, r.id).view!.packet.campaign.plan.sourceQuotes,
      f.plan.sourceQuotes
    );
    let prompt = '';
    await prepareBatch(
      f.s,
      f.owner.id,
      f.c.id,
      'cards',
      {
        generate: async (_u, p) => {
          prompt = p;
          const marker = '사람이 선택한 기획(사실 출처가 아닌 편집 지시):';
          const promptPlan = JSON.parse(
            p.slice(p.indexOf(marker) + marker.length, p.indexOf(' 이 주제와 독자 질문'))
          );
          const facts = JSON.parse(p.match(/<facts>([\s\S]*?)<\/facts>/)![1]);
          assert.deepEqual(
            promptPlan.sourceIds,
            facts.map((x: { id: string }) => x.id)
          );
          assert.deepEqual(promptPlan.sourceQuotes, [
            { sourceId: facts[0].id, quote: f.plan.sourceQuotes[0].quote },
          ]);
          return {
            provider: 'mock',
            model: 'mock',
            cost: null,
            text: JSON.stringify({
              candidates: [
                {
                  title: '검토 기준',
                  reason: '자료 기준',
                  sourceIds: promptPlan.sourceIds,
                  slides: ['질문', '자료', '행동'].map(headline => ({
                    headline,
                    body: '원문에 근거한 설명',
                  })),
                  caption: '초안을 확인하세요',
                },
              ],
            }),
          };
        },
      },
      false,
      { id: a.id, version: selected.version }
    );
    assert.match(prompt, /sourceQuotes/);
    assert.doesNotMatch(prompt, /OTHER_SOURCE/);
    assert.equal(f.s.list(f.owner.id)[0].workStatus, 'draft');
    assert.deepEqual(campaignExport(f.s, f.owner.id, f.c.id, a.id, 2).request.plan.sourceIds, [
      'fact',
    ]);
    assert.deepEqual(
      campaignExport(f.s, f.owner.id, f.c.id, a.id, 2).request.plan.sourceQuotes,
      f.plan.sourceQuotes
    );
    assert.deepEqual(
      productionRequestState(f.s, f.owner.id, f.c.id, r.id).view!.packet.campaign.plan.sourceQuotes,
      f.plan.sourceQuotes
    );
  } finally {
    f.s.close();
  }
});
test('quotes and history survive disk reopen and remain anchored to old confirmed source after draft changes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-quotes-'));
  const f = fixture(path.join(dir, 'db.sqlite'));
  let s = f.s;
  try {
    const a = campaignAction(s, f.owner.id, f.c.id, f.input).entry;
    strategyAction(s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: {
        ...f.draft,
        knowledge: [{ ...f.draft.knowledge[0], text: '새 원문' }, f.draft.knowledge[1]],
      },
    });
    s.close();
    s = new CoraStore(path.join(dir, 'db.sqlite'));
    assert.deepEqual(
      campaignExport(s, f.owner.id, f.c.id, a.id, 1).request.plan.sourceQuotes,
      f.plan.sourceQuotes
    );
    assert.equal(campaignExport(s, f.owner.id, f.c.id, a.id, 1).brief.knowledge[0].text, f.text);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unprefixed provider IDs remain invalid; failed receipt and replay cannot repair or regenerate output', async () => {
  for (const cost of [0, null]) {
    const f = fixture();
    try {
      const a = campaignAction(f.s, f.owner.id, f.c.id, f.input).entry;
      const selected = campaignAction(f.s, f.owner.id, f.c.id, {
        action: 'update',
        id: a.id,
        version: 1,
        stage: 'selected',
        decision: '원문 검토',
        plan: f.plan,
      }).entry;
      let calls = 0;
      const generate = async (_u: string, p: string) => {
        calls++;
        assert.match(p, new RegExp('strategy:' + f.brief.id + ':fact'));
        return {
          provider: 'mock',
          model: 'mock',
          cost,
          text: JSON.stringify({
            candidates: [
              {
                title: '검토 기준',
                reason: '자료 기준',
                sourceIds: ['fact'],
                slides: ['질문', '자료', '행동'].map(headline => ({ headline, body: '설명' })),
                caption: '초안을 확인하세요',
              },
            ],
          }),
        };
      };
      await assert.rejects(
        prepareBatch(f.s, f.owner.id, f.c.id, 'invalid-ids', { generate }, false, {
          id: a.id,
          version: selected.version,
        }),
        /출처 ID/
      );
      assert.equal(f.s.list(f.owner.id).length, 0);
      const before = preparationState(f.s, f.owner.id, f.c.id).runs[0];
      assert.equal(before.state, 'failed');
      assert.equal(before.data.cost, cost);
      const replay = await prepareBatch(
        f.s,
        f.owner.id,
        f.c.id,
        'invalid-ids',
        { generate },
        false,
        { id: a.id, version: selected.version }
      );
      assert.equal(replay.reused, true);
      assert.deepEqual(replay.run, before);
      assert.equal(calls, 1);
      assert.deepEqual(campaignExport(f.s, f.owner.id, f.c.id, a.id, 2).request.plan, f.plan);
    } finally {
      f.s.close();
    }
  }
});
