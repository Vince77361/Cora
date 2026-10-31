// 글자 모션 어댑터(renderMotionVideo) 시험: 교수님 renderMotion과 같은 파일 위치·결과 모양을 장면 렌더러로 만든다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { run, ffmpegBin, probe } from '@/features/video/services/ffmpeg';
import { videoPath } from '@/features/video/services/card-reel';
import { parseMotion, motionSchedule } from '@/features/video/utils/render-motion';
import { renderMotionVideo } from '../services/motion-video';

let tmp = '';
before(async () => {
  tmp = await mkdtemp(path.join(tmpdir(), 'cora-motion-video-'));
  process.env.CORA_DATA_DIR = path.join(tmp, 'data');
});
after(() => rm(tmp, { recursive: true, force: true }));
const mp4 = (u: string, id: string) => path.join(videoPath(u, id), 'video.mp4');
async function frame(file: string, t: number) {
  const out = path.join(tmp, `f-${Math.random().toString(36).slice(2)}.png`);
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', out],
    { failMessage: 'frame' }
  );
  return sharp(out).removeAlpha().raw().toBuffer();
}
const input = (o: Record<string, unknown> = {}) =>
  parseMotion({
    title: '가을 신메뉴 출시',
    lines: ['따뜻한 라테', '30% 할인', '9월 30일까지'],
    seconds: 6,
    ratio: '4:5',
    ...o,
  });

test('글자 모션은 요청한 크기·길이로 만들어지고 폴더에는 영상만 남는다', async () => {
  const i = input(),
    r = await renderMotionVideo('u1', 'm1', i);
  const p = await probe(mp4('u1', 'm1'));
  assert.deepEqual([p.width, p.height], [1080, 1350]);
  assert(Math.abs(p.duration - 6) < 0.2, String(p.duration));
  assert.equal(p.hasAudio, false);
  assert.deepEqual(p.subtitleLanguages, []);
  assert.deepEqual((await readdir(videoPath('u1', 'm1'))).sort(), ['video.mp4']);
  assert.deepEqual(
    Object.keys(r).sort(),
    [
      'audio',
      'burned',
      'frames',
      'height',
      'kind',
      'lines',
      'ratio',
      'scenes',
      'schedule',
      'seconds',
      'status',
      'subtitleTrack',
      'subtitles',
      'title',
      'width',
    ].sort()
  );
  assert.deepEqual(
    [r.status, r.kind, r.seconds, r.width, r.height, r.ratio, r.audio, r.title, r.lines],
    ['ready', 'motion', 6, 1080, 1350, '4:5', false, i.title, i.lines]
  );
  assert.deepEqual(r.schedule, motionSchedule(3, 6));
});

test('줄이 나타나는 시각에 따라 화면이 달라진다', async () => {
  await renderMotionVideo('u1', 'm2', input());
  const f = mp4('u1', 'm2'),
    a = await frame(f, 0.1),
    b = await frame(f, 1.8),
    c = await frame(f, 4);
  assert.notDeepEqual(a, b);
  assert.notDeepEqual(b, c);
});

test('줄이 없는 글자 모션도 만들어진다', async () => {
  const r = await renderMotionVideo('u1', 'm3', input({ lines: [], seconds: 5 }));
  assert.equal(r.seconds, 5);
  assert(Math.abs((await probe(mp4('u1', 'm3'))).duration - 5) < 0.2);
});

test('배경음악이 있으면 영상 길이로 잘린 소리가 들어간다', async () => {
  const long = path.join(tmp, 'long.wav');
  await run(
    ffmpegBin(),
    ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=12', long],
    { failMessage: 'wav' }
  );
  const r = await renderMotionVideo('u1', 'm4', input(), {
    id: 'x',
    file: long,
    volume: 1,
    fadeOut: 0,
  });
  const p = await probe(mp4('u1', 'm4'));
  assert.equal(p.hasAudio, true);
  assert(Math.abs(p.duration - 6) < 0.2);
  assert.equal(r.audio, true);
});

test('줄은 예전처럼 쌓인다: 같은 너비의 줄이 늘 때마다 자막 글자가 줄 수만큼 늘어난다', async () => {
  // 쌓이면 3번째 줄 시각의 자막 글자가 1번째의 약 3배, 바꿔치기면 같은 양이다.
  const i = input({ lines: ['가나다라마', '가나다라마', '가나다라마'] }),
    sch = motionSchedule(3, 6);
  await renderMotionVideo('u1', 'm5', i);
  const f = mp4('u1', 'm5');
  // 자막 글자(흰색)만 센다: 어두운 자막 판은 줄 수에 정비례하지 않고, 노란 제목은 파랑이 낮아 걸러진다.
  const ink = async (t: number) => {
    const b = await frame(f, t);
    let n = 0;
    for (let k = 0; k < b.length; k += 3) if (Math.min(b[k], b[k + 1], b[k + 2]) > 200) n++;
    return n;
  };
  const titleOnly = await ink(sch.starts[1] - 0.05);
  const one = (await ink(sch.starts[2] - 0.05)) - titleOnly,
    three = (await ink(sch.starts[3] + 0.9)) - titleOnly;
  assert(one > 0, String(one));
  assert(three >= one * 2.5, `1줄 ${one}, 3줄 ${three}`);
});

test('줄 6개에 각 60자인 최대 입력도 만들어진다', async () => {
  const lines = Array.from({ length: 6 }, (_, i) => String.fromCharCode(0xac00 + i).repeat(60));
  const r = await renderMotionVideo('u1', 'm6', input({ lines, seconds: 30 }));
  assert.equal(r.seconds, 30);
  assert(Math.abs((await probe(mp4('u1', 'm6'))).duration - 30) < 0.3);
});
