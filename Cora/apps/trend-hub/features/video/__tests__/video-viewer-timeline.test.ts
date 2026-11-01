// 영상 편집기 1단계: 뷰어 재생 계산·타임라인 편집·장면 층 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import {
  locate,
  sceneStarts,
  totalSeconds,
  visibleScenes,
  sceneEffects,
  photoBox,
  videoBox,
  videoTime,
  captionReveal,
  bgmAt,
  ZOOM_AMOUNT,
} from '../utils/playback';
import {
  resizeScene,
  moveScene,
  dropIndex,
  moveCaption,
  resizeCaption,
  insertCaption,
  appendScene,
  duplicateScene,
  removeScene,
  timingLocked,
} from '../utils/timeline';
import { sceneLayers, layersFor, scopeIds } from '../services/layers';
import { framedPhoto } from '../render/scene-frame';
import * as render from '../render/scene-video';

const doc = (o: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '시험 카페',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'fade',
  scenes: [
    {
      id: 'a',
      headline: '오늘의 라떼',
      body: '고소한 원두',
      captions: [
        { start: 0, end: 1.5, text: '시험 카페는 오늘도' },
        { start: 1.5, end: 3, text: '라떼를 내립니다' },
      ],
      narration: '',
      motion: 'zoom',
      seconds: 3,
      keywords: ['라떼'],
    },
    {
      id: 'b',
      headline: '원두',
      body: '',
      captions: [{ start: 0.5, end: 2, text: '갓 볶은 원두' }],
      narration: '',
      motion: 'fade',
      seconds: 2,
    },
    {
      id: 'c',
      headline: '매장',
      body: '',
      captions: [],
      narration: '함께 와 주세요.',
      motion: 'slide',
      seconds: 4,
    },
  ],
  ...o,
});

test('재생 시계: 시각에서 장면과 장면 안 시각을 찾는다', () => {
  const d = doc();
  assert.deepEqual(sceneStarts(d.scenes), [0, 3, 5]);
  assert.equal(totalSeconds(d.scenes), 9);
  assert.deepEqual(locate(d.scenes, 0), { index: 0, local: 0 });
  assert.deepEqual(locate(d.scenes, 3), { index: 1, local: 0 });
  assert.deepEqual(locate(d.scenes, 4.5), { index: 1, local: 1.5 });
  assert.deepEqual(locate(d.scenes, 9), { index: 2, local: 4 });
  assert.deepEqual(locate(d.scenes, 99), { index: 2, local: 4 });
});

test('움직임·전환 숫자는 렌더와 같다', () => {
  assert.equal(render.TRANSITION_SECONDS, 0.3);
  assert.equal(render.MOTION_FADE_SECONDS, 0.6);
  assert.equal(render.FPS, 30);
  const d = doc();
  // 확대: 클립 길이에 걸쳐 1 → 1.06
  assert.equal(sceneEffects(d, 0, 0).transform, 'scale(1)');
  assert.equal(sceneEffects(d, 0, 3).transform, `scale(${1 + ZOOM_AMOUNT})`);
  // 서서히 나타남: 0.6초
  assert.equal(sceneEffects(d, 1, 0.3).mediaOpacity, 0.5);
  assert.equal(sceneEffects(d, 1, 1).mediaOpacity, 1);
  // 부드럽게: 첫 장면은 처음에 어둡지 않고, 끝 0.3초 동안 어두워진다. 서서히 나타나는 장면은 들어올 때 덮개를 겹치지 않는다.
  assert.equal(sceneEffects(d, 0, 0).dim, 0);
  assert.ok(Math.abs(sceneEffects(d, 0, 2.85).dim - 0.5) < 1e-9);
  assert.equal(sceneEffects(d, 1, 0).dim, 0);
  assert.equal(sceneEffects(d, 2, 0).dim, 1);
  // 밀기(기본 모양): 0.5초 동안 오른쪽에서
  assert.equal(sceneEffects(d, 2, 0.25).transform, 'translateX(50%)');
  assert.equal(sceneEffects(d, 2, 1).transform, 'none');
  // 밀기(매거진): 1.08배로 왼쪽에서 오른쪽으로 흐른다. 글자 층은 0.15초 뒤 0.6초 동안 나타난다.
  const m = doc({ look: 'magazine' });
  assert.equal(sceneEffects(m, 2, 0).transform, 'translate(0%, -4%) scale(1.08)');
  assert.equal(sceneEffects(m, 2, 0.15).textOpacity, 0);
  assert.ok(Math.abs(sceneEffects(m, 2, 0.45).textOpacity - 0.5) < 1e-9);
  assert.equal(sceneEffects(d, 2, 0).textOpacity, 1);
  // 올린 영상 장면은 확대하지 않는다
  const v = doc();
  v.scenes[0].video = { source: '00000000-0000-0000-0000-000000000000', start: 0, end: 3 };
  assert.equal(sceneEffects(v, 0, 2).transform, 'none');
});

