// 내레이션 장면 렌더 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { renderSceneVideo, timeNarration, MOTION_FADE_SECONDS } from '../render/scene-video';
import { syntheticTts, silentWav } from '../render/tts';
import { probe, run, ffmpegBin } from '@/features/video/services/ffmpeg';
import type { VideoDoc } from '../utils/scene-doc';

const base = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '샘플카페 하루',
  accent: '#205b4a',
  captionStyle: 'yellow',
  transition: 'fade',
  scenes: [
    {
      id: 'a',
      headline: '평일 점심 5분 픽업',
      body: 'DM으로 미리 주문하세요',
      captions: [{ start: 0, end: 1.5, text: '평일 점심, 5분 픽업.' }],
      narration: '',
      motion: 'fade',
      seconds: 2,
    },
    {
      id: 'b',
      headline: '라떼 4,500원',
      body: '',
      captions: [{ start: 0.2, end: 1.8, text: '라떼는 4,500원이에요.' }],
      narration: '',
      motion: 'zoom',
      seconds: 2,
      keywords: ['4,500원'],
    },
  ],
});
async function work() {
  return mkdtemp(path.join(tmpdir(), 'cora-scene-'));
}
async function frameMean(file: string, at: number, dir: string) {
  const out = path.join(dir, `f${at}.png`);
  await run(ffmpegBin(), ['-y', '-ss', String(at), '-i', file, '-frames:v', '1', out], {
    failMessage: 'frame',
  });
  const s = await sharp(out).stats();
  return s.channels.slice(0, 3).reduce((a, c) => a + c.mean, 0) / 3;
}

async function frameRaw(file: string, at: number, dir: string) {
  const out = path.join(dir, `r${at}.png`);
  await run(ffmpegBin(), ['-y', '-ss', String(at), '-i', file, '-frames:v', '1', out], {
    failMessage: 'frame',
  });
  return sharp(out).raw().toBuffer();
}

