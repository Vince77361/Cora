// 색 보정·나누기·실행 취소·내보내기 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';
import { gradeFilter, gradeSharp, validateGrade, NO_GRADE } from '../render/grade';
import { framedPhoto } from '../render/scene-frame';
import { splitScene, emptyHistory, recordEdit, undoEdit, redoEdit } from '../utils/editing';
import { validateSfx } from '../utils/sfx';
import { validateExport, DEFAULT_EXPORT } from '../utils/export-settings';
import { gifFromMp4 } from '../render/export-gif';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { probe, run, ffmpegBin, ffprobeBin } from '@/features/video/services/ffmpeg';

const base = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '샘플카페 하루',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes: [
    {
      id: 'a',
      headline: '평일 점심',
      body: '',
      captions: [
        { start: 0, end: 1.5, text: '평일 점심은 짧죠.' },
        { start: 2, end: 3.5, text: '그래서 5분 픽업.' },
      ],
      narration: '평일 점심은 짧죠. 그래서 5분 픽업.',
      motion: 'none',
      seconds: 4,
    },
    {
      id: 'b',
      headline: '라떼',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 2,
    },
  ],
});
const work = () => mkdtemp(path.join(tmpdir(), 'cora-pro-'));
const pixel = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return [data[i], data[i + 1], data[i + 2]];
};
const halves = async () =>
  'data:image/png;base64,' +
  (
    await sharp({ create: { width: 2000, height: 1000, channels: 3, background: '#ff0000' } })
      .composite([
        {
          input: await sharp({
            create: { width: 1000, height: 1000, channels: 3, background: '#0000ff' },
          })
            .png()
            .toBuffer(),
          left: 1000,
          top: 0,
        },
      ])
      .png()
      .toBuffer()
  ).toString('base64');

test('색 보정: 프리셋과 슬라이더가 검증되고, 따뜻함·흑백은 사진을 기대한 대로 바꾼다', async () => {
  assert.equal(gradeFilter(NO_GRADE), '');
  assert.match(
    gradeFilter({ preset: 'warm', brightness: 0.1, contrast: 1.2, saturation: 1 }),
    /^eq=contrast=1\.2:brightness=0\.1:saturation=1\.05,colorchannelmixer=rr=1\.08/
  );
  assert.throws(
    () => validateGrade({ preset: 'sepia', brightness: 0, contrast: 1, saturation: 1 }, '1번 장면'),
    /색 필터/
  );
  assert.throws(
    () =>
      validateGrade({ preset: 'none', brightness: 0.9, contrast: 1, saturation: 1 }, '1번 장면'),
    /밝기/
  );
  const grey = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#808080' } })
    .png()
    .toBuffer();
  const [r, , b] = await pixel(
    await gradeSharp(sharp(grey), { preset: 'warm', brightness: 0, contrast: 1, saturation: 1 })
      .png()
      .toBuffer(),
    1,
    1
  );
  assert(r > b + 20, `warm: r ${r} b ${b}`);
  const colour = await sharp({
    create: { width: 4, height: 4, channels: 3, background: '#d03020' },
  })
    .png()
    .toBuffer();
  const [mr, mg, mb] = await pixel(
    await gradeSharp(sharp(colour), { preset: 'mono', brightness: 0, contrast: 1, saturation: 1 })
      .png()
      .toBuffer(),
    1,
    1
  );
  assert(Math.max(mr, mg, mb) - Math.min(mr, mg, mb) < 6, 'mono has no colour');
  const [dr] = await pixel(
    await gradeSharp(sharp(grey), { preset: 'none', brightness: -0.2, contrast: 1, saturation: 1 })
      .png()
      .toBuffer(),
    1,
    1
  );
  assert(dr < 90, 'darker');
});

