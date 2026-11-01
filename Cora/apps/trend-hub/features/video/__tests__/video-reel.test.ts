// 사진 릴스(유비 10/30, 레퍼런스 유빈이tmi·fashion_platform·the_edit): 장면마다 사진 꽉 채움, 첫 장면에만 말머리·표지 제목, 상자 없는 테두리 자막.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateShortsScript,
  shortsPrompt,
  validateShortsRequest,
  sampleShortsScript,
  coverLines,
  VIDEO_TYPES,
} from '../utils/shorts-script';
import { shortsDoc, coverLayers } from '../services/shorts-ai';
import { sceneFrameSvg, captionSvg, CAPTION_PRESETS } from '../render/scene-frame';
import { validateVideoDoc } from '../utils/scene-doc';

const aiJson = JSON.stringify({
  type: 'reel',
  kicker: '저장하고 봐야 하는',
  title: '흔하지 않은 / 롱슬리브 / 4개',
  visual_style: 'street fashion photo',
  scenes: [
    {
      narration: '무지 롱슬리브, *아직도* 입어?',
      image_prompt: 'man in plain long sleeve',
      image_prompt_2: 'sleeve close-up',
    },
    {
      narration: '요즘은 *페이크 레이어드*가 대세임.',
      image_prompt: 'fake layered tee',
      image_prompt_2: 'hem detail',
    },
    {
      narration: '저장해 두고 *가을*에 꺼내 봐.',
      image_prompt: 'autumn street outfit',
      image_prompt_2: 'shoes',
    },
  ],
  facts: [],
});

test('사진 릴스가 영상 유형 맨 앞이고 바로 만들 수 있다', () => {
  assert.equal(VIDEO_TYPES[0].id, 'reel');
  assert.equal(VIDEO_TYPES[0].ready, true);
  assert.equal(
    validateShortsRequest({ topic: '가을 롱슬리브', count: 3, type: 'reel' }).type,
    'reel'
  );
});

test('대본: 모든 장면이 사진, 말머리 18자·표지 제목 3줄까지', () => {
  const s = validateShortsScript(aiJson, { count: 3, type: 'reel' });
  assert.equal(s.type, 'reel');
  assert.equal(s.kicker, '저장하고 봐야 하는');
  assert.ok(s.scenes.every(x => x.visual?.kind === 'photo'));
  assert.deepEqual(coverLines(s.title), ['흔하지 않은', '롱슬리브', '4개']);
  const long = validateShortsScript(
    JSON.parse(aiJson.replace('저장하고 봐야 하는', '가'.repeat(40))),
    { type: 'reel' }
  );
  assert.equal(Array.from(long.kicker ?? '').length, 18);
});

