// 장면 요소(글자·이미지)를 그리는 서버 전용 코드. 편집기 뷰어와 최종 렌더가 같은 그림을 쓴다.
import sharp from 'sharp';
import { textSvg, layoutText, assertGlyphs, type FontId } from './text-outline';
import { frameSize } from './scene-frame';
import type { VideoDoc, VideoScene, TextLayer, ImageLayer } from '@/features/video/utils/scene-doc';

const svgDoc = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
/** 상자 안쪽 여백(글자 크기 비율). 상자가 없으면 여백도 없다. */
const padOf = (l: TextLayer) => (l.bg ? Math.round(l.size * 0.4) : 0);

/**
 * 글자 요소 한 장: 요소 왼쪽 위가 (0,0)인 SVG와 그 크기(px). 폭은 요소 폭(w·W), 높이는 줄바꿈 결과.
 * 상자가 있으면 글자 덩어리를 감싸고 정렬에 맞춰 놓인다.
 */
export function textLayerSvg(
  l: TextLayer,
  scene: Pick<VideoScene, 'font' | 'keywords'>,
  doc: Pick<VideoDoc, 'font' | 'ratio'>
) {
  const { width: W } = frameSize(doc.ratio),
    font: FontId = scene.font ?? doc.font,
    pad = padOf(l);
  const w = Math.max(8, Math.round(l.w * W)),
    maxWidth = Math.max(l.size, w - pad * 2);
  assertGlyphs([l.text], font);
  const o = {
    font,
    weight: l.weight,
    size: l.size,
    maxWidth,
    lineHeight: l.lineHeight,
    letterSpacing: l.letterSpacing,
  };
  const lay = layoutText(l.text, o),
    h = lay.height + pad * 2;
  const tx = l.align === 'left' ? pad : l.align === 'right' ? w - pad : w / 2;
  const words =
    l.highlight && scene.keywords?.length
      ? { words: scene.keywords, color: l.highlight }
      : undefined;
  let box = '';
  if (l.bg) {
    const bw = Math.min(w, Math.round(Math.max(...lay.lines.map(x => x.width)) + pad * 2)),
      bx = l.align === 'left' ? 0 : l.align === 'right' ? w - bw : Math.round((w - bw) / 2);
    box = `<rect x="${bx}" y="0" width="${bw}" height="${h}" rx="${Math.round(l.size * 0.3)}" fill="${l.bg}"/>`;
  }
  return {
    svg: svgDoc(
      w,
      h,
      box +
        textSvg(l.text, { ...o, x: tx, y: pad, align: l.align, color: l.color, highlight: words })
    ),
    width: w,
    height: h,
  };
}

/** 이미지 요소 한 장: 요소 크기(w·W × h·H)로 꽉 채워 자르고 모서리를 깎은 PNG. */
export async function imageLayerPng(l: ImageLayer, doc: Pick<VideoDoc, 'ratio'>, scale = 1) {
  const { width: W, height: H } = frameSize(doc.ratio),
    w = Math.max(2, Math.round(l.w * W * scale)),
    h = Math.max(2, Math.round(l.h * H * scale));
  const buf = Buffer.from(l.src.slice(l.src.indexOf(',') + 1), 'base64');
  const img = sharp(buf).resize(w, h, { fit: 'cover' });
  if (!l.radius) return img.png().toBuffer();
  const r = Math.round(Math.min(w, h) * l.radius);
  return img
    .composite([
      {
        input: Buffer.from(
          svgDoc(w, h, `<rect width="${w}" height="${h}" rx="${r}" fill="#fff"/>`)
        ),
        blend: 'dest-in',
      },
    ])
    .png()
    .toBuffer();
}

/** 글자 요소 PNG(렌더용). */
export async function textLayerPng(l: TextLayer, scene: VideoScene, doc: VideoDoc, scale = 1) {
  const t = textLayerSvg(l, scene, doc),
    png = await sharp(Buffer.from(t.svg)).png().toBuffer();
  return scale === 1
    ? png
    : sharp(png)
        .resize(Math.max(1, Math.round(t.width * scale)))
        .png()
        .toBuffer();
}
