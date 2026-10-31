// 카드 영상 기능(자막 트랙·입히기 끄기·직접 지정 자막·카드 장면) 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { renderSceneVideo } from '../render/scene-video';
import { sceneFramePng, captionPng } from '../render/scene-frame';
import { syntheticTts } from '../render/tts';
import { run, ffmpegBin, ffprobeBin } from '@/features/video/services/ffmpeg';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';

const base = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '샘플카페 하루',
  accent: '#205b4a',
  captionStyle: 'yellow',
  transition: 'cut',
  scenes: [
    {
      id: 'a',
      headline: '평일 점심 5분 픽업',
      body: 'DM으로 미리 주문하세요',
      captions: [{ start: 0, end: 1.8, text: '평일 점심, 5분 픽업.' }],
      narration: '',
      motion: 'none',
      seconds: 2,
    },
    {
      id: 'b',
      headline: '라떼 4,500원',
      body: '',
      captions: [{ start: 0.2, end: 1.8, text: '라떼는 4,500원이에요.' }],
      narration: '',
      motion: 'none',
      seconds: 2,
    },
  ],
});
const work = () => mkdtemp(path.join(tmpdir(), 'cora-card-'));

/** 단색 PNG data URI. */
async function solidPng(hex: string, w: number, h: number) {
  const buf = await sharp({ create: { width: w, height: h, channels: 3, background: hex } })
    .png()
    .toBuffer();
  return 'data:image/png;base64,' + buf.toString('base64');
}
/** 프레임 하나를 뽑아 세로 66~82% 구간의 흰 픽셀(R,G,B 모두 230 이상) 수를 센다. */
async function whitePixelsInCaptionBand(file: string, at: number) {
  const dir = await work();
  try {
    const out = path.join(dir, 'f.png');
    await run(ffmpegBin(), ['-y', '-ss', String(at), '-i', file, '-frames:v', '1', out], {
      failMessage: 'frame',
    });
    const { data, info } = await sharp(out)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    let n = 0;
    for (let y = Math.floor(info.height * 0.66); y < Math.floor(info.height * 0.82); y++)
      for (let x = 0; x < info.width; x++) {
        const i = (y * info.width + x) * 3;
        if (data[i] >= 230 && data[i + 1] >= 230 && data[i + 2] >= 230) n++;
      }
    return n;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
/** 세로 비율 구간(from~to)에서 빨간 글자색에 가까운 픽셀 수. */
async function redPixels(png: Buffer, from: number, to: number) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let n = 0;
  for (let y = Math.floor(info.height * from); y < Math.floor(info.height * to); y++)
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60 && data[i + 3] > 200) n++;
    }
  return n;
}
const probeStreams = async (file: string, select: string, entries: string) =>
  String(
    (
      await run(
        ffprobeBin(),
        [
          '-v',
          'error',
          '-select_streams',
          select,
          '-show_entries',
          entries,
          '-of',
          'csv=p=0',
          file,
        ],
        { failMessage: 'probe' }
      )
    ).stdout
  );

