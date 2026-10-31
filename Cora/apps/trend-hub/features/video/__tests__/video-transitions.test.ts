// 영상 편집기 3단계: 장면 사이별 전환·사진 '전체 보기' 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import {
  boundary,
  overlaps,
  sceneSpan,
  visibleScenes,
  sceneEffects,
  transitionStyle,
  containBox,
} from '../utils/playback';
import { framedPhoto } from '../render/scene-frame';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { probe, run, ffmpegBin } from '@/features/video/services/ffmpeg';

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
      headline: '하나',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 2,
      background: '#ff0000',
    },
    {
      id: 'b',
      headline: '둘',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 2,
      background: '#00ff00',
    },
    {
      id: 'c',
      headline: '셋',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 2,
      background: '#0000ff',
    },
  ],
  ...o,
});

test('전환 검증: 장면별 값과 새 종류, 잘못된 값은 거절', () => {
  const d = doc({ transition: 'slide' });
  d.scenes[0].transition = 'wipe';
  const v = validateVideoDoc(d);
  assert.equal(v.transition, 'slide');
  assert.equal(v.scenes[0].transition, 'wipe');
  assert.equal(v.scenes[1].transition, undefined);
  const bad = doc();
  bad.scenes[1].transition = 'spin' as never;
  assert.throws(() => validateVideoDoc(bad), /2번 장면 전환/);
  assert.throws(() => validateVideoDoc({ ...doc(), transition: 'spin' }), /장면 전환/);
});

test('경계마다 전환: 장면 값이 영상 기본값보다 먼저, 겹치는 전환만 클립이 길어진다', () => {
  const d = doc({ transition: 'crossfade' });
  d.scenes[1].transition = 'cut';
  assert.equal(boundary(d, 0), 'crossfade');
  assert.equal(boundary(d, 1), 'cut');
  assert.equal(sceneSpan(d, 0), 2.3);
  assert.equal(sceneSpan(d, 1), 2);
  assert.equal(sceneSpan(d, 2), 2);
  assert.ok(
    overlaps('slide') &&
      overlaps('wipe') &&
      overlaps('zoom') &&
      !overlaps('fade') &&
      !overlaps('cut')
  );
  // 2.15초: 첫 경계(겹쳐서)라 두 장면, 4.15초: 둘째 경계(바로)라 한 장면
  assert.equal(visibleScenes(d, 2.15).length, 2);
  assert.equal(visibleScenes(d, 4.15).length, 1);
  const s = doc();
  s.scenes[0].transition = 'slide';
  const v = visibleScenes(s, 2.15);
  assert.equal(v[1].opacity, 1);
  assert.deepEqual(transitionStyle(v[0].fx), { transform: 'translateX(-50%)' });
  assert.deepEqual(transitionStyle(v[1].fx), { transform: 'translateX(50%)' });
  const w = doc();
  w.scenes[0].transition = 'wipe';
  assert.deepEqual(transitionStyle(visibleScenes(w, 2.15)[1].fx), { clipPath: 'inset(0 0 0 50%)' });
  // 부드럽게는 그 경계에서만 어두워진다
  const f = doc();
  f.scenes[0].transition = 'fade';
  assert.ok(sceneEffects(f, 0, 1.85).dim > 0);
  assert.ok(sceneEffects(f, 1, 0.1).dim > 0);
  assert.equal(sceneEffects(f, 1, 1.85).dim, 0);
  assert.equal(sceneEffects(f, 2, 0.1).dim, 0);
});