test('사진 위치와 확대가 사진의 어느 부분이 화면을 채울지 정한다', async () => {
  const img = await halves(),
    png = async (x: number, zoom = 1) =>
      Buffer.from(
        (await framedPhoto(img, 1080, 1920, { x, y: 0.5, zoom }, undefined)).split(',')[1],
        'base64'
      );
  assert.deepEqual(
    (await pixel(await png(0), 540, 960)).slice(0, 3).map(v => v > 128),
    [true, false, false],
    'left edge in view: red'
  );
  assert.deepEqual(
    (await pixel(await png(1), 540, 960)).map(v => v > 128),
    [false, false, true],
    'right edge in view: blue'
  );
  const zoomed = await png(0.4, 3);
  assert.deepEqual(
    [await pixel(zoomed, 10, 960), await pixel(zoomed, 1070, 960)].map(p => p[0] > 128),
    [true, true],
    'zoomed in: only red is left'
  );
  const v = validateVideoDoc({
    ...base(),
    scenes: [{ ...base().scenes[0], frame: { x: 0.2, y: 0.8, zoom: 1.5 } }, base().scenes[1]],
  });
  assert.deepEqual(v.scenes[0].frame, { x: 0.2, y: 0.8, zoom: 1.5 });
  assert.equal(
    validateVideoDoc({
      ...base(),
      scenes: [{ ...base().scenes[0], frame: { x: 0.5, y: 0.5, zoom: 1 } }, base().scenes[1]],
    }).scenes[0].frame,
    undefined,
    'the default is not stored'
  );
  assert.throws(
    () =>
      validateVideoDoc({
        ...base(),
        scenes: [{ ...base().scenes[0], frame: { x: 0.5, y: 0.5, zoom: 5 } }, base().scenes[1]],
      }),
    /확대/
  );
});

test('장면을 한 시각에서 나누면 자막·내레이션·클립 구간·효과음이 각자의 쪽을 따른다', () => {
  const d = base();
  d.scenes[0].video = {
    source: '11111111-2222-3333-4444-555555555555',
    start: 1,
    end: 9,
    speed: 2,
  };
  d.scenes[0].sfx = [
    { sound: 'builtin:ding', at: 0.5, volume: 1 },
    { sound: 'builtin:pop', at: 3, volume: 0.5 },
  ];
  const out = splitScene(d, 0, 2, 'a2'),
    [a, b] = out.scenes;
  assert.equal(out.scenes.length, 3);
  assert.deepEqual([a.seconds, b.seconds, b.id], [2, 2, 'a2']);
  assert.deepEqual(
    a.captions.map(c => c.text),
    ['평일 점심은 짧죠.']
  );
  assert.deepEqual(b.captions, [{ start: 0, end: 1.5, text: '그래서 5분 픽업.' }]);
  assert.deepEqual([a.narration, b.narration], ['평일 점심은 짧죠.', '그래서 5분 픽업.']);
  assert.deepEqual(
    [a.video, b.video],
    [
      { source: '11111111-2222-3333-4444-555555555555', start: 1, end: 5, speed: 2 },
      { source: '11111111-2222-3333-4444-555555555555', start: 5, end: 9, speed: 2 },
    ],
    '2x speed uses 4 s of clip for 2 s'
  );
  assert.deepEqual(
    [a.sfx, b.sfx],
    [
      [{ sound: 'builtin:ding', at: 0.5, volume: 1 }],
      [{ sound: 'builtin:pop', at: 1, volume: 0.5 }],
    ]
  );
  assert.equal(d.scenes.length, 2, 'input unchanged');
  validateVideoDoc(out);
  assert.throws(() => splitScene(d, 0, 0.5, 'x'), /나눌 위치/);
  assert.throws(() => splitScene(d, 0, 3.5, 'x'), /나눌 위치/);
});

