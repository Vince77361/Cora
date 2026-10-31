// 영상 편집기 2단계: 장면 요소(글자·이미지) 검증·타임라인·렌더 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {
  validateVideoDoc,
  type VideoDoc,
  type TextLayer,
  type ImageLayer,
} from '../utils/scene-doc';
import {
  resizeScene,
  updateLayer,
  moveLayerTime,
  resizeLayerTime,
  addLayer,
  removeLayer,
  duplicateLayer,
  reorderLayer,
  detachTemplateText,
} from '../utils/timeline';
import { splitScene } from '../utils/editing';
import { textLayerSvg, imageLayerPng } from '../render/layers';
import { sceneLayers } from '../services/layers';
import { magazineOverlayPng, magazineOverlaySvg } from '../render/magazine';
import { sceneFramePng } from '../render/scene-frame';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { run, ffmpegBin } from '@/features/video/services/ffmpeg';

const text = (o: Partial<TextLayer> = {}): TextLayer => ({
  id: 't1',
  kind: 'text',
  text: '오늘만 20% 할인',
  start: 0,
  end: 2,
  x: 0.1,
  y: 0.4,
  w: 0.8,
  anim: 'none',
  size: 80,
  weight: 700,
  color: '#ffffff',
  align: 'center',
  lineHeight: 1.2,
  letterSpacing: 0,
  ...o,
});
const doc = (o: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '시험 카페',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes: [
    {
      id: 'a',
      headline: '오늘의 라떼',
      body: '고소한 원두',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 3,
      background: '#000000',
      layers: [text()],
    },
    {
      id: 'b',
      headline: '원두',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 2,
    },
  ],
  ...o,
});
let png = '';
const pngImage = async () =>
  png ||
  (png =
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ff0000' } })
        .png()
        .toBuffer()
    ).toString('base64'));

