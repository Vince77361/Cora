// 장면 그림과 자막 덧그림 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {
  validateVideoDoc,
  captionsFromText,
  splitSentences,
  type VideoDoc,
} from '../utils/scene-doc';
import {
  frameSize,
  sceneFramePng,
  captionPng,
  CAPTION_PRESETS,
  shade,
} from '../render/scene-frame';

const doc = (over: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '샘플카페 하루',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'fade',
  scenes: [
    {
      id: 'a',
      headline: '평일 점심 5분 픽업',
      body: 'DM으로 미리 주문하세요',
      captions: [{ start: 0, end: 2, text: '평일 점심, 5분이면 받아 가요.' }],
      narration: '',
      motion: 'zoom',
      seconds: 3,
    },
    {
      id: 'b',
      headline: '라떼 4,500원',
      body: '',
      captions: [],
      narration: '',
      motion: 'fade',
      seconds: 2.5,
    },
  ],
  ...over,
});

test('문장은 한국어와 영어 문장 끝에서 나뉘고 자막은 읽는 길이에 맞춰 장면을 채운다 (D93)', () => {
  assert.deepEqual(
    splitSentences('평일 점심은 짧죠. 그래서 5분 픽업을 만들었어요! 지금 DM 주세요?'),
    ['평일 점심은 짧죠.', '그래서 5분 픽업을 만들었어요!', '지금 DM 주세요?']
  );
  const caps = captionsFromText('짧은 문장. 이건 조금 더 긴 두 번째 문장입니다.', 6);
  assert.equal(caps.length, 2);
  assert.equal(caps[0].start, 0);
  assert.equal(caps.at(-1)!.end, 6);
  assert(
    caps[1].end - caps[1].start > caps[0].end - caps[0].start,
    'longer sentence stays longer on screen'
  );
  assert.equal(caps[0].end, caps[1].start);
});

test('영상 문서는 자막을 자기 장면 안에 순서대로 둔다', () => {
  assert.deepEqual(validateVideoDoc(doc()), doc());
  const late = doc();
  late.scenes[0].captions = [{ start: 0, end: 3.5, text: '너무 길어요' }];
  assert.throws(() => validateVideoDoc(late), /자막/);
  const overlap = doc();
  overlap.scenes[0].captions = [
    { start: 0, end: 2, text: '하나' },
    { start: 1.5, end: 3, text: '둘' },
  ];
  assert.throws(() => validateVideoDoc(overlap), /자막/);
  assert.throws(() => validateVideoDoc(doc({ font: 'arial' as never })), /글꼴/);
  // 숏폼은 장면 2개 이상·장면 30초까지, 롱폼은 장면 1개·긴 장면도 된다(교수님 10/26 긴 영상 편집).
  assert.throws(
    () => validateVideoDoc(doc({ format: 'short', scenes: [doc().scenes[0]] })),
    /장면/
  );
  assert.equal(validateVideoDoc(doc({ scenes: [doc().scenes[0]] })).scenes.length, 1);
  const longScene = doc();
  longScene.scenes[0].seconds = 31;
  assert.throws(() => validateVideoDoc({ ...longScene, format: 'short' }), /길이/);
  assert.equal(validateVideoDoc(longScene).scenes[0].seconds, 31);
});

test('화면 크기는 네 가지 비율을 따른다', () => {
  assert.deepEqual(frameSize('9:16'), { width: 1080, height: 1920 });
  assert.deepEqual(frameSize('16:9'), { width: 1920, height: 1080 });
  assert.deepEqual(frameSize('4:5'), { width: 1080, height: 1350 });
  assert.deepEqual(frameSize('1:1'), { width: 1080, height: 1080 });
});

test('사진 없는 장면은 알맞은 크기의 브랜드색 카드가 된다', async () => {
  const png = await sceneFramePng(doc().scenes[1], doc());
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  const { data } = await sharp(png)
    .extract({ left: 5, top: 5, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([...data.slice(0, 3)], [0x20, 0x5b, 0x4a], 'corner shows the accent color');
});

test('장면 사진은 화면을 꽉 채운다', async () => {
  const red = await sharp({
    create: { width: 400, height: 300, channels: 3, background: '#c03030' },
  })
    .jpeg()
    .toBuffer();
  const scene = { ...doc().scenes[1], image: 'data:image/jpeg;base64,' + red.toString('base64') };
  const png = await sceneFramePng(scene, doc());
  const { data } = await sharp(png)
    .extract({ left: 5, top: 1900, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert(data[0] > 150 && data[1] < 90, 'below the title shade the photo shows unchanged');
});

test('자막 프리셋(테두리 흰 글자 포함)은 투명한 덧그림으로 렌더되고 글자 상자만 칠해진다 (D92)', async () => {
  assert.deepEqual(
    CAPTION_PRESETS.map(p => p.id),
    ['basic', 'yellow', 'brand-box', 'top-small', 'outline']
  );
  for (const p of CAPTION_PRESETS) {
    const png = await captionPng('점심시간, 오늘도 짧죠', p.id, doc(), ['점심시간']);
    const img = sharp(png),
      meta = await img.metadata();
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, 1920);
    assert.equal(meta.channels, 4);
    const corner = await sharp(png)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer();
    assert.equal(corner[3], 0, p.id + ' corner is transparent');
    const stats = await sharp(png).stats();
    assert(stats.channels[3].max > 0, p.id + ' draws something');
  }
});

test('번들 글꼴에 없는 글자가 있는 자막은 화면을 만들기 전에 거절된다', async () => {
  await assert.rejects(
    () => captionPng('이모지 \u{1F600}', 'basic', doc(), []),
    /글꼴에 없는 글자/
  );
});

test('브랜드색 자막 상자는 강조색보다 어두워서 브랜드 카드 위에서도 보인다', () => {
  assert.equal(shade('#205b4a', 0), '#205b4a');
  assert.equal(shade('#205b4a', 1), '#000000');
  assert.equal(shade('#ffffff', 0.5), '#808080');
});

test('장면 영상 참조를 확인한다: id, 시작과 끝(숏폼은 60초 안)', () => {
  const ok = doc();
  ok.scenes[0].video = { source: '11111111-2222-3333-4444-555555555555', start: 0, end: 3 };
  assert.deepEqual(validateVideoDoc(ok), ok);
  const bad = doc();
  bad.scenes[0].video = { source: '../x', start: 0, end: 3 };
  assert.throws(() => validateVideoDoc(bad), /영상/);
  const long = doc();
  long.scenes[0].video = { source: '11111111-2222-3333-4444-555555555555', start: 0, end: 90 };
  assert.throws(() => validateVideoDoc({ ...long, format: 'short' }), /영상/);
  assert.equal(validateVideoDoc(long).scenes[0].video!.end, 90, '롱폼은 60초 넘는 구간도 된다');
});
