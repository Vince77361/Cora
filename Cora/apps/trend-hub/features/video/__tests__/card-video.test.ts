// 카드→MP4 어댑터(renderCardVideo) 시험: 교수님 renderVideo와 같은 입력·파일·결과 모양을 장면 렌더러로 만든다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { run, ffmpegBin, probe } from '@/features/video/services/ffmpeg';
import { videoPath } from '@/features/video/services/card-reel';
import { renderCardVideo } from '../services/card-video';

let tmp = '',
  png1 = '',
  png2 = '',
  square = '';
const solid = async (hex: string, w: number, h: number) =>
  'data:image/png;base64,' +
  (
    await sharp({ create: { width: w, height: h, channels: 3, background: hex } })
      .png()
      .toBuffer()
  ).toString('base64');
before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'cora-card-video-'));
  process.env.CORA_DATA_DIR = path.join(tmp, 'data');
  png1 = await solid('#123456', 540, 960);
  png2 = await solid('#654321', 540, 960);
  square = await solid('#ff0000', 540, 540);
});
after(() => rm(tmp, { recursive: true, force: true }));
const mp4 = (u: string, id: string) => path.join(videoPath(u, id), 'video.mp4');
/** t초 프레임의 (x,y) 비율 위치 픽셀 RGB. */
async function pixel(file: string, t: number, x: number, y: number) {
  const out = path.join(tmp, `px-${Math.random().toString(36).slice(2)}.png`);
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', out],
    { failMessage: 'frame' }
  );
  const { data, info } = await sharp(out).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const i = (Math.floor(info.height * y) * info.width + Math.floor(info.width * x)) * 3;
  return [data[i], data[i + 1], data[i + 2]];
}
const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) <= 12);

test('기본 설정 카드 영상은 예전과 같은 규격이다', async () => {
  const r = await renderCardVideo(
    'u1',
    'v1',
    [png1, png2],
    3,
    [
      { seconds: 2, subtitle: '첫 장' },
      { seconds: 3, subtitle: '둘째 장' },
    ],
    { ratio: '9:16', lang: 'kor', track: true, burn: false }
  );
  assert.deepEqual(
    [r.width, r.height, r.seconds, r.subtitleTrack, r.burned, r.lang],
    [1080, 1920, 5, true, false, 'kor']
  );
  const p = await probe(mp4('u1', 'v1'));
  assert(Math.abs(p.duration - 5) < 0.2, String(p.duration));
  assert.deepEqual(p.subtitleLanguages, ['kor']);
  assert.match(await readFile(path.join(videoPath('u1', 'v1'), 'subtitles.srt'), 'utf8'), /첫 장/);
});

test('자막 없는 카드 영상은 경고만 내고 만들어진다', async () => {
  const r = await renderCardVideo(
    'u1',
    'v2',
    [png1, png2],
    3,
    [
      { seconds: 2, subtitle: '' },
      { seconds: 2, subtitle: '' },
    ],
    { burn: true }
  );
  assert.equal(r.burned, false);
  assert.match(r.warnings.join(' '), /자막 입히기는 건너뛰었습니다/);
  assert.deepEqual([r.subtitles, r.subtitleTrack], [false, false]);
  assert.deepEqual((await probe(mp4('u1', 'v2'))).subtitleLanguages, []);
});

