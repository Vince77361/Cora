// 결과 3열 카드의 영상 그림: 렌더한 MP4가 있으면 그 화면 한 장(가장 정확), 없으면 첫 장면을 뷰어와 같은 층으로 겹쳐 그린다.
import { spawn } from 'node:child_process';
import { readFile, stat, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import type { VideoDoc } from '../utils/scene-doc';
import { sceneFramePng, frameSize } from '../render/scene-frame';
import { sceneLayers } from './layers';

export const VIDEO_THUMB_WIDTH = 480;
function ffFrame(file: string, at: number, out: string) {
  return new Promise<void>((ok, no) => {
    const p = spawn(process.env.CORA_FFMPEG ?? 'ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-ss',
      String(at),
      '-i',
      file,
      '-frames:v',
      '1',
      '-vf',
      `scale=${VIDEO_THUMB_WIDTH}:-2`,
      '-q:v',
      '4',
      out,
    ]);
    p.on('error', no);
    p.on('close', c => (c === 0 ? ok() : no(new Error('영상 그림을 뽑지 못했습니다.'))));
  });
}
/** 렌더 MP4의 첫 장면 가운데 한 장. 같은 폴더에 thumb.jpg로 남겨 다시 쓰지 않는다. */
export async function renderThumbnail(renderDir: string, firstSceneSeconds: number) {
  const out = path.join(renderDir, 'thumb.jpg');
  try {
    await stat(out);
    return await readFile(out);
  } catch {
    /* 처음 만든다 */
  }
  await ffFrame(
    path.join(renderDir, 'video.mp4'),
    Math.max(0.2, Math.min(1.5, firstSceneSeconds / 2)),
    out
  );
  return readFile(out);
}
/** 첫 장면이 올린 영상일 때(10/31): 그 영상의 한 장면을 문서 비율로 잘라 쓴다. 브랜드 색 빈 상자 대신. */
export async function clipThumbnail(file: string, at: number, ratio: VideoDoc['ratio']) {
  const { width: W, height: H } = frameSize(ratio),
    dir = await mkdtemp(path.join(tmpdir(), 'cora-clip-thumb-')),
    out = path.join(dir, 'frame.jpg');
  try {
    await ffFrame(file, Math.max(0, at), out);
    return await sharp(await readFile(out))
      .resize({
        width: VIDEO_THUMB_WIDTH,
        height: Math.round((VIDEO_THUMB_WIDTH * H) / W),
        fit: 'cover',
      })
      .jpeg({ quality: 78 })
      .toBuffer();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
/** 렌더가 없을 때: 첫 장면 사진(또는 카드)과 글자 층을 겹친다. 장면 영상은 그리지 않는다. */
export async function composedThumbnail(doc: VideoDoc) {
  const s = doc.scenes[0];
  if (!s) throw new Error('장면이 없습니다.');
  const { width: W, height: H } = frameSize(doc.ratio);
  if (doc.look !== 'magazine' || s.card) {
    const png = await sceneFramePng(s, doc, 1, false);
    return sharp(png).resize({ width: VIDEO_THUMB_WIDTH }).jpeg({ quality: 78 }).toBuffer();
  }
  const lay = sceneLayers(doc, 0),
    parts: OverlayOptions[] = [];
  let base = sharp({ create: { width: W, height: H, channels: 3, background: '#0b0b0d' } });
  if (lay.background) parts.push({ input: Buffer.from(lay.background), top: 0, left: 0 });
  if (s.image && lay.panel) {
    const img = Buffer.from(s.image.slice(s.image.indexOf(',') + 1), 'base64');
    parts.push({
      input: await sharp(img)
        .resize({ width: Math.round(lay.panel.w), height: Math.round(lay.panel.h), fit: 'cover' })
        .toBuffer(),
      top: Math.round(lay.panel.y),
      left: Math.round(lay.panel.x),
    });
  }
  if (lay.overlay) parts.push({ input: Buffer.from(lay.overlay), top: 0, left: 0 });
  base = base.composite(parts);
  return sharp(await base.png().toBuffer())
    .resize({ width: VIDEO_THUMB_WIDTH })
    .jpeg({ quality: 78 })
    .toBuffer();
}