test('프롬프트: 레퍼런스 말투(1인칭 훅·구어체), 사진 장면, 판 규칙 없음', () => {
  const p = shortsPrompt(validateShortsRequest({ topic: '가을 롱슬리브', count: 4, type: 'reel' }));
  assert.match(p, /사진 릴스/);
  assert.match(p, /kicker/);
  assert.match(p, /내 나이 고3/);
  assert.match(p, /줄마다 12자/);
  assert.doesNotMatch(p, /bars\(items/);
});

test('예시 대본(AI 꺼짐)도 사진 릴스 모양', () => {
  const s = sampleShortsScript(
    validateShortsRequest({
      topic: '가을 롱슬리브',
      count: 3,
      type: 'reel',
      material: '페이크 레이어드가 인기다. 워싱 데님과 어울린다.',
    })
  );
  assert.equal(s.type, 'reel');
  assert.ok(s.scenes.every(x => x.visual?.kind === 'photo'));
});

test('영상 문서: reel 모양, 테두리 자막, 표지 글자는 영상이 아니라 썸네일에(11/2), 위 고정 제목 없음, 컷', () => {
  const d = shortsDoc(validateShortsScript(aiJson, { count: 3, type: 'reel' }), {
    brand: '무드웨어',
    accent: '#205b4a',
  });
  assert.equal(d.look, 'reel');
  assert.equal(d.captionStyle, 'outline');
  assert.equal(d.transition, 'cut');
  assert.ok(d.scenes.every(sc => !sc.layers?.length));
  assert.deepEqual(d.thumbnail, {
    kicker: '저장하고 봐야 하는',
    title: '흔하지 않은 / 롱슬리브 / 4개',
  });
  assert.ok(d.scenes.every(sc => !sc.visual && !sc.boardBg));
  assert.equal(validateVideoDoc(d).look, 'reel');
});

test('장면 그림: 사진 꽉 채움, 아래 그라데이션 없음(11/2), 브랜드 글자 없음', () => {
  const d = shortsDoc(validateShortsScript(aiJson, { count: 3, type: 'reel' }), {
    brand: '무드웨어',
    accent: '#205b4a',
  });
  const sc = { ...d.scenes[1], image: 'x.jpg' };
  const svg = sceneFrameSvg(sc, d, { overlay: false, photo: 'data:image/png;base64,AA' });
  assert.match(
    svg,
    /<image href="data:image\/png;base64,AA" x="0" y="0" width="1080" height="1920"/
  );
  assert.doesNotMatch(svg, /id="reelShade"/);
  assert.doesNotMatch(svg, /무드웨어/);
  const over = sceneFrameSvg(sc, d, { overlay: true });
  assert.doesNotMatch(over, /id="reelShade"/);
  assert.doesNotMatch(over, /<image/);
  assert.doesNotMatch(
    sceneFrameSvg({ ...d.scenes[0], image: 'x.jpg' }, d, { overlay: false }),
    /reelShade/
  );
  // 예전 문서(첫 장면에 표지 글자가 있는 것)도 영상에는 그라데이션을 그리지 않는다(그라데이션은 썸네일에만).
  const legacy = { ...d.scenes[0], layers: coverLayers('말머리', '제목 / 둘째 줄', 2) };
  assert.doesNotMatch(sceneFrameSvg(legacy, d, { overlay: true }), /reelShade/);
});

test('테두리 자막: 상자 없이 흰 글자 + 검은 테두리, 화면 70% 높이 근처', () => {
  assert.ok(CAPTION_PRESETS.some(p => p.id === 'outline'));
  const d = shortsDoc(validateShortsScript(aiJson, { count: 3, type: 'reel' }), {
    brand: '무드웨어',
    accent: '#205b4a',
  });
  const svg = captionSvg('요즘은 페이크 레이어드가 대세임.', 'outline', d, []);
  assert.doesNotMatch(svg, /<rect/);
  assert.match(svg, /stroke="#000000"/);
  assert.match(svg, /fill="#ffffff"/);
});

test('사진 장면 정지 화면: 아래까지 사진색 그대로(그라데이션은 썸네일에만, 11/2)', async () => {
  const sharp = (await import('sharp')).default;
  const { sceneFramePng } = await import('../render/scene-frame');
  const red = await sharp({
    create: { width: 400, height: 700, channels: 3, background: { r: 220, g: 40, b: 40 } },
  })
    .jpeg()
    .toBuffer();
  const d = shortsDoc(validateShortsScript(aiJson, { count: 3, type: 'reel' }), {
    brand: '무드웨어',
    accent: '#205b4a',
  });
  const photo = 'data:image/jpeg;base64,' + red.toString('base64');
  const png = await sceneFramePng({ ...d.scenes[1], image: photo }, d);
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  const px = async (y: number, file = png) => [
    ...(await sharp(file)
      .extract({ left: 540, top: y, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer()),
  ];
  const top = await px(100),
    bottom = await px(1900);
  assert.ok(top[0] > 200 && top[1] < 70, String(top));
  assert.ok(bottom[0] > 200 && bottom[1] < 70, String(bottom));
  const first = await sceneFramePng({ ...d.scenes[0], image: photo }, d);
  assert.ok((await px(1900, first))[0] > 200, '첫 장면도 영상에서는 그라데이션 없음');
});
