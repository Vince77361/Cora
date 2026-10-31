import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { blankAnswers, emptyStrategy } from '@/features/planning/services/strategy-model';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { planSeed, type CampaignEntry } from '@/features/planning/services/campaign-model';
import { campaignAction, campaignState } from '@/features/planning/services/campaign';
import {
  productionRequestAction,
  productionRequestState,
} from '@/features/planning/services/production-requests';
import type { ProductionRequest } from '@/features/planning/services/production-request-model';
import {
  productionClaimAction,
  productionClaimState,
} from '@/features/planning/services/production-claims';
import { productionResultsModule } from '@/features/planning/services/production-results';
import {
  submitProductionScenes,
  productionResultState,
} from '@/features/planning/services/production-result-service';

const NOW = 1_800_000_000_000;
function fixture() {
  const s = new CoraStore(':memory:');
  const owner = s.signup('revision@production.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '기획 변경 합성',
    audience: '자료 확인 담당자',
    goal: '원문 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '성과 보장',
    accent: '#205b4a',
  });
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '확인 자료',
        text: '사람은 원문과 기획 의견을 구분합니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: c.version });
  const brief = strategyState(s, owner.id, c.id).briefs[0];
  const plan = {
    ...planSeed(brief),
    title: '변경 전 영상',
    readerQuestion: '원문을 어떻게 확인할까?',
    outline: '원래 질문\n원래 사실\n원래 행동',
    sourceIds: ['fact'],
    format: 'short_video' as const,
    count: 2,
    slideCount: 3,
  };
  const created = campaignAction(s, owner.id, c.id, {
    action: 'create',
    requestKey: 'revision',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, owner.id, c.id, {
    action: 'update',
    id: created.id,
    version: 1,
    plan,
    stage: 'selected',
    decision: '사람이 선택',
  }).entry;
  return { s, owner, c, brief, selected };
}
type Fixture = ReturnType<typeof fixture>;
const snapshot = (s: CoraStore) =>
  s.module(
    'revision-inspector',
    db => () =>
      JSON.stringify(
        (
          db
            .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
            .all() as { type: string; name: string }[]
        ).map(row => ({
          schema: row,
          rows:
            row.type === 'table'
              ? db.prepare('SELECT * FROM "' + row.name + '" ORDER BY rowid').all()
              : [],
        }))
      )
  )();
function change(f: Fixture, previous: CampaignEntry, count: number, steps: string[]) {
  return campaignAction(f.s, f.owner.id, f.c.id, {
    action: 'update',
    id: previous.id,
    version: previous.version,
    plan: {
      ...previous.plan,
      title: '수정 영상 ' + steps[0],
      outline: steps.join('\n'),
      captionNotes: '사람이 바꾼 설명',
      count,
      slideCount: steps.length,
    },
    stage: 'selected',
    decision: '장면 개요와 제작 수량을 명시 수정',
  }).entry;
}
function enqueue(f: Fixture, entry: CampaignEntry) {
  const request = productionRequestAction(f.s, f.owner.id, f.c.id, {
    action: 'enqueue',
    confirm: true,
    campaignId: entry.id,
    campaignVersion: entry.version,
  }).request;
  const lease = productionClaimAction(
    f.s,
    f.owner.id,
    f.c.id,
    {
      action: 'claim',
      confirm: true,
      requestId: request.id,
      requestVersion: request.version,
      version: 0,
    },
    NOW
  ).lease;
  return { request, lease };
}
/** A deliberately explicit test caller supplies scene text from the frozen packet.
 * This is not an automatic product renderer or a claim that arbitrary scene prose follows a plan semantically. */