test('사진 전체 보기: 사진 전체가 들어가고 빈 곳은 흐린 사진·단색', async () => {
  // 가로 사진(빨강, 가운데 흰 줄)을 9:16 칸에 전체 보기로: 가운데는 사진, 위아래는 바탕
  const raw = await sharp({
    create: { width: 400, height: 200, channels: 3, background: '#ff0000' },
  })
    .png()
    .toBuffer();
  const uri = 'data:image/png;base64,' + raw.toString('base64');
  const b = containBox(400, 200, 90, 160);
  assert.equal(b.w, 1);
  assert.ok(Math.abs(b.h - 0.28125) < 1e-9);
  assert.ok(Math.abs(b.y - 0.359375) < 1e-9);
  const px = async (u: string, x: number, y: number) => {
    const r = await sharp(Buffer.from(u.split(',')[1], 'base64'))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const i = (y * r.info.width + x) * r.info.channels;
    return [r.data[i], r.data[i + 1], r.data[i + 2]];
  };
  const dark = await framedPhoto(uri, 90, 160, undefined, undefined, {
    fit: 'contain',
    backdrop: 'dark',
    brand: '#205b4a',
  });
  assert.deepEqual(await px(dark, 45, 80), [255, 0, 0]);
  assert.deepEqual(await px(dark, 45, 10), [17, 17, 17]);
  const brand = await framedPhoto(uri, 90, 160, undefined, undefined, {
    fit: 'contain',
    backdrop: 'brand',
    brand: '#205b4a',
  });
  assert.deepEqual(await px(brand, 45, 150), [32, 91, 74]);
  const blur = await framedPhoto(uri, 90, 160, undefined, undefined, {
    fit: 'contain',
    brand: '#000000',
  });
  const top = await px(blur, 45, 10);
  assert.ok(top[0] > 120 && top[0] < 200 && top[1] < 30, '흐리고 어둡게 한 빨강 ' + top);
  const v = validateVideoDoc({
    ...doc(),
    scenes: doc().scenes.map((x, i) => (i ? x : { ...x, image: uri, fit: 'contain' })),
  });
  assert.equal(v.scenes[0].backdrop, 'blur');
});

test('렌더: 경계마다 다른 전환(밀어내기·바로·부드럽게)이 FFmpeg에서 돌고 길이가 맞다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-trans-'));
  try {
    const d = doc();
    d.scenes[0].transition = 'slide';
    d.scenes[1].transition = 'fade';
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const p = await probe(r.file);
    assert.ok(Math.abs(p.duration - 6) < 0.25, '길이 ' + p.duration);
    const mean = async (t: number) => {
      const out = path.join(dir, `f${t}.png`);
      await run(ffmpegBin(), ['-y', '-ss', String(t), '-i', r.file, '-frames:v', '1', out], {
        failMessage: 'frame',
      });
      const st = await sharp(out).stats();
      return st.channels.slice(0, 3).map(c => Math.round(c.mean));
    };
    // 1초: 빨강, 3초: 초록(밀어내기 끝), 3.98초 근처: 부드럽게라 어두워짐, 5초: 파랑
    const a = await mean(1),
      b = await mean(3),
      c = await mean(3.95),
      e = await mean(5);
    assert.ok(a[0] > 150 && a[1] < 80, '1초 ' + a);
    assert.ok(b[1] > 150 && b[0] < 80, '3초 ' + b);
    assert.ok(c[1] < b[1] - 40, '끝에서 어두워짐 ' + c);
    assert.ok(e[2] > 150, '5초 ' + e);
    // 밀어내기 중간(2.15초): 왼쪽은 빨강, 오른쪽은 초록
    const mid = path.join(dir, 'mid.png');
    await run(ffmpegBin(), ['-y', '-ss', '2.15', '-i', r.file, '-frames:v', '1', mid], {
      failMessage: 'frame',
    });
    const m = await sharp(mid).raw().toBuffer({ resolveWithObject: true }),
      at = (x: number) => {
        const i = (480 * m.info.width + x) * m.info.channels;
        return [m.data[i], m.data[i + 1]];
      };
    assert.ok(at(60)[0] > 150, '왼쪽 앞 장면 ' + at(60));
    assert.ok(at(480)[1] > 150, '오른쪽 다음 장면 ' + at(480));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