test('결과는 교수님 renderVideo와 같은 키·설정을 갖고 폴더에는 영상과 SRT만 남는다', async () => {
  const r = await renderCardVideo(
    'u1',
    'v3',
    [png1, png2],
    3,
    [
      { seconds: 2, subtitle: '가'.repeat(40) },
      { seconds: 2, subtitle: '' },
    ],
    { ratio: '4:5', lang: 'eng' }
  );
  assert.deepEqual(
    Object.keys(r).sort(),
    [
      'audio',
      'burned',
      'frames',
      'height',
      'lang',
      'manifest',
      'narration',
      'ratio',
      'scenes',
      'seconds',
      'settings',
      'status',
      'subtitleTrack',
      'subtitles',
      'warnings',
      'width',
    ].sort()
  );
  assert.deepEqual(
    [r.status, r.frames, r.ratio, r.audio, r.subtitles],
    ['ready', 2, '4:5', false, true]
  );
  assert.deepEqual(r.settings, {
    ratio: '4:5',
    lang: 'eng',
    track: true,
    burn: false,
    style: { size: 56, color: '#ffffff', highlight: '#ffd84d', position: 'bottom' },
    bgm: null,
  });
  assert.deepEqual(
    r.narration.warnings.map(w => w.scene),
    [1],
    '40음절은 2초 장면에 길다'
  );
  assert.deepEqual(r.manifest, []);
  assert.deepEqual((await readdir(videoPath('u1', 'v3'))).sort(), ['subtitles.srt', 'video.mp4']);
  // SRT는 교수님 형식 그대로(초 단위 장면 경계)
  assert.equal(
    await readFile(path.join(videoPath('u1', 'v3'), 'subtitles.srt'), 'utf8'),
    `1\n00:00:00,000 --> 00:00:02,000\n${'가'.repeat(40)}\n\n`
  );
});

test('배경음악이 없으면 소리 트랙이 없고, 있으면 영상 길이로 잘린 소리가 들어간다', async () => {
  await renderCardVideo('u1', 'v4', [png1, png2], 2, undefined, { ratio: '1:1' });
  const silent = await probe(mp4('u1', 'v4'));
  assert.equal(silent.hasAudio, false);
  assert.deepEqual([silent.width, silent.height], [1080, 1080]);
  const long = path.join(tmp, 'long.wav');
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=12', long],
    { failMessage: 'wav' }
  );
  const r = await renderCardVideo('u1', 'v5', [png1, png2], 2, undefined, {
    ratio: '9:16',
    bgm: { id: 'x', file: long, volume: 1, fadeOut: 0 },
  });
  const p = await probe(mp4('u1', 'v5'));
  assert.equal(p.hasAudio, true);
  assert(Math.abs(p.duration - 4) < 0.2, String(p.duration));
  assert.equal(r.audio, true);
  assert.deepEqual(r.settings.bgm, { id: 'x', volume: 1, fadeOut: 0 });
});

test('비율이 다른 카드는 예전처럼 늘리지 않고 브랜드색 여백으로 맞춘다', async () => {
  await renderCardVideo('u1', 'v6', [square, square], 2, undefined, { ratio: '9:16' });
  const file = mp4('u1', 'v6');
  assert(near(await pixel(file, 0.5, 0.5, 0.5), [255, 0, 0]), '가운데는 카드 빨강');
  assert(near(await pixel(file, 0.5, 0.5, 0.05), [0x18, 0x3e, 0x33]), '위 여백은 브랜드색 #183e33');
});

test('3:4 카드 비율도 1080×1440으로 만든다', async () => {
  const r = await renderCardVideo('u1', 'v7', [png1, png2], 2, undefined, { ratio: '3:4' });
  const p = await probe(mp4('u1', 'v7'));
  assert.deepEqual([r.width, r.height, p.width, p.height], [1080, 1440, 1080, 1440]);
});

test('PNG가 아니거나 서명이 틀린 장면은 예전 문구로 거절한다', async () => {
  await assert.rejects(
    renderCardVideo('u1', 'v8', ['data:image/jpeg;base64,AAAA', png1], 2),
    /PNG 장면 형식을 확인해 주세요/
  );
  await assert.rejects(
    renderCardVideo(
      'u1',
      'v8',
      ['data:image/png;base64,' + Buffer.from('not a png file').toString('base64'), png1],
      2
    ),
    /올바른 PNG가 아닙니다/
  );
  await assert.rejects(
    renderCardVideo('u1', 'v8', ['data:image/png;base64,' + 'A'.repeat(800001), png1], 2),
    /PNG 장면 형식을 확인해 주세요/
  );
});

