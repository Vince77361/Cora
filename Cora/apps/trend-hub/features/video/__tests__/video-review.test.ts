// 영상 검수·자동 수정(회의 10/20): 첫 1~2초 훅, 번쩍이는 이음, 자막 시간, 배경음악, 숏폼 길이.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shortsDoc } from '../services/shorts-ai';
import { sampleShortsScript, validateShortsRequest } from '../utils/shorts-script';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import {
  applyAllReviewFixes,
  applyReviewFix,
  captionProblem,
  reviewVideo,
  retime,
} from '../utils/review';

const base = () =>
  shortsDoc(
    sampleShortsScript(
      validateShortsRequest({
        topic: '가을 신메뉴 라떼',
        count: 4,
        material: '라떼는 4,500원입니다. 평일 오후 2시까지 할인합니다.',
      })
    ),
    { brand: '하루카페', accent: '#205b4a' }
  );
const ids = (d: VideoDoc, b?: (number | null)[]) => reviewVideo(d, b).map(f => f.id);

test('AI가 만든 숏폼 기본 문서는 꼭 고칠 것이 없다', () => {
  const d = base();
  assert.deepEqual(
    reviewVideo(d).filter(f => f.level === 'must'),
    []
  );
});

test('첫 장면에 목소리가 없으면 숏폼에서는 꼭 고칠 것, 제목을 첫 낭독으로 고친다', () => {
  const d = base();
  d.scenes[0] = { ...d.scenes[0], narration: '', headline: '라떼 한 잔 4,500원' };
  const f = reviewVideo(d).find(x => x.id === 'hook-silent')!;
  assert.equal(f.level, 'must');
  assert.equal(f.fix?.kind, 'hook-narrate');
  assert.equal(applyReviewFix(d, f.fix!).scenes[0].narration, '라떼 한 잔 4,500원');
  // 롱폼이면 같은 문제라도 '고치면 좋은 것'.
  assert.equal(
    reviewVideo({ ...d, format: undefined }).find(x => x.id === 'hook-silent')!.level,
    'should'
  );
});

test('첫 문장이 길면 AI로 수정 요청을 넘긴다(자동으로 글을 바꾸지 않음)', () => {
  const d = base();
  d.scenes[0] = {
    ...d.scenes[0],
    narration:
      '오늘은 우리 가게에서 새로 나온 가을 한정 메뉴인 단호박 크림 라떼를 천천히 소개해 드리려고 합니다. 맛있어요.',
  };
  const f = reviewVideo(d).find(x => x.id === 'hook-long')!;
  assert.equal(f.fix, undefined);
  assert.equal(f.ai?.scene, 0);
  assert.match(f.ai!.instruction, /질문이나 놀라운 숫자/);
});

test('바로 넘어가는 이음에서 밝기가 크게 바뀌면 겹쳐 넘어가기로 고친다', () => {
  const d = { ...base(), transition: 'cut' as const };
  assert.ok(!ids(d, [0.5, 0.55, 0.5, 0.5]).some(x => x.startsWith('join-')));
  const f = reviewVideo(d, [0.9, 0.2, 0.5, 0.5]).find(x => x.id === 'join-0')!;
  assert.equal(
    applyReviewFix(d, f.fix!).scenes[0].transition,
    'crossfade',
    '직접 누르면 겹쳐서 넘어가기'
  );
  assert.equal(applyAllReviewFixes(d, [f]).count, 0, '모두 고치기는 전환을 넣지 않는다');
  // 숏폼에서 검은 화면을 거치는 전환도 끊겨 보인다.
  const fade = reviewVideo({ ...d, transition: 'fade' }).find(x => x.id === 'join-1')!;
  assert.equal(fade.fix!.kind, 'join-cut');
  assert.equal(
    applyReviewFix({ ...d, transition: 'fade' }, fade.fix!).scenes[1].transition,
    'cut',
    '검은 화면 전환은 빼서 바로 넘어가기'
  );
});

