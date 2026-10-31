// 인계 묶음과 영상 문서 변환, 가져오기·제출 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { emptyStrategy, blankAnswers } from '@/features/planning/services/strategy-model';
import { campaignAction } from '@/features/planning/services/campaign';
import { planSeed } from '@/features/planning/services/campaign-model';
import { productionRequestAction } from '@/features/planning/services/production-requests';
import { productionResultState } from '@/features/planning/services/production-result-service';
import { editorAction, editorState } from '../services/editor-service';
import { docsFromPacket, scenesResult } from '../services/handoff';
import { syntheticTts } from '../render/tts';
import { validateVideoDoc } from '../utils/scene-doc';

function fixture(count = 1) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@handoff.test', 'synthetic-password'),
    other = s.signup('other@handoff.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '샘플카페 하루',
    audience: '직장인',
    goal: '평일 점심 방문',
    voice: '친근',
    visualRules: '초록',
    pillars: '점심',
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
        id: 'menu',
        title: '메뉴',
        text: '라떼 4,500원. 주문 후 5분 안에 픽업.',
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
    title: '평일 점심 5분 픽업',
    readerQuestion: '점심이 짧다면?',
    outline: '점심시간은 짧아요\n5분 안에 픽업해요\nDM으로 주문하세요',
    sourceIds: ['menu'],
    slideCount: 3,
    format: 'short_video' as const,
    count,
  };
  const entry = campaignAction(s, owner.id, c.id, {
    action: 'create',
    requestKey: 'manual',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, owner.id, c.id, {
    action: 'update',
    id: entry.id,
    version: 1,
    plan,
    stage: 'selected',
    decision: '자료에 맞음',
  }).entry;
  const request = productionRequestAction(s, owner.id, c.id, {
    action: 'enqueue',
    confirm: true,
    campaignId: selected.id,
    campaignVersion: selected.version,
  }).request;
  return { s, owner, other, c, request, deps: { tts: syntheticTts() } };
}

test('인계 묶음은 요청한 영상마다 내레이션 문서 하나가 되고 개요 단계마다 장면 하나가 된다', () => {
  const f = fixture(2);
  try {
    const docs = docsFromPacket(f.request.packet);
    assert.equal(docs.length, 2);
    for (const d of docs) {
      assert.deepEqual(validateVideoDoc(d), d);
      assert.equal(d.scenes.length, 3);
      assert.equal(d.brand, '샘플카페 하루');
      assert.equal(d.accent, '#205b4a');
    }
    assert.deepEqual(
      docs[0].scenes.map(x => x.narration),
      ['점심시간은 짧아요', '5분 안에 픽업해요', 'DM으로 주문하세요']
    );
  } finally {
    f.s.close();
  }
});

test('장면 결과는 Cora 장면 계약에 맞는다: 1~10초 정수 초, 자막은 부제목으로 합치고 키워드는 그 안에 있다', () => {
  const f = fixture(1);
  try {
    const [d] = docsFromPacket(f.request.packet);
    d.scenes[0].seconds = 12.4;
    d.scenes[0].keywords = ['짧아요'];
    d.scenes[1].seconds = 0 + 1.4;
    d.scenes[0].captions = [
      { start: 0, end: 3, text: '점심시간은 짧아요' },
      { start: 3, end: 6, text: '그래서 준비했어요' },
    ];
    const r = scenesResult([d], f.request.packet) as unknown as {
      format: string;
      videos: {
        scenes: { seconds: number; subtitle: string; keyword?: string }[];
        caption: string;
      }[];
    };
    assert.equal(r.format, 'cora-editor-scenes-v1');
    assert.equal(r.videos.length, 1);
    assert.equal(r.videos[0].scenes[0].seconds, 10);
    assert.equal(r.videos[0].scenes[1].seconds, 1);
    assert.equal(r.videos[0].scenes[0].subtitle, '점심시간은 짧아요\n그래서 준비했어요');
    assert.equal(r.videos[0].scenes[0].keyword, '짧아요');
    assert(r.videos[0].caption.includes('평일 점심 5분 픽업'));
    assert.throws(() => scenesResult([], f.request.packet), /영상 1개/);
  } finally {
    f.s.close();
  }
});

test('요청을 가져오면 연결된 문서가 만들어지고, 제출하면 Cora 결과함에 저장된다', async () => {
  const f = fixture(1);
  try {
    assert.deepEqual(
      editorState(f.s, f.owner.id, {}).inbox.map(x => [x.requestId, x.title, x.count]),
      [[f.request.id, '평일 점심 5분 픽업', 1]],
      'the waiting short-video request is offered'
    );
    assert.deepEqual(editorState(f.s, f.other.id, {}).inbox, [], 'other users do not see it');
    const created = (await editorAction(
      f.s,
      f.owner.id,
      {
        action: 'claim-request',
        clientId: f.c.id,
        requestId: f.request.id,
        requestVersion: f.request.version,
      },
      f.deps
    )) as { docs: { id: string }[] };
    assert.equal(created.docs.length, 1);
    assert.deepEqual(
      editorState(f.s, f.owner.id, {}).inbox,
      [],
      'a taken request leaves the inbox'
    );
    const st = editorState(f.s, f.owner.id, { id: created.docs[0].id });
    assert.equal(st.doc!.meta.handoff?.requestId, f.request.id);
    const sub = (await editorAction(
      f.s,
      f.owner.id,
      { action: 'submit-request', id: created.docs[0].id, confirm: true },
      f.deps
    )) as { result: { projects: unknown[] } };
    assert.equal(sub.result.projects.length, 1);
    assert.equal(
      productionResultState(f.s, f.owner.id, f.c.id, f.request.id).result?.format,
      'cora-editor-scenes-v1'
    );
    await assert.rejects(
      () =>
        editorAction(
          f.s,
          f.other.id,
          { action: 'submit-request', id: created.docs[0].id, confirm: true },
          f.deps
        ),
      /찾을 수 없/
    );
  } finally {
    f.s.close();
  }
});

test('영상 두 개를 요청하면 연결된 문서 둘이 함께 제출될 때까지 기다린다', async () => {
  const f = fixture(2);
  try {
    const created = (await editorAction(
      f.s,
      f.owner.id,
      {
        action: 'claim-request',
        clientId: f.c.id,
        requestId: f.request.id,
        requestVersion: f.request.version,
      },
      f.deps
    )) as { docs: { id: string }[] };
    assert.equal(created.docs.length, 2);
    const sub = (await editorAction(
      f.s,
      f.owner.id,
      { action: 'submit-request', id: created.docs[1].id, confirm: true },
      f.deps
    )) as { result: { projects: unknown[] } };
    assert.equal(
      sub.result.projects.length,
      2,
      'both linked documents go in one submission, in order'
    );
  } finally {
    f.s.close();
  }
});