test('요소 검증: 범위·개수·시간·글꼴', () => {
  assert.equal((validateVideoDoc(doc()).scenes[0].layers![0] as TextLayer).text, '오늘만 20% 할인');
  const bad = (patch: Partial<TextLayer>, re: RegExp) => {
    const d = doc();
    d.scenes[0].layers = [text(patch)];
    assert.throws(() => validateVideoDoc(d), re);
  };
  bad({ end: 4 }, /시간은 장면 안/);
  bad({ start: 2, end: 1 }, /시간은 장면 안/);
  bad({ size: 5 }, /글자 크기/);
  bad({ color: 'red' }, /#RRGGBB/);
  bad({ text: '' }, /글/);
  bad({ anim: 'spin' as never }, /나타남/);
  bad({ x: 3 }, /가로 위치/);
  const many = doc();
  many.scenes[0].layers = Array.from({ length: 11 }, (_, k) => text({ id: 't' + k }));
  assert.throws(() => validateVideoDoc(many), /10개까지/);
  const dup = doc();
  dup.scenes[0].layers = [text(), text()];
  assert.throws(() => validateVideoDoc(dup), /아이디/);
  // 빈 목록은 저장하지 않는다
  const empty = doc();
  empty.scenes[0].layers = [];
  assert.equal(validateVideoDoc(empty).scenes[0].layers, undefined);
});

test('요소 타임라인: 옮기기·늘이기·더하기·순서, 장면 길이와 나누기', () => {
  const d = doc();
  assert.deepEqual(moveLayerTime(d, 0, 't1', 2).scenes[0].layers![0].start, 1);
  assert.equal(resizeLayerTime(d, 0, 't1', 'end', 9).scenes[0].layers![0].end, 3);
  assert.equal(resizeLayerTime(d, 0, 't1', 'start', 1.95).scenes[0].layers![0].start, 1.8);
  assert.equal(
    (updateLayer(d, 0, 't1', { text: '바뀐 글' }).scenes[0].layers![0] as TextLayer).text,
    '바뀐 글'
  );
  const two = addLayer(d, 0, text({ id: 't2', end: 10 }))!;
  assert.equal(two.scenes[0].layers![1].end, 3);
  validateVideoDoc(two);
  assert.deepEqual(
    reorderLayer(two, 0, 't1', 1).scenes[0].layers!.map(l => l.id),
    ['t2', 't1']
  );
  assert.equal(duplicateLayer(d, 0, 't1', 't9')!.scenes[0].layers![1].id, 't9');
  assert.equal(removeLayer(d, 0, 't1').scenes[0].layers, undefined);
  const r = resizeScene(two, 0, 1);
  assert.equal(r.doc.scenes[0].layers!.length, 2);
  assert.equal(r.doc.scenes[0].layers![0].end, 1);
  validateVideoDoc(r.doc);
  const late = addLayer(d, 0, text({ id: 'late', start: 2.5, end: 3 }))!;
  assert.equal(resizeScene(late, 0, 2).dropped, 1);
  const sp = splitScene(late, 0, 2, 'new');
  assert.deepEqual(
    sp.scenes[0].layers!.map(l => [l.id, l.end]),
    [['t1', 2]]
  );
  assert.deepEqual(
    sp.scenes[1].layers!.map(l => [l.id, l.start, l.end]),
    [['late', 0.5, 1]]
  );
  validateVideoDoc(sp);
});

test('글자 요소 SVG: 요소 폭 안에서 줄바꿈, 상자는 글자를 감싼다', () => {
  const a = textLayerSvg(text(), {}, doc());
  assert.equal(a.width, 864);
  assert.ok(a.height > 80 && a.height < 120);
  assert.doesNotMatch(a.svg, /<rect/);
  const b = textLayerSvg(text({ bg: '#205b4a', align: 'left', w: 0.9 }), {}, doc());
  assert.match(b.svg, /<rect x="0"/);
  assert.ok(b.height > a.height);
  const narrow = textLayerSvg(text({ w: 0.2 }), {}, doc());
  assert.ok(narrow.height > a.height * 1.5, '좁으면 여러 줄');
  assert.throws(() => textLayerSvg(text({ text: '☃' }), {}, doc()), /글꼴에 없는 글자/);
  const l = sceneLayers(doc(), 0);
  assert.ok('svg' in l.elements.t1);
  assert.equal(l.boxes.map(b => b.field).join(), 'headline,body');
});

test('자유 배치로 풀기: 템플릿 글자와 같은 자리·모습의 요소가 된다(픽셀 비교)', async () => {
  for (const look of ['magazine', undefined] as const) {
    const d = doc({ look });
    d.scenes[0].layers = undefined;
    d.scenes[0].background = undefined;
    const boxes = sceneLayers(d, 0).boxes;
    assert.equal(boxes.length, 2);
    const after = detachTemplateText(d, 0, boxes, 1080, 1920, f => f)!;
    assert.equal(after.scenes[0].headline, '');
    assert.equal(after.scenes[0].layers!.length, 2);
    validateVideoDoc(after);
    // 풀기 전 글자 층과, 푼 뒤 (빈 글자 층 + 요소)를 합친 그림이 같아야 한다.
    // 사진 없는 기본 모양은 바탕까지 그린 한 장(overlay 아님)이 뷰어·렌더의 모습이다.
    const before = look
      ? await magazineOverlayPng(d.scenes[0], d, 0)
      : await sceneFramePng(d.scenes[0], d, 1, false);
    const base = look
      ? await magazineOverlayPng(after.scenes[0], after, 0)
      : await sceneFramePng(after.scenes[0], after, 1, false);
    const parts = after.scenes[0].layers!.map(l => {
      const t = textLayerSvg(l as TextLayer, after.scenes[0], after);
      return {
        input: Buffer.from(t.svg),
        left: Math.round(l.x * 1080),
        top: Math.round(l.y * 1920),
      };
    });
    const merged = await sharp(base).composite(parts).raw().toBuffer(),
      orig = await sharp(before).raw().toBuffer();
    let diff = 0;
    for (let k = 0; k < orig.length; k += 4)
      if ([0, 1, 2, 3].some(c => Math.abs(orig[k + c] - merged[k + c]) > 40)) diff++;
    assert.ok(diff / (orig.length / 4) < 0.002, `${look ?? 'classic'} 다른 화소 ${diff}`);
  }
  assert.equal(
    magazineOverlaySvg(doc({ look: 'magazine' }).scenes[0], doc({ look: 'magazine' }), 0),
    magazineOverlaySvg(doc({ look: 'magazine' }).scenes[0], doc({ look: 'magazine' }), 0, []),
    '자리 기록은 그림을 바꾸지 않는다'
  );
});

test('렌더: 요소가 정해진 자리·시간에 그려지고 떠오름·이미지 모서리가 FFmpeg에서 돈다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-layers-'));
  try {
    const src = await pngImage(),
      d = doc();
    d.scenes[0].headline = '';
    d.scenes[0].body = '';
    d.brand = ' ';
    const img: ImageLayer = {
      id: 'i1',
      kind: 'image',
      src,
      start: 1,
      end: 3,
      x: 0,
      y: 0.8,
      w: 0.5,
      h: 0.1,
      radius: 0.2,
      anim: 'rise',
    };
    d.scenes[0].layers = [text({ bg: '#ffffff', color: '#000000', anim: 'fade' }), img];
    assert.ok((await sharp(await imageLayerPng(img, d)).metadata()).hasAlpha);
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const frame = async (t: number) => {
      const out = path.join(dir, `f${t}.png`);
      await run(ffmpegBin(), ['-y', '-ss', String(t), '-i', r.file, '-frames:v', '1', out], {
        failMessage: 'frame',
      });
      return sharp(out).raw().toBuffer({ resolveWithObject: true });
    };
    const px = (
      f: { data: Buffer; info: { width: number; channels: number } },
      x: number,
      y: number
    ) => {
      const i = (Math.round(y) * f.info.width + Math.round(x)) * f.info.channels;
      return [f.data[i], f.data[i + 1], f.data[i + 2]];
    };
    // 0.9초: 글자 상자(흰색)가 보이고 이미지는 아직(1초부터) 없다. 2초: 이미지(빨강)가 왼쪽 아래 자리에 있다.
    const a = await frame(0.9),
      b = await frame(2);
    const boxEdge = px(a, 540 * 0.5, 960 * 0.4 + 4);
    assert.ok(boxEdge[0] > 200 && boxEdge[1] > 200, '상자 ' + boxEdge);
    assert.ok(px(a, 60, 960 * 0.85)[0] < 60, '1초 전 이미지 없음 ' + px(a, 60, 960 * 0.85));
    const red = px(b, 135, 960 * 0.85);
    assert.ok(red[0] > 180 && red[1] < 80, '이미지 ' + red);
    // 장면 2에는 요소가 없다
    const c = await frame(4);
    assert.ok(px(c, 540 * 0.5, 960 * 0.4 + 4)[0] < 230 || px(c, 540 * 0.5, 960 * 0.4 + 4)[1] < 230);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