test('자막 시간 문제를 찾아 글은 그대로 두고 다시 나눈다', () => {
  const d = base(),
    s = {
      ...d.scenes[1],
      narration: '',
      voiceTake: undefined,
      seconds: 4,
      captions: [
        { start: 0, end: 3.5, text: '첫 자막' },
        { start: 3, end: 5, text: '둘째 자막' },
      ],
    };
  d.scenes[1] = s;
  assert.match(captionProblem(s)!, /늦게 끝나요/);
  const fixed = applyReviewFix(d, { kind: 'caption-retime', scene: 1 }).scenes[1];
  assert.deepEqual(
    fixed.captions.map(c => c.text),
    ['첫 자막', '둘째 자막']
  );
  assert.equal(captionProblem(fixed), null);
  assert.equal(fixed.captions.at(-1)!.end, 4);
  assert.deepEqual(retime([{ start: 0, end: 1, text: '가' }], 3), [
    { start: 0, end: 3, text: '가' },
  ]);
  // 낭독 장면은 렌더할 때 자막을 다시 맞추니 보지 않는다.
  assert.equal(captionProblem({ ...s, narration: '읽는 문장' }), null);
});

test('배경음악·숏폼 길이: 모두 고치기는 롱폼 바꾸기를 빼고 고친 문서도 검사를 통과한다', () => {
  const d = base();
  d.bgm = {
    file: 'abcdefgh.mp3',
    title: '곡',
    author: '',
    source: '직접 올림',
    license: '직접 만듦',
    start: 0,
    volume: 0.8,
    fadeIn: 0,
    fadeOut: 0,
    duck: false,
  };
  d.scenes[0] = { ...d.scenes[0], motion: 'none' };
  d.transition = 'fade';
  d.scenes = d.scenes.map(s => ({ ...s, seconds: 16 }));
  const found = reviewVideo(d);
  assert.ok(found.some(f => f.id === 'length-short' && f.level === 'must'));
  assert.ok(found.some(f => f.id === 'bgm-loud'));
  const { doc, count } = applyAllReviewFixes(d, found);
  assert.ok(count >= 3);
  assert.equal(doc.format, 'short');
  assert.equal(doc.bgm!.duck, true);
  assert.equal(doc.bgm!.volume, 0.25);
  assert.equal(doc.scenes[0].motion, 'zoom');
  assert.ok(
    doc.scenes.slice(0, -1).every(s => s.transition === 'cut'),
    '검은 화면 전환은 빼고, 새 전환은 넣지 않는다'
  );
  validateVideoDoc(doc);
  assert.equal(applyReviewFix(d, { kind: 'to-long' }).format, undefined);
  assert.notEqual(d.bgm.volume, 0.25, '원본은 그대로');
});

test('렌더 전 점검(교수님 check_project): 낭독 110/160자, 숏폼 15초 미만, 제목 한 줄 16자, 사진 가로 600px', () => {
  const d = base();
  d.scenes[1] = { ...d.scenes[1], narration: '가'.repeat(120) };
  d.scenes[2] = { ...d.scenes[2], narration: '나'.repeat(170) };
  const f = reviewVideo(d);
  assert.equal(f.find(x => x.id === 'narration-1')!.level, 'should');
  assert.equal(f.find(x => x.id === 'narration-2')!.level, 'must');
  assert.match(f.find(x => x.id === 'narration-2')!.ai!.instruction, /110자 안으로/);
  // 본인 녹음 장면은 글자 수를 보지 않는다
  d.scenes[2] = { ...d.scenes[2], voiceTake: { file: 'abcdefgh.wav', seconds: 3 } };
  assert.ok(!reviewVideo(d).some(x => x.id === 'narration-2'));
  const short = base();
  short.scenes = short.scenes.map(s => ({ ...s, seconds: 3 }));
  assert.ok(reviewVideo(short).some(x => x.id === 'length-short-min'));
  const titled = base();
  titled.scenes[0] = {
    ...titled.scenes[0],
    layers: [
      {
        ...(titled.scenes[0].layers![0] as import('../utils/scene-doc').TextLayer),
        text: '열일곱 글자가 넘는 아주 긴 위 고정 제목',
      },
    ],
  };
  assert.equal(reviewVideo(titled).find(x => x.id === 'title-long')!.ai!.scene, 'all');
  const img = base();
  img.scenes[1] = { ...img.scenes[1], image: 'data:image/png;base64,AA==' };
  assert.ok(reviewVideo(img, [], [null, { w: 400, h: 700 }]).some(x => x.id === 'photo-small-1'));
  assert.ok(
    !reviewVideo(img, [], [null, { w: 1080, h: 1920 }]).some(x => x.id === 'photo-small-1')
  );
});