test('입히기를 끄면 화면에 자막이 없고 MP4 안에 kor 자막 트랙이 있다', async () => {
  const dir = await work();
  try {
    const d = { ...base(), burnCaptions: false as const, subtitleTrack: { lang: 'kor' as const } };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    assert.match(
      await probeStreams(r.file, 's', 'stream=codec_name:stream_tags=language'),
      /mov_text,kor/
    );
    assert.equal(await whitePixelsInCaptionBand(r.file, 0.9), 0);
    // 비교용: 입히기를 켠 같은 문서는 같은 자리에 흰 글자가 있다
    const on = await renderSceneVideo(
      { ...base(), subtitleTrack: { lang: 'kor' } },
      { dir: path.join(dir, 'on'), tts: syntheticTts(), preview: true }
    );
    assert((await whitePixelsInCaptionBand(on.file, 0.9)) > 50, 'burned caption has white pixels');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('자막 트랙을 영어로 지정하면 eng 언어 태그가 붙는다', async () => {
  const dir = await work();
  try {
    const r = await renderSceneVideo(
      { ...base(), subtitleTrack: { lang: 'eng' } },
      { dir, tts: syntheticTts(), preview: true }
    );
    assert.match(
      await probeStreams(r.file, 's', 'stream=codec_name:stream_tags=language'),
      /mov_text,eng/
    );
    const none = await renderSceneVideo(base(), {
      dir: path.join(dir, 'n'),
      tts: syntheticTts(),
      preview: true,
    });
    assert.equal(
      (await probeStreams(none.file, 's', 'stream=codec_name')).trim(),
      '',
      '기본은 자막 트랙이 없다'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('직접 지정 자막 스타일은 크기·색·위치를 따른다', async () => {
  const doc: VideoDoc = {
    ...base(),
    captionStyle: 'custom',
    customCaption: { size: 80, color: '#ff0000', highlight: '#00ff00', position: 'middle' },
  };
  const png = await captionPng('빨간 자막', 'custom', doc, []);
  assert((await redPixels(png, 0.46, 0.54)) > 200, '가운데 줄에 빨간 글자');
  assert.equal(await redPixels(png, 0.7, 0.78), 0, '74% 줄에는 없다');
  const bottom = await captionPng(
    '빨간 자막',
    'custom',
    { ...doc, customCaption: { ...doc.customCaption!, position: 'bottom' } },
    []
  );
  assert((await redPixels(bottom, 0.7, 0.78)) > 200, '아래 위치는 74% 줄');
  assert.equal(await redPixels(bottom, 0.46, 0.54), 0);
});

test('직접 지정 자막은 크기에 비례해 커지고 강조 단어는 강조색이다', async () => {
  const doc: VideoDoc = {
    ...base(),
    captionStyle: 'custom',
    customCaption: { size: 40, color: '#ff0000', highlight: '#00ff00', position: 'bottom' },
  };
  const small = await redPixels(await captionPng('빨간 자막', 'custom', doc, []), 0, 1);
  const big = await redPixels(
    await captionPng(
      '빨간 자막',
      'custom',
      { ...doc, customCaption: { ...doc.customCaption!, size: 100 } },
      []
    ),
    0,
    1
  );
  assert(big > small * 3, `크기 100(${big})이 40(${small})보다 훨씬 많다`);
  const hi = await sharp(await captionPng('빨간 자막', 'custom', doc, ['자막']))
    .ensureAlpha()
    .raw()
    .toBuffer();
  let green = 0;
  for (let i = 0; i < hi.length; i += 4)
    if (hi[i] < 60 && hi[i + 1] > 200 && hi[i + 2] < 60 && hi[i + 3] > 200) green++;
  assert(green > 100, '강조 단어에 초록 픽셀');
  // 미리 보기 배율 0.5에서는 같은 글자가 절반 크기로 줄어든다
  const half = await sharp(await captionPng('빨간 자막', 'custom', doc, [], 0.5)).metadata();
  assert.equal(half.width, 540);
});

test('직접 지정 자막은 크기 범위와 색 형식을 검증한다', () => {
  const ok = (c: unknown) =>
    validateVideoDoc({ ...base(), captionStyle: 'custom', customCaption: c });
  assert.throws(
    () => ok({ size: 23, color: '#ffffff', highlight: '#ffd84d', position: 'bottom' }),
    /24~120/
  );
  assert.throws(
    () => ok({ size: 121, color: '#ffffff', highlight: '#ffd84d', position: 'bottom' }),
    /24~120/
  );
  assert.throws(() => ok({ size: 56, color: 'red', highlight: '#ffd84d', position: 'bottom' }));
  assert.throws(
    () => ok({ size: 56, color: '#ffffff', highlight: '#ffd84d', position: 'top' }),
    /bottom 또는 middle/
  );
  assert.throws(
    () => validateVideoDoc({ ...base(), captionStyle: 'custom' }),
    /자막/,
    'custom인데 설정이 없으면 거절'
  );
  assert.equal(
    ok({ size: 56, color: '#ffffff', highlight: '#ffd84d', position: 'middle' }).customCaption
      ?.position,
    'middle'
  );
});

test('카드 장면은 카드 그림을 덧그림 없이 그대로 쓴다', async () => {
  const card = await solidPng('#123456', 1080, 1920);
  const png = await sceneFramePng(
    { ...base().scenes[0], headline: '', body: '', image: card, card: true },
    base()
  );
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, 1080);
  assert.equal(info.height, 1920);
  let off = 0;
  for (let i = 0; i < data.length; i += 3)
    if (
      Math.abs(data[i] - 0x12) > 2 ||
      Math.abs(data[i + 1] - 0x34) > 2 ||
      Math.abs(data[i + 2] - 0x56) > 2
    )
      off++;
  assert.equal(off, 0, '브랜드 줄·그림자 없이 화면 전체가 #123456');
  // 제목이 남아 있어도 카드 장면에는 글자를 그리지 않는다
  const withText = await sceneFramePng({ ...base().scenes[0], image: card, card: true }, base());
  assert.equal((await sharp(withText).stats()).channels[0].max, 0x12);
});

test('카드 장면 문서는 브랜드가 비어도 통과하고 카드에 사진이 없으면 거절한다', () => {
  const cardScene = (id: string) => ({
    id,
    headline: '',
    body: '',
    captions: [],
    narration: '',
    motion: 'none' as const,
    seconds: 2,
    card: true as const,
    image: 'data:image/png;base64,iVBORw0KGgo=',
  });
  const allCards = validateVideoDoc({
    ...base(),
    brand: '',
    scenes: [cardScene('a'), cardScene('b')],
  });
  assert.equal(allCards.scenes[0].card, true);
  // 빈 브랜드는 원래부터 허용이라 카드 외 장면과 섞여도 검증 동작은 그대로다
  assert.equal(validateVideoDoc({ ...base(), brand: '' }).brand, '');
  assert.throws(
    () =>
      validateVideoDoc({
        ...base(),
        scenes: [{ ...cardScene('a'), image: undefined }, cardScene('b')],
      }),
    /카드/
  );
});

test('카드 장면만 있는 문서도 끝까지 렌더되고 카드 색이 그대로 나온다', async () => {
  const dir = await work();
  try {
    const img = await solidPng('#123456', 1080, 1920);
    const mk = (id: string) => ({
      id,
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none' as const,
      seconds: 2,
      card: true as const,
      image: img,
    });
    const d: VideoDoc = { ...base(), brand: '', scenes: [mk('a'), mk('b')] };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    const out = path.join(dir, 'f.png');
    await run(ffmpegBin(), ['-y', '-ss', '1', '-i', r.file, '-frames:v', '1', out], {
      failMessage: 'frame',
    });
    const s = await sharp(out).removeAlpha().stats();
    assert(
      Math.abs(s.channels[0].mean - 0x12) < 6 && Math.abs(s.channels[2].mean - 0x56) < 6,
      '카드 색 유지'
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('자막 줄이 하나도 없으면 자막 트랙 요청이 있어도 트랙을 넣지 않고 결과에 알린다', async () => {
  const dir = await work();
  try {
    const img = await solidPng('#123456', 1080, 1920);
    const mk = (id: string) => ({
      id,
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none' as const,
      seconds: 2,
      card: true as const,
      image: img,
    });
    const d: VideoDoc = {
      ...base(),
      brand: '',
      subtitleTrack: { lang: 'kor' },
      scenes: [mk('a'), mk('b')],
    };
    const r = await renderSceneVideo(d, { dir, tts: syntheticTts(), preview: true });
    assert.equal(r.subtitleTrack, false);
    assert.equal((await probeStreams(r.file, 's', 'stream=codec_name')).trim(), '');
    const withCues = await renderSceneVideo(
      { ...base(), subtitleTrack: { lang: 'kor' } },
      { dir: path.join(dir, 'c'), tts: syntheticTts(), preview: true }
    );
    assert.equal(withCues.subtitleTrack, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('카드 장면의 자막에 글꼴에 없는 글자가 있으면 렌더 전에 거절한다', async () => {
  const dir = await work();
  try {
    const img = await solidPng('#123456', 1080, 1920);
    const mk = (id: string, text: string) => ({
      id,
      headline: '',
      body: '',
      captions: [{ start: 0, end: 1, text }],
      narration: '',
      motion: 'none' as const,
      seconds: 2,
      card: true as const,
      image: img,
    });
    await assert.rejects(
      renderSceneVideo(
        { ...base(), brand: '', scenes: [mk('a', '\u{1F600}'), mk('b', '안녕')] },
        { dir, tts: syntheticTts(), preview: true }
      ),
      /글꼴에 없는 글자/
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