test('겹쳐서 바뀜: 0.3초 동안 앞 장면이 계속 흐르고 다음 장면이 위에서 나타난다', () => {
  const d = doc({ transition: 'crossfade' });
  assert.deepEqual(visibleScenes(d, 2), [{ index: 0, local: 2, opacity: 1 }]);
  const v = visibleScenes(d, 3.15);
  assert.equal(v.length, 2);
  assert.equal(v[0].index, 0);
  assert.ok(Math.abs(v[0].local - 3.15) < 1e-9);
  assert.equal(v[1].index, 1);
  assert.ok(Math.abs(v[1].opacity - 0.5) < 1e-9);
  assert.equal(visibleScenes(doc(), 3.15).length, 1);
  // 크로스페이드 클립은 0.3초 더 길어서 움직임도 그 길이에 걸친다.
  assert.equal(sceneEffects(d, 0, 3.3).transform, `scale(${1 + ZOOM_AMOUNT})`);
});

test('사진 자리는 렌더의 framedPhoto와 같은 부분을 보여 준다', async () => {
  // 왼쪽 절반 빨강, 오른쪽 절반 파랑인 400×200 사진을 9:16 칸 오른쪽 끝(x=1)에 두면 파랑만 보인다.
  const raw = await sharp({
    create: { width: 400, height: 200, channels: 3, background: '#ff0000' },
  })
    .composite([
      {
        input: await sharp({
          create: { width: 200, height: 200, channels: 3, background: '#0000ff' },
        })
          .png()
          .toBuffer(),
        left: 200,
        top: 0,
      },
    ])
    .png()
    .toBuffer();
  const uri = 'data:image/png;base64,' + raw.toString('base64'),
    W = 90,
    H = 160,
    frame = { x: 1, y: 0.5, zoom: 1.5 };
  const out = await framedPhoto(uri, W, H, frame, undefined),
    px = await sharp(Buffer.from(out.split(',')[1], 'base64'))
      .raw()
      .toBuffer({ resolveWithObject: true });
  const b = photoBox(400, 200, W, H, frame);
  // 칸의 각 점이 원본의 어느 점인지 거꾸로 셈해서 렌더 결과와 색이 같은지 본다.
  for (const [cx, cy] of [
    [2, 2],
    [45, 80],
    [88, 150],
  ]) {
    const ox = Math.floor(((cx / W - b.x) / b.w) * 400),
      oy = Math.floor(((cy / H - b.y) / b.h) * 200),
      expectBlue = ox >= 200;
    const i = (cy * px.info.width + cx) * px.info.channels,
      blue = px.data[i + 2] > 200 && px.data[i] < 50;
    assert.equal(blue, expectBlue, `(${cx},${cy}) → 원본 (${ox},${oy})`);
  }
  assert.deepEqual(photoBox(100, 100, 100, 100), { x: -0, y: -0, w: 1, h: 1 });
  // 영상: 칸보다 넓은 영상은 가로로 넘치고 x=0이면 왼쪽 끝을 보인다.
  const v = videoBox(1920, 1080, 1080, 1920, { x: 0, y: 0.5, zoom: 1 });
  assert.equal(v.x, -0);
  assert.ok(v.w > 1);
  assert.ok(Math.abs(v.h - 1) < 1e-9);
  assert.equal(videoTime({ source: 'x', start: 2, end: 4, speed: 2 }, 0.5), 3);
  assert.ok(Math.abs(videoTime({ source: 'x', start: 2, end: 4 }, 10) - (4 - 1 / 30)) < 1e-9);
});

test('타자 자막은 렌더처럼 최대 8단계로 드러난다', () => {
  const c = { start: 1, end: 3 };
  assert.equal(captionReveal(c, 10, undefined, 0.5), null);
  assert.deepEqual(captionReveal(c, 10, undefined, 2), {});
  assert.deepEqual(captionReveal(c, 16, 'typewriter', 1), { visible: 2 });
  assert.deepEqual(captionReveal(c, 16, 'typewriter', 2.9), { visible: 16 });
  assert.equal(captionReveal(c, 16, 'typewriter', 3.1), null);
});