function manualResult(request: ProductionRequest) {
  const steps = request.packet.campaign.plan.outline.split('\n');
  return {
    format: 'cora-editor-scenes-v1',
    videos: Array.from({ length: request.packet.campaign.plan.count }, (_, i) => ({
      scenes: steps.map((text, j) => ({
        id: 'manual-' + i + '-' + j,
        headline: text,
        body: '명시 제출 ' + i + ' / ' + text,
        seconds: j + 2,
        subtitle: text,
        keyword: text,
      })),
      caption: '수동 제출 ' + i + ' / ' + request.packet.campaign.plan.captionNotes,
      design: {
        ratio: '9:16' as const,
        template: 'minimal' as const,
        font: 'sans' as const,
        textScale: 1,
      },
    })),
  };
}
function submission(a: ReturnType<typeof enqueue>, result = manualResult(a.request)) {
  return {
    action: 'submit-scenes',
    confirm: true,
    requestId: a.request.id,
    requestVersion: a.request.version,
    leaseId: a.lease.id,
    version: a.lease.version,
    result,
  };
}
function assertDrafts(
  f: Fixture,
  a: ReturnType<typeof enqueue>,
  out: ReturnType<typeof submitProductionScenes>
) {
  const input = manualResult(a.request);
  assert.equal(out.result.projects.length, input.videos.length);
  out.result.projects.forEach((ref, i) => {
    const p = f.s.get(f.owner.id, ref.id)!;
    assert.deepEqual(p.slides, input.videos[i].scenes);
    assert.equal(p.caption, input.videos[i].caption);
    assert.equal(p.idea, a.request.packet.campaign.plan.title);
    assert.equal(p.clientId, f.c.id);
    assert.deepEqual(p.brandRules, a.request.packet.brandRules);
    assert.equal(p.workStatus, 'draft');
    assert.equal(p.postedUrl, '');
    assert.match(p.reviewNotes!, /MP4.*완료가 아닙니다/);
  });
  assert.equal(f.s.generationCount(f.owner.id, NOW), 0);
  assert.deepEqual(a.request.packet.policy, { automaticGeneration: false, publishing: false });
}

test('RF021 edited outline, scene count and quantity enter a new frozen packet and explicit scene drafts; old payload rejects before result DDL', () => {
  const f = fixture();
  try {
    const old = enqueue(f, f.selected),
      oldPacket = JSON.stringify(old.request.packet),
      oldInput = submission(old);
    const edited = change(f, f.selected, 1, ['수정 질문', '수정 근거', '수정 사례', '수정 행동']);
    const current = enqueue(f, edited);
    assert.deepEqual(current.request.packet.campaign, edited);
    assert.equal(current.request.packet.campaign.version, 3);
    assert.deepEqual(current.request.packet.brief, old.request.packet.brief);
    assert.deepEqual(current.request.packet.brandRules, old.request.packet.brandRules);
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.owner.id, f.c.id, old.request.id).view!.packet),
      oldPacket
    );
    assert.equal(
      productionRequestState(f.s, f.owner.id, f.c.id, old.request.id).view!.current,
      false
    );
    const before = snapshot(f.s);
    assert.throws(
      () => submitProductionScenes(f.s, f.owner.id, f.c.id, oldInput, NOW + 1),
      /STALE_CONTEXT/
    );
    // Rebinding the old two-by-three result to the new one-by-four request cannot silently truncate it.
    assert.throws(
      () =>
        submitProductionScenes(
          f.s,
          f.owner.id,
          f.c.id,
          submission(current, oldInput.result),
          NOW + 1
        ),
      /수량/
    );
    const wrongSceneCount = {
      ...manualResult(current.request),
      videos: [manualResult(current.request).videos[0]],
    };
    wrongSceneCount.videos[0] = {
      ...wrongSceneCount.videos[0],
      scenes: wrongSceneCount.videos[0].scenes.slice(0, 3),
    };
    assert.throws(
      () =>
        submitProductionScenes(
          f.s,
          f.owner.id,
          f.c.id,
          submission(current, wrongSceneCount),
          NOW + 1
        ),
      /장면 수/
    );
    assert.equal(snapshot(f.s), before);
    assert.equal(productionResultsModule(f.s).exists(), false);
    const campaignBefore = campaignState(f.s, f.owner.id, f.c.id),
      briefBefore = strategyState(f.s, f.owner.id, f.c.id).briefs;
    const out = submitProductionScenes(f.s, f.owner.id, f.c.id, submission(current), NOW + 2);
    assertDrafts(f, current, out);
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), campaignBefore);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).briefs, briefBefore);
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.owner.id, f.c.id, old.request.id).view!.packet),
      oldPacket
    );
  } finally {
    f.s.close();
  }
});