test('실행 취소와 다시 실행은 편집을 앞뒤로 오가고, 새 편집은 다시 실행 기록을 지운다', () => {
  const v1 = base(),
    v2 = { ...v1, brand: '둘' },
    v3 = { ...v1, brand: '셋' };
  let h = recordEdit(recordEdit(emptyHistory(), v1), v2);
  const u = undoEdit(h, v3)!;
  assert.equal(u.doc.brand, '둘');
  h = u.history;
  const u2 = undoEdit(h, u.doc)!;
  assert.equal(u2.doc.brand, '샘플카페 하루');
  assert.equal(undoEdit(u2.history, u2.doc), null);
  const r = redoEdit(u2.history, u2.doc)!;
  assert.equal(r.doc.brand, '둘');
  assert.equal(recordEdit(r.history, r.doc).future.length, 0);
  let many = emptyHistory();
  for (let i = 0; i < 80; i++) many = recordEdit(many, v1);
  assert.equal(many.past.length, 50);
});

test('클립 속도·효과음·내보내기 선택이 검증된다', () => {
  assert.throws(
    () =>
      validateVideoDoc({
        ...base(),
        scenes: [
          {
            ...base().scenes[0],
            video: { source: '11111111-2222-3333-4444-555555555555', start: 0, end: 3, speed: 3 },
          },
          base().scenes[1],
        ],
      }),
    /속도/
  );
  assert.deepEqual(validateSfx([{ sound: 'builtin:whoosh', at: 1, volume: 0.8 }], '1번 장면', 4), [
    { sound: 'builtin:whoosh', at: 1, volume: 0.8 },
  ]);
  assert.throws(
    () => validateSfx([{ sound: '../../etc/passwd', at: 0, volume: 1 }], '1번 장면', 4),
    /목록/
  );
  assert.throws(
    () => validateSfx([{ sound: 'builtin:ding', at: 5, volume: 1 }], '1번 장면', 4),
    /장면 안/
  );
  assert.throws(
    () => validateSfx(Array(4).fill({ sound: 'builtin:ding', at: 0, volume: 1 }), '1번 장면', 4),
    /3개/
  );
  assert.deepEqual(validateExport(undefined), DEFAULT_EXPORT);
  assert.throws(
    () => validateExport({ format: 'mov', scale: 1, fps: 30, quality: 'high' }),
    /형식/
  );
});