test('배경음악 위치와 페이드', () => {
  const b = {
    file: 'a.mp3',
    title: 't',
    author: '',
    source: 's',
    license: 'l',
    start: 5,
    volume: 0.5,
    fadeIn: 2,
    fadeOut: 2,
    duck: true,
  };
  assert.deepEqual(bgmAt(b, 1, 10, 60), { at: 6, volume: 0.25 });
  assert.deepEqual(bgmAt(b, 5, 10, 60), { at: 10, volume: 0.5 });
  assert.deepEqual(bgmAt(b, 9.5, 10, 60), { at: 14.5, volume: 0.125 });
  assert.equal(bgmAt(b, 10, 30, 12).at, 3);
});

test('장면 길이 바꾸기: 숏폼 1~30초(롱폼은 제한 없음), 넘치는 자막은 맞추거나 빼고 문서는 늘 유효하다', () => {
  const r = resizeScene(doc(), 0, 1.53);
  assert.equal(r.doc.scenes[0].seconds, 1.5);
  assert.equal(r.dropped, 1);
  assert.deepEqual(r.doc.scenes[0].captions, [{ start: 0, end: 1.5, text: '시험 카페는 오늘도' }]);
  validateVideoDoc(r.doc);
  const c = resizeScene(doc(), 0, 2);
  assert.equal(c.dropped, 0);
  assert.equal(c.doc.scenes[0].captions[1].end, 2);
  validateVideoDoc(c.doc);
  assert.equal(resizeScene(doc(), 0, 0.2).doc.scenes[0].seconds, 1);
  assert.equal(resizeScene({ ...doc(), format: 'short' }, 0, 99).doc.scenes[0].seconds, 30);
  assert.equal(resizeScene(doc(), 0, 99).doc.scenes[0].seconds, 99, '롱폼은 30초 제한 없음');
  assert.equal(timingLocked(doc().scenes[2]), true);
  assert.equal(timingLocked(doc().scenes[0]), false);
});

test('장면 순서: 끌어 놓은 자리 계산과 옮기기', () => {
  const d = doc();
  assert.deepEqual(
    moveScene(d, 0, 2).scenes.map(s => s.id),
    ['b', 'c', 'a']
  );
  assert.deepEqual(
    moveScene(d, 2, 0).scenes.map(s => s.id),
    ['c', 'a', 'b']
  );
  assert.equal(moveScene(d, 1, 1), d);
  // 장면 a(0~3)를 끌어 c 가운데(7초) 너머 8초에 놓으면 맨 뒤
  assert.equal(dropIndex(d.scenes, 0, 8), 2);
  assert.equal(dropIndex(d.scenes, 0, 4.2), 1);
  assert.equal(dropIndex(d.scenes, 0, 1), 0);
  assert.equal(dropIndex(d.scenes, 2, 0.5), 0);
  assert.equal(dropIndex(d.scenes, 2, 3.5), 1);
});

test('자막 옮기기·늘이기는 앞뒤 자막과 장면을 넘지 않는다', () => {
  const d = doc();
  assert.deepEqual(moveCaption(d, 1, 0, 1).scenes[1].captions[0], {
    start: 0.5,
    end: 2,
    text: '갓 볶은 원두',
  }); // 끝을 넘으면 장면 끝에 붙는다
  assert.deepEqual(moveCaption(d, 1, 0, 0).scenes[1].captions[0], {
    start: 0,
    end: 1.5,
    text: '갓 볶은 원두',
  });
  const a = moveCaption(d, 0, 1, 0.2);
  assert.equal(a.scenes[0].captions[1].start, 1.5); // 앞 자막에 막힘
  assert.equal(resizeCaption(d, 0, 0, 'end', 2.5).scenes[0].captions[0].end, 1.5);
  assert.equal(resizeCaption(d, 0, 0, 'end', 0.1).scenes[0].captions[0].end, 0.2);
  assert.equal(resizeCaption(d, 0, 1, 'start', 1).scenes[0].captions[1].start, 1.5);
  assert.equal(resizeCaption(d, 0, 1, 'start', 2.2).scenes[0].captions[1].start, 2.2);
  validateVideoDoc(resizeCaption(d, 0, 1, 'start', 2.2));
  const ins = insertCaption(d, 1, 0)!;
  assert.equal(ins.index, 0);
  assert.deepEqual(ins.doc.scenes[1].captions[0], { start: 0, end: 0.5, text: '새 자막' });
  validateVideoDoc(ins.doc);
  assert.equal(insertCaption(d, 1, 1), null);
  assert.equal(insertCaption(d, 0, 1), null);
});