test('RF021 an outline-only edit after claiming fences the old lease; explicit new enqueue receives the edited text without changing historical packet', () => {
  const f = fixture();
  try {
    const old = enqueue(f, f.selected),
      input = submission(old),
      packet = JSON.stringify(old.request.packet);
    const edited = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: f.selected.version,
      plan: { ...f.selected.plan, outline: '다시 쓴 시작\n다시 쓴 설명\n다시 쓴 끝' },
      stage: 'selected',
      decision: '장면 개요만 명시 수정',
    }).entry;
    const before = snapshot(f.s);
    assert.throws(
      () => submitProductionScenes(f.s, f.owner.id, f.c.id, input, NOW + 1),
      /STALE_CONTEXT/
    );
    assert.equal(snapshot(f.s), before);
    assert.equal(productionResultsModule(f.s).exists(), false);
    assert.equal(
      productionClaimState(f.s, f.owner.id, f.c.id, old.request.id, NOW + 1).usable,
      false
    );
    const current = enqueue(f, edited);
    assert.equal(current.request.packet.campaign.plan.outline, edited.plan.outline);
    const out = submitProductionScenes(f.s, f.owner.id, f.c.id, submission(current), NOW + 2);
    assertDrafts(f, current, out);
    assert.equal(out.result.projects.length, 2);
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.owner.id, f.c.id, old.request.id).view!.packet),
      packet
    );
    assert.notEqual(current.lease.id, old.lease.id);
    const after = snapshot(f.s);
    assert.throws(
      () =>
        submitProductionScenes(
          f.s,
          f.owner.id,
          f.c.id,
          { ...submission(current), leaseId: old.lease.id },
          NOW + 3
        ),
      /CONFLICT/
    );
    assert.equal(snapshot(f.s), after);
  } finally {
    f.s.close();
  }
});

test('RF021 re-planning after a saved scene result retains exact old drafts and receipt; identical historical replay stays a read while a new request writes the revised batch', () => {
  const f = fixture();
  try {
    const old = enqueue(f, f.selected),
      input = submission(old);
    const saved = submitProductionScenes(f.s, f.owner.id, f.c.id, input, NOW);
    const oldProjects = saved.result.projects.map(ref => f.s.get(f.owner.id, ref.id));
    const raw = f.s.module(
      'revision-raw',
      db => (requestId: string) =>
        db.prepare('SELECT * FROM production_results WHERE request_id=?').get(requestId)
    );
    const oldReceipt = raw(old.request.id),
      packet = JSON.stringify(old.request.packet);
    const edited = change(f, f.selected, 3, ['새 질문', '새 사실', '새 행동', '새 확인']);
    const before = snapshot(f.s);
    const replay = submitProductionScenes(f.s, f.owner.id, f.c.id, input, NOW + 1);
    assert.equal(replay.reused, true);
    assert.deepEqual(replay.result, saved.result);
    assert.equal(snapshot(f.s), before);
    assert.deepEqual(
      productionResultState(f.s, f.owner.id, f.c.id, old.request.id).result,
      saved.result
    );
    const current = enqueue(f, edited),
      out = submitProductionScenes(f.s, f.owner.id, f.c.id, submission(current), NOW + 2);
    assertDrafts(f, current, out);
    assert.equal(out.result.projects.length, 3);
    assert.deepEqual(
      saved.result.projects.map(ref => f.s.get(f.owner.id, ref.id)),
      oldProjects
    );
    assert.deepEqual(raw(old.request.id), oldReceipt);
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.owner.id, f.c.id, old.request.id).view!.packet),
      packet
    );
    assert.equal(f.s.list(f.owner.id).length, 5);
    assert.ok(
      out.result.projects.every(ref => !saved.result.projects.some(oldRef => oldRef.id === ref.id))
    );
  } finally {
    f.s.close();
  }
});