test('자막을 입히지 않을 때는 글꼴에 없는 글자가 있어도 트랙으로 넣는다', async () => {
  const r = await renderCardVideo(
    'u1',
    'v9',
    [png1, png2],
    2,
    [
      { seconds: 2, subtitle: '좋아요 \u{1F600}' },
      { seconds: 2, subtitle: '' },
    ],
    { track: true, burn: false }
  );
  assert.equal(r.subtitleTrack, true);
  await assert.rejects(
    renderCardVideo(
      'u1',
      'v10',
      [png1, png2],
      2,
      [
        { seconds: 2, subtitle: '좋아요 \u{1F600}' },
        { seconds: 2, subtitle: '' },
      ],
      { burn: true }
    ),
    /글꼴에 없는 글자/
  );
});

test('자막을 입히면 강조 단어가 있는 장면 화면이 입히지 않은 것과 달라진다', async () => {
  const scenes = [
    { seconds: 2, subtitle: '봄 신상 30% 할인', keyword: '30%' },
    { seconds: 2, subtitle: '지금 시작' },
  ];
  const on = await renderCardVideo('u1', 'v11', [png1, png2], 2, scenes, {
    ratio: '1:1',
    burn: true,
  });
  await renderCardVideo('u1', 'v12', [png1, png2], 2, scenes, { ratio: '1:1' });
  assert.equal(on.burned, true);
  const shot = async (id: string) => {
    const out = path.join(tmp, `${id}.png`);
    await run(
      ffmpegBin(),
      ['-v', 'error', '-y', '-ss', '0.5', '-i', mp4('u1', id), '-frames:v', '1', out],
      { failMessage: 'frame' }
    );
    return readFile(out);
  };
  assert.notDeepEqual(await shot('v11'), await shot('v12'));
});

test('자막 안에 빈 줄이 있어도 SRT 항목이 일찍 끝나지 않고 트랙은 장면당 한 항목이다', async () => {
  const r = await renderCardVideo(
    'u1',
    'v13',
    [png1, png2],
    2,
    [
      { seconds: 2, subtitle: '첫 줄\n\n둘째 줄' },
      { seconds: 2, subtitle: '다음 장' },
    ],
    { track: true, burn: false }
  );
  assert.equal(r.subtitleTrack, true);
  const srt = await readFile(path.join(videoPath('u1', 'v13'), 'subtitles.srt'), 'utf8');
  assert.equal(
    srt,
    '1\n00:00:00,000 --> 00:00:02,000\n첫 줄\n둘째 줄\n\n2\n00:00:02,000 --> 00:00:04,000\n다음 장\n\n'
  );
  // 영상 안 트랙도 같은 장면 수: 빈 줄이 남아 있으면 항목이 갈라진다.
  const out = path.join(tmp, 'v13.srt');
  await run(ffmpegBin(), ['-v', 'error', '-y', '-i', mp4('u1', 'v13'), '-map', '0:s:0', out], {
    failMessage: 'srt',
  });
  const cues = (await readFile(out, 'utf8')).trim().split(/\n\s*\n/);
  assert.equal(cues.length, 2);
  assert.doesNotMatch(cues[0], /\n\s*\n/);
});

test('배경음악 볼륨 설정이 최종 소리 크기에 반영된다: 0.1은 0.8보다 10dB 이상 작다', async () => {
  const tone = path.join(tmp, 'tone.wav');
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', tone],
    { failMessage: 'wav' }
  );
  const mean = async (id: string, volume: number) => {
    await renderCardVideo('u1', id, [png1, png2], 2, undefined, {
      ratio: '1:1',
      bgm: { id: 't', file: tone, volume, fadeOut: 0 },
    });
    const r = await run(
      ffmpegBin(),
      ['-hide_banner', '-i', mp4('u1', id), '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
      { failMessage: 'volumedetect' }
    );
    const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(`${r.stderr ?? ''}${r.stdout ?? ''}`);
    assert(m, 'mean_volume 없음');
    return Number(m[1]);
  };
  const quiet = await mean('vol1', 0.1),
    loud = await mean('vol2', 0.8);
  assert(loud - quiet >= 10, `0.8=${loud}dB, 0.1=${quiet}dB`);
});
