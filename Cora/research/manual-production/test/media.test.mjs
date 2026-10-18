import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { probe, blackSegments, freezeSegments, loudness, frameAt } from '../lib/media.mjs';
const run = promisify(execFile);

test('합성 영상으로 측정 함수를 확인한다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-media-'));
  const f = path.join(dir, 'v.mp4');
  // 0~1초 검은 화면, 1~6초 정지 화면, 오디오는 440Hz 사인파
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1080x1920:r=30:d=1', '-f', 'lavfi', '-i', 'color=c=0x205b4a:s=1080x1920:r=30:d=5',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6:sample_rate=48000', '-filter_complex', '[0][1]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]);
  const p = await probe(f);
  assert.deepEqual([p.width, p.height, p.fps, p.hasAudio], [1080, 1920, 30, true]);
  assert.ok(Math.abs(p.duration - 6) < 0.1);
  assert.deepEqual(await blackSegments(f), [0]);
  assert.equal((await freezeSegments(f)).length, 1);
  const l = await loudness(f);
  assert.ok(Number.isFinite(l.integrated) && Number.isFinite(l.truePeak));
  const png = path.join(dir, 'f.png');
  await frameAt(f, 3, png);
});
