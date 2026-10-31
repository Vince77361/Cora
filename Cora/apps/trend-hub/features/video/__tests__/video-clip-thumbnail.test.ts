// 결과 화면 영상 그림(10/31 impeccable 검토): 첫 장면이 올린 영상이면 그 영상의 한 장면으로, 브랜드 색 빈 상자가 아니게.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { run, ffmpegBin } from '@/features/video/services/ffmpeg';
import { clipThumbnail } from '../services/thumbnail';

test('영상 장면 그림은 그 영상의 한 장면을 비율에 맞춰 480px JPEG로', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-clip-thumb-')),
    clip = path.join(dir, 'red.mp4');
  try {
    await run(
      ffmpegBin(),
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:size=640x360:rate=30:duration=2',
        '-pix_fmt',
        'yuv420p',
        clip,
      ],
      { failMessage: 'color' }
    );
    const jpg = await clipThumbnail(clip, 0.5, '9:16'),
      meta = await sharp(jpg).metadata();
    assert.equal(meta.format, 'jpeg');
    assert.equal(meta.width, 480);
    assert.equal(meta.height, 853);
    const { data } = await sharp(jpg).resize(1, 1).raw().toBuffer({ resolveWithObject: true });
    assert.ok(
      data[0] > 180 && data[1] < 80 && data[2] < 80,
      '가운데가 영상의 빨강: ' + [...data].join(',')
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