test('내레이션 문장은 하나씩 음성이 되어 장면 길이와 자막 시각을 정한다 (D98, D93)', async () => {
  const dir = await work();
  try {
    const t = await timeNarration(
      '평일 점심은 짧죠. 그래서 5분 픽업을 만들었어요.',
      syntheticTts(),
      dir,
      's1'
    );
    assert.equal(t.captions.length, 2);
    assert.equal(t.captions[0].start, 0);
    assert(t.captions[1].start > t.captions[0].end, 'a short pause between sentences');
    assert(t.seconds >= t.captions[1].end, 'scene lasts at least until the last sentence ends');
    assert.equal(t.audio.length, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('미리 보기 렌더는 폭 540px, 장면 길이만큼이고 소리와 맞는 SRT가 있다 (D144)', async () => {
  const dir = await work();
  try {
    const r = await renderSceneVideo(base(), { dir, tts: syntheticTts(), preview: true });
    const p = await probe(r.file);
    assert.equal(p.width, 540);
    assert.equal(p.height, 960);
    assert(p.hasAudio);
    assert(Math.abs(p.duration - 4) < 0.25, 'duration ' + p.duration);
    const srt = await readFile(r.srt, 'utf8');
    assert.match(srt, /00:00:00,000 --> 00:00:01,500\n평일 점심, 5분 픽업\./);
    assert.match(
      srt,
      /00:00:02,200 --> 00:00:03,800\n라떼는 4,500원이에요\./,
      'second scene captions are offset by the first scene'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('페이드 장면은 어둡게 시작해 페이드 시간 안에 보이게 된다 (D65)', async () => {
  const dir = await work();
  try {
    const r = await renderSceneVideo(base(), { dir, tts: syntheticTts(), preview: true });
    const start = await frameMean(r.file, 0.02, dir),
      later = await frameMean(r.file, MOTION_FADE_SECONDS + 0.3, dir);
    assert(start < later * 0.5, `first frame ${start} should be much darker than ${later}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('내레이션 장면은 음성에서 길이를 얻고 매니페스트가 음악 출처를 기록한다 (D127)', async () => {
  const dir = await work();
  try {
    const music = path.join(dir, 'music.wav');
    await writeFile(music, silentWav(20));
    const d = base();
    d.scenes[1] = {
      ...d.scenes[1],
      captions: [],
      narration: '샌드위치는 6,500원입니다. 오늘도 맛있게 드세요.',
      seconds: 1,
    };
    d.bgm = {
      file: 'music.wav',
      title: 'Synthetic Loop',
      author: 'Cora Test',
      source: 'test fixture',
      license: 'test only',
      start: 2,
      volume: 0.3,
      fadeIn: 0.5,
      fadeOut: 1,
      duck: true,
    };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true, musicDir: dir });
    assert(r.scenes[1].seconds > 2, 'voice made the second scene longer than its stored 1 second');
    assert.equal(r.scenes[1].captions.length, 2);
    const manifest = JSON.parse(await readFile(r.manifest, 'utf8'));
    assert.deepEqual(manifest.bgm, {
      title: 'Synthetic Loop',
      author: 'Cora Test',
      source: 'test fixture',
      license: 'test only',
    });
    assert.equal(manifest.font, 'pretendard');
    assert.equal(manifest.voice, 'synthetic');
    const p = await probe(r.file);
    assert(Math.abs(p.duration - r.seconds) < 0.25);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('번들 글꼴로 그릴 수 없는 글자는 FFmpeg가 돌기 전에 렌더를 멈춘다', async () => {
  const dir = await work();
  try {
    const d = base();
    d.scenes[0].captions = [{ start: 0, end: 1, text: '이모지 \u{1F600}' }];
    await assert.rejects(
      () => renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true }),
      /글꼴에 없는 글자/
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('장면은 올린 영상 클립을 제목과 자막 아래 배경으로 쓸 수 있다 (F003)', async () => {
  const dir = await work();
  try {
    const clip = path.join(dir, 'clip.mp4');
    await run(
      ffmpegBin(),
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=640x360:rate=30:duration=3',
        '-pix_fmt',
        'yuv420p',
        clip,
      ],
      { failMessage: 'testsrc' }
    );
    const d = base();
    d.scenes[0] = {
      ...d.scenes[0],
      motion: 'none',
      video: { source: '11111111-2222-3333-4444-555555555555', start: 0.5, end: 2.5 },
    };
    const r = await renderSceneVideo(d, {
      dir,
      tts: syntheticTts(),
      preview: true,
      videoFile: async id => {
        assert.equal(id, '11111111-2222-3333-4444-555555555555');
        return clip;
      },
    });
    const p = await probe(r.file);
    assert.equal(p.width, 540);
    assert(Math.abs(p.duration - 4) < 0.25);
    // testsrc 무늬는 움직여도 화면 평균 밝기가 같다. 화면 픽셀이 바뀌는지로 본다.
    const a = await frameRaw(r.file, 0.3, dir),
      b = await frameRaw(r.file, 1.2, dir);
    assert.ok(!a.equals(b), 'the clip moves');
    await assert.rejects(
      () => renderSceneVideo(d, { dir: path.join(dir, 'x'), tts: syntheticTts(), preview: true }),
      /영상/
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('크로스페이드는 길이를 바꾸지 않고 장면을 섞고, 진행 막대는 아래를 따라 차오른다 (F055)', async () => {
  const dir = await work();
  try {
    const d: VideoDoc = {
      ...base(),
      transition: 'crossfade',
      progress: true,
      textColor: '#ff0000',
      brand: '샘플',
      scenes: [
        {
          id: 'a',
          headline: '',
          body: '',
          background: '#000000',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
        },
        {
          id: 'b',
          headline: '',
          body: '',
          background: '#ffffff',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
        },
      ],
    };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const p = await probe(r.file);
    assert(Math.abs(p.duration - 4) < 0.15, 'duration ' + p.duration);
    const before = await frameMean(r.file, 1.5, dir),
      mid = await frameMean(r.file, 2.15, dir),
      after = await frameMean(r.file, 3, dir);
    assert(
      mid > before + 40 && mid < after - 40,
      `mid-transition ${mid} should sit between ${before} and ${after}`
    );
    const px = async (at: number, x: number) => {
      const out = path.join(dir, `p${at}.png`);
      await run(ffmpegBin(), ['-y', '-ss', String(at), '-i', r.file, '-frames:v', '1', out], {
        failMessage: 'frame',
      });
      const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
      const i = ((info.height - 2) * info.width + x) * info.channels;
      return [data[i], data[i + 1], data[i + 2]];
    };
    const [r1, g1] = await px(3.5, 20);
    assert(r1 > 200 && g1 < 80, 'left of the bar is red near the end');
    const [r2, g2, b2] = await px(0.5, 500);
    assert(!(r2 > 200 && g2 < 80 && b2 < 80), 'right side is not filled at the start');
    for (const motion of ['zoom', 'slide'] as const) {
      const sub = path.join(dir, motion),
        m = { ...d, progress: false, scenes: d.scenes.map(x => ({ ...x, motion })) };
      await renderSceneVideo(m, { dir: sub, tts: syntheticTts(), preview: true });
      const v = await probe(path.join(sub, 'video-only.mp4'));
      assert(
        Math.abs(v.duration - 4) < 0.1,
        `${motion}: picture lasts ${v.duration}s, not the full 4s`
      );
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('장면 막대 차트는 번들 글꼴로 라벨과 값이 그려지고 글자 유무를 확인한다 (F055)', async () => {
  const { sceneFramePng } = await import('../render/scene-frame');
  const { validateVideoDoc } = await import('../utils/scene-doc');
  const d = base(),
    chart = {
      unit: '잔',
      items: [
        { label: '라떼', value: 120 },
        { label: '아메리카노', value: 80 },
        { label: '바닐라', value: 35 },
      ],
    };
  const plain = await sceneFramePng(d.scenes[1], d, 0.5),
    withChart = await sceneFramePng({ ...d.scenes[1], chart }, d, 0.5);
  assert.notDeepEqual(plain, withChart);
  const v = validateVideoDoc({ ...d, scenes: [d.scenes[0], { ...d.scenes[1], chart }] });
  assert.deepEqual(v.scenes[1].chart, chart);
  assert.throws(
    () =>
      validateVideoDoc({
        ...d,
        scenes: [
          d.scenes[0],
          { ...d.scenes[1], chart: { unit: '', items: [{ label: '하나', value: 1 }] } },
        ],
      }),
    /2~6/
  );
  const dir = await work();
  try {
    await assert.rejects(
      () =>
        renderSceneVideo(
          {
            ...d,
            scenes: [
              d.scenes[0],
              {
                ...d.scenes[1],
                chart: {
                  unit: '',
                  items: [
                    { label: '\u{1F600}', value: 1 },
                    { label: '둘', value: 2 },
                  ],
                },
              },
            ],
          },
          { dir, tts: syntheticTts(), preview: true }
        ),
      /글꼴에 없는 글자/
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