test('장면 더하기·복제·지우기: 숏폼은 2~20개, 롱폼은 1개부터 제한 없음', () => {
  const d = doc();
  const a = appendScene(d, 'new-1')!;
  assert.equal(a.scenes.length, 4);
  validateVideoDoc(a);
  assert.equal(duplicateScene(d, 0, 'dup')!.scenes[1].id, 'dup');
  assert.equal(removeScene({ ...d, format: 'short', scenes: d.scenes.slice(0, 2) }, 0), null);
  assert.equal(
    removeScene({ ...d, scenes: d.scenes.slice(0, 2) }, 0)!.scenes.length,
    1,
    '롱폼은 1장까지'
  );
  assert.equal(removeScene(d, 0)!.scenes.length, 2);
  const full = {
    ...d,
    format: 'short' as const,
    scenes: Array.from({ length: 20 }, (_, i) => ({ ...d.scenes[1], id: 's' + i })),
  };
  assert.equal(appendScene(full, 'x'), null);
  assert.equal(duplicateScene(full, 0, 'x'), null);
  assert.equal(
    appendScene({ ...full, format: undefined }, 'x')!.scenes.length,
    21,
    '롱폼은 20개 제한 없음'
  );
});

test('장면 층: 렌더와 같은 SVG를 주고, id가 장면마다 겹치지 않는다', () => {
  const ph = 'data:image/png;base64,AA==';
  const m = doc({ look: 'magazine' });
  m.scenes[0].image = ph;
  m.scenes[0].tag = 'STORY';
  const cover = sceneLayers(m, 0);
  assert.equal(cover.look, 'magazine');
  assert.deepEqual(cover.panel, { x: 0, y: 0, w: 1080, h: 1920 });
  assert.equal(cover.background, undefined);
  // 11/2: 매거진 그라데이션은 뺐다. id 겹침 막기는 사진 없는 표지 배경의 필름 결(filter)로 본다.
  assert.doesNotMatch(cover.overlay!, /Gradient/);
  const mood = sceneLayers(doc({ look: 'magazine' }), 0);
  assert.match(mood.background!, /id="s0b-grain"/);
  assert.match(mood.background!, /url\(#s0b-grain\)/);
  assert.doesNotMatch(mood.background!, /id="grain"/);
  assert.equal(cover.captions.length, 2);
  assert.equal(cover.captions[0].glyphs, 8);
  const body = sceneLayers(m, 1);
  assert.equal(body.panel, null);
  assert.match(body.background!, /<svg/);
  const classic = sceneLayers(doc(), 0);
  assert.equal(classic.look, 'classic');
  assert.equal(classic.panel, null);
  assert.match(classic.overlay!, /fill="#205b4a"/);
  const withPhoto = doc();
  withPhoto.scenes[0].image = ph;
  assert.doesNotMatch(sceneLayers(withPhoto, 0).overlay!, /<image/);
  const card = doc();
  card.scenes[0].image = ph;
  card.scenes[0].card = true;
  assert.equal(sceneLayers(card, 0).look, 'card');
  assert.equal(sceneLayers(card, 0).overlay, undefined);
  assert.equal(sceneLayers({ ...doc(), burnCaptions: false }, 0).captions.length, 0);
  // 매거진은 제목과 같은 자막을 두 번 그리지 않는다.
  const dup = doc({ look: 'magazine' });
  dup.scenes[1].captions = [{ start: 0, end: 1, text: '원두' }];
  assert.equal(sceneLayers(dup, 1).captions.length, 0);
  assert.equal(scopeIds('<g id="a" fill="url(#a)"/>', 'p'), '<g id="p-a" fill="url(#p-a)"/>');
});

test('장면 층 요청: 고른 장면만, 글꼴에 없는 글자는 그 장면만 오류', () => {
  const d = doc();
  d.scenes[1].headline = '원두 ☃';
  const r = layersFor(d, [0, 1]).layers;
  assert.ok('overlay' in r[0]);
  assert.match((r[1] as { error: string }).error, /글꼴에 없는 글자/);
  assert.equal(Object.keys(layersFor(doc(), undefined).layers).length, 3);
  assert.throws(() => layersFor(doc(), [5]), /장면 번호/);
  assert.throws(() => layersFor({ ...doc(), ratio: '2:1' }, [0]), /비율/);
});

test('뷰어 재생 파일의 Range 요청: 한 구간만, 틀리면 416', async () => {
  const { parseRange } = await import('@/features/video/services/media-file');
  assert.equal(parseRange(null, 100), null);
  assert.deepEqual(parseRange('bytes=0-', 100), { start: 0, end: 99 });
  assert.deepEqual(parseRange('bytes=10-19', 100), { start: 10, end: 19 });
  assert.deepEqual(parseRange('bytes=90-500', 100), { start: 90, end: 99 });
  assert.deepEqual(parseRange('bytes=-10', 100), { start: 90, end: 99 });
  for (const bad of ['bytes=100-', 'bytes=5-1', 'bytes=-', 'items=0-1', 'bytes=0-1,5-6'])
    assert.equal(parseRange(bad, 100), 'bad', bad);
});