test('렌더: 효과음이 들리고, 내보내기 크기·프레임·화질이 적용되고, GIF를 만들 수 있고, 보정한 2배속 클립이 재생된다', async () => {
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
        'testsrc=size=640x360:rate=30:duration=8',
        '-pix_fmt',
        'yuv420p',
        clip,
      ],
      { failMessage: 'testsrc' }
    );
    const d = base();
    d.scenes[0] = {
      ...d.scenes[0],
      narration: '',
      sfx: [
        { sound: 'builtin:ding', at: 0.2, volume: 1 },
        { sound: 'builtin:whoosh', at: 2, volume: 1 },
      ],
    };
    d.scenes[1] = {
      ...d.scenes[1],
      video: { source: '11111111-2222-3333-4444-555555555555', start: 0, end: 8, speed: 2 },
      color: { preset: 'mono', brightness: 0, contrast: 1, saturation: 1 },
      frame: { x: 0, y: 0.5, zoom: 1.5 },
    };
    const r = await renderSceneVideo(d, {
      dir,
      tts: syntheticTts(),
      export: { scale: 0.5, fps: 24, quality: 'small' },
      videoFile: async () => clip,
    });
    const p = await probe(r.file);
    assert.deepEqual([p.width, p.height], [540, 960]);
    assert(Math.abs(p.duration - 6) < 0.2, 'length ' + p.duration);
    const { stdout } = await run(
      ffprobeBin(),
      [
        '-v',
        'error',
        '-select_streams',
        'v',
        '-show_entries',
        'stream=r_frame_rate',
        '-of',
        'csv=p=0',
        r.file,
      ],
      { failMessage: 'fps' }
    );
    assert.equal(String(stdout).trim(), '24/1');
    const vol = await run(
      ffmpegBin(),
      ['-hide_banner', '-i', r.file, '-t', '1', '-af', 'volumedetect', '-f', 'null', '-'],
      { failMessage: 'vol' }
    );
    const max = Number(/max_volume: (-?[\d.]+) dB/.exec(String(vol.stderr))?.[1]);
    assert(max > -30, `the ding is audible (${max} dB)`);
    const manifest = JSON.parse(await readFile(r.manifest, 'utf8'));
    assert.equal(manifest.fps, 24);
    assert.equal(manifest.sfx.length, 2);
    const still = path.join(dir, 'f.png');
    await run(ffmpegBin(), ['-y', '-ss', '5', '-i', r.file, '-frames:v', '1', still], {
      failMessage: 'frame',
    });
    const { data, info } = await sharp(still).raw().toBuffer({ resolveWithObject: true });
    let spread = 0;
    for (let i = 0; i < data.length; i += info.channels * 97)
      spread = Math.max(
        spread,
        Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])
      );
    assert(spread < 40, `mono clip has (almost) no colour, spread ${spread}`);
    const gif = path.join(dir, 'v.gif');
    await gifFromMp4(r.file, gif, r.seconds);
    assert.equal((await readFile(gif)).subarray(0, 6).toString(), 'GIF89a');
    assert((await stat(gif)).size > 1000);
    await assert.rejects(() => gifFromMp4(r.file, gif, 45), /30초/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('타자기 자막은 글자를 시간에 따라 드러내고 각 글자를 제자리에 둔다', async () => {
  const { textSvg, inkCount } = await import('../render/text-outline');
  const o = {
    font: 'pretendard' as const,
    weight: 700 as const,
    size: 40,
    maxWidth: 800,
    x: 0,
    y: 0,
    align: 'left' as const,
    color: '#ffffff',
  };
  const full = textSvg('평일 점심', o),
    part = textSvg('평일 점심', { ...o, visible: 2 });
  assert.equal(inkCount('평일 점심'), 4);
  assert.equal((part.match(/<path/g) ?? []).length, 2);
  assert(
    full.startsWith(part.slice(0, -1).split('<path').slice(0, 3).join('<path')),
    'the shown characters are drawn the same way'
  );
  assert.equal(
    validateVideoDoc({ ...base(), captionAnim: 'typewriter' }).captionAnim,
    'typewriter'
  );
  assert.equal(validateVideoDoc({ ...base(), captionAnim: 'none' }).captionAnim, undefined);
  assert.throws(() => validateVideoDoc({ ...base(), captionAnim: 'bounce' }), /자막 등장/);
  const dir = await work();
  try {
    const d: VideoDoc = {
      ...base(),
      captionAnim: 'typewriter',
      scenes: [
        {
          ...base().scenes[0],
          narration: '',
          captions: [{ start: 0, end: 3, text: '평일 점심은 짧죠 그래서 오분 픽업' }],
        },
        base().scenes[1],
      ],
    };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const ink = async (at: number) => {
      const f = path.join(dir, `t${at}.png`);
      await run(
        ffmpegBin(),
        [
          '-y',
          '-ss',
          String(at),
          '-i',
          r.file,
          '-frames:v',
          '1',
          '-vf',
          'crop=iw:ih*0.15:0:ih*0.66',
          f,
        ],
        { failMessage: 'frame' }
      );
      const { data, info } = await sharp(f).raw().toBuffer({ resolveWithObject: true });
      let n = 0;
      for (let i = 0; i < data.length; i += info.channels)
        if (data[i] > 220 && data[i + 1] > 220 && data[i + 2] > 220) n++;
      return n;
    };
    const early = await ink(0.15),
      mid = await ink(0.8),
      late = await ink(2.5);
    assert(early < mid && mid < late, `white caption pixels grow: ${early} < ${mid} < ${late}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
