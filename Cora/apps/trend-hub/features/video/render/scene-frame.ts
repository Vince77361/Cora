// 장면 문서를 한 장의 그림(사진·글자·자막·차트)으로 그리는 서버 전용 코드.
import sharp from 'sharp';
import { textSvg, layoutText, assertGlyphs } from './text-outline';
import type { VideoDoc, VideoScene, Backdrop } from '@/features/video/utils/scene-doc';
import { BACKDROP_BLUR, BACKDROP_DIM } from '@/features/video/utils/playback';
import type { CaptionPreset } from '@/features/video/utils/video-template';
import { gradeSharp } from './grade';
import { drawTemplateText, type TemplateBox } from './template-text';
import { DEFAULT_STYLE } from '@/features/video/utils/render-template';
import { FRAME_SIZES } from '@/features/video/utils/reframe';

/** 번들 글꼴 윤곽선으로 그린 장면 정지 화면과 자막 덧그림(시스템 글꼴은 쓰지 않는다). */
export const frameSize = (ratio: VideoDoc['ratio']) => FRAME_SIZES[ratio];

/** D92: 한국어 글로 확인한 자막 프리셋. 테두리 흰 글자는 사진 릴스(유비 10/30, 유빈이tmi 자막)용. */
export const CAPTION_PRESETS: { id: CaptionPreset; label: string }[] = [
  { id: 'basic', label: '기본 흰 글자 + 검은 상자' },
  { id: 'yellow', label: '노란 강조' },
  { id: 'brand-box', label: '브랜드색 상자' },
  { id: 'top-small', label: '상단 작은 자막' },
  { id: 'outline', label: '테두리 흰 글자(상자 없음)' },
];
const svgDoc = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
/** #RRGGBB 색을 검정 쪽으로 섞는다. amount 0은 그대로, 1은 검정. */
export const shade = (hex: string, amount: number) =>
  '#' +
  [1, 3, 5]
    .map(i =>
      Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount))
        .toString(16)
        .padStart(2, '0')
    )
    .join('');
const escapeAttr = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const chartValue = (v: number, unit: string) => v.toLocaleString('ko-KR') + unit;
const chartTexts = (scene: VideoScene) =>
  scene.chart
    ? [
        ...scene.chart.items.map(i => i.label),
        ...scene.chart.items.map(i => chartValue(i.value, scene.chart!.unit)),
      ]
    : [];

/** F055: 가로 막대, 가장 긴 막대가 너비의 78%. 막대마다 위에 라벨, 끝에 값. */
function chartSvg(
  chart: NonNullable<VideoScene['chart']>,
  a: {
    font: VideoDoc['font'];
    x: number;
    y: number;
    width: number;
    bottom: number;
    W: number;
    color: string;
  }
) {
  const n = chart.items.length,
    row = Math.max(24, Math.min(Math.round(a.W * 0.12), Math.floor((a.bottom - a.y) / n)));
  const max = Math.max(...chart.items.map(i => i.value), 1),
    label = Math.round(row * 0.3),
    barH = Math.round(row * 0.36),
    out: string[] = [];
  chart.items.forEach((it, k) => {
    const top = a.y + k * row,
      bw = Math.max(4, Math.round((a.width * 0.78 * it.value) / max));
    out.push(
      textSvg(it.label, {
        font: a.font,
        weight: 700,
        size: label,
        maxWidth: a.width,
        x: a.x,
        y: top,
        align: 'left',
        color: a.color,
      })
    );
    out.push(
      `<rect x="${a.x}" y="${top + Math.round(label * 1.35)}" width="${bw}" height="${barH}" rx="${Math.round(barH * 0.2)}" fill="${a.color}" fill-opacity="${k === 0 ? 1 : 0.75}"/>`
    );
    out.push(
      textSvg(chartValue(it.value, chart.unit), {
        font: a.font,
        weight: 700,
        size: label,
        maxWidth: Math.round(a.width * 0.22),
        x: a.x + bw + Math.round(label * 0.4),
        y: top + Math.round(label * 1.35) + Math.round((barH - label * 1.2) / 2),
        align: 'left',
        color: a.color,
      })
    );
  });
  return out.join('');
}

/**
 * 화면에 맞춰 자른 장면 사진: 꽉 채우고 `zoom`만큼 키우되 (x,y) 지점이 보이게 하고 색 보정을 한다.
 * 위치·확대·색이 편집기가 약속한 대로 나오도록 SVG가 아니라 여기서 처리한다.
 */
export async function framedPhoto(
  dataUri: string,
  W: number,
  H: number,
  frame: VideoScene['frame'],
  color: VideoScene['color'],
  fit?: PhotoFit
) {
  const buf = Buffer.from(dataUri.slice(dataUri.indexOf(',') + 1), 'base64'),
    meta = await sharp(buf).metadata();
  const iw = meta.width ?? W,
    ih = meta.height ?? H,
    f = frame ?? { x: 0.5, y: 0.5, zoom: 1 };
  if (fit?.fit === 'contain') return containedPhoto(buf, iw, ih, W, H, f.zoom, color, fit);
  const cover = Math.max(W / iw, H / ih) * f.zoom,
    sw = Math.min(iw, Math.round(W / cover)),
    sh = Math.min(ih, Math.round(H / cover));
  const left = Math.round((iw - sw) * f.x),
    top = Math.round((ih - sh) * f.y);
  const out = await gradeSharp(
    sharp(buf).extract({ left, top, width: sw, height: sh }).resize(W, H, { fit: 'fill' }),
    color
  )
    .png()
    .toBuffer();
  return 'data:image/png;base64,' + out.toString('base64');
}
const dataUriBuffer = (uri: string) => Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');

/** 사진 놓기 설정: 장면의 fit·backdrop과 브랜드색 바탕에 쓸 색. */
export interface PhotoFit {
  fit?: 'contain';
  backdrop?: Backdrop;
  brand: string;
}
export const photoFit = (scene: VideoScene, doc: VideoDoc): PhotoFit => ({
  fit: scene.fit,
  backdrop: scene.backdrop,
  brand: scene.background ?? doc.accent,
});
/** 흐린 바탕의 흐림 정도(화면 폭 비율)와 어둡게. 편집기 뷰어의 CSS도 같은 숫자를 쓴다(utils/playback.ts). */
const BLUR = BACKDROP_BLUR,
  DIM = BACKDROP_DIM;
const SOLID: Record<Exclude<Backdrop, 'blur' | 'brand'>, string> = {
  dark: '#111111',
  light: '#f2f2f2',
};

/** 사진 전체가 보이게(zoom배까지 키움) 가운데 놓고, 빈 곳은 흐린 같은 사진 또는 단색으로 채운다. */
async function containedPhoto(
  buf: Buffer,
  iw: number,
  ih: number,
  W: number,
  H: number,
  zoom: number,
  color: VideoScene['color'],
  fit: PhotoFit
) {
  const b = fit.backdrop ?? 'blur';
  const base =
    b === 'blur'
      ? await sharp(buf)
          .resize(W, H, { fit: 'cover' })
          .blur(Math.max(0.3, W * BLUR))
          .modulate({ brightness: DIM })
          .png()
          .toBuffer()
      : await sharp({
          create: {
            width: W,
            height: H,
            channels: 3,
            background: b === 'brand' ? fit.brand : SOLID[b],
          },
        })
          .png()
          .toBuffer();
  const k = Math.min(W / iw, H / ih) * zoom,
    w = Math.max(1, Math.round(iw * k)),
    h = Math.max(1, Math.round(ih * k));
  // 확대해서 화면보다 커지면 가운데를 잘라 화면 안에 맞춘다.
  const cw = Math.min(w, W),
    ch = Math.min(h, H),
    photo = await sharp(buf)
      .resize(w, h, { fit: 'fill' })
      .extract({
        left: Math.round((w - cw) / 2),
        top: Math.round((h - ch) / 2),
        width: cw,
        height: ch,
      })
      .png()
      .toBuffer();
  const out = await gradeSharp(
    sharp(base).composite([
      { input: photo, left: Math.round((W - cw) / 2), top: Math.round((H - ch) / 2) },
    ]),
    color
  )
    .png()
    .toBuffer();
  return 'data:image/png;base64,' + out.toString('base64');
}

/** `overlay`: 투명한 화면에 글자와 그늘만 그려 장면 영상 클립 위에 얹는다. */
export async function sceneFramePng(scene: VideoScene, doc: VideoDoc, scale = 1, overlay = false) {
  const { width: W, height: H } = frameSize(doc.ratio);
  if (scene.card && scene.image) {
    // 카드는 이미 완성된 그림이다: 덧그림 없이 그대로 쓴다. frame·color는 일부러 무시하고, 카드가 문서 비율로 만들어지므로 화면에 맞춰 늘린다.
    const card = await framedPhoto(scene.image, W, H, undefined, undefined);
    const out = Buffer.from(card.slice(card.indexOf(',') + 1), 'base64');
    return scale === 1
      ? out
      : sharp(out)
          .resize(Math.round(W * scale))
          .png()
          .toBuffer();
  }
  // 사진 장면: 사진을 SVG 안에 base64로 넣어 통째로 그리면 메모리를 크게 쓴다(512MB 데모 서버가 사진 릴스 렌더 중 멈춤, 10/31).
  // 맞춰 자른 사진 위에 덧그림(그늘·글자, 뷰어와 같은 overlay SVG)만 따로 그려 합친다. 결과 그림은 같다.
  if (!overlay && scene.image) {
    const photo = dataUriBuffer(
      await framedPhoto(scene.image, W, H, scene.frame, scene.color, photoFit(scene, doc))
    );
    const top = await sharp(Buffer.from(sceneFrameSvg(scene, doc, { overlay: true })), {
      limitInputPixels: W * H * 4,
    })
      .png()
      .toBuffer();
    const png = await sharp(photo)
      .composite([{ input: top }])
      .png()
      .toBuffer();
    return scale === 1
      ? png
      : sharp(png)
          .resize(Math.round(W * scale))
          .png()
          .toBuffer();
  }
  const png = await sharp(Buffer.from(sceneFrameSvg(scene, doc, { overlay })), {
    limitInputPixels: W * H * 4,
  })
    .png()
    .toBuffer();
  return scale === 1
    ? png
    : sharp(png)
        .resize(Math.round(W * scale))
        .png()
        .toBuffer();
}

/**
 * 장면 정지 화면의 SVG. `overlay`면 투명 바탕에 그늘과 글자만, 아니면 `photo`(이미 맞춰 자른 사진) 또는 카드 색 바탕 위에 그린다.
 * 편집기 뷰어는 사진이 있는 장면을 overlay로 받아 브라우저가 그린 사진 위에 얹는다.
 */
export function sceneFrameSvg(
  scene: VideoScene,
  doc: VideoDoc,
  o: { overlay: boolean; photo?: string; boxes?: TemplateBox[] }
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    side = Math.round(W * 0.08),
    inner = W - side * 2;
  // 글자 크기는 짧은 변을 기준으로 해서 16:9 화면이 1920px 폭 글자로 붐비지 않게 한다.
  const u = Math.min(W, H);
  const font = scene.font ?? doc.font,
    color = scene.textColor ?? doc.textColor ?? '#ffffff',
    overlay = o.overlay,
    boxes = o.boxes;
  assertGlyphs([scene.headline, scene.body, doc.brand, ...chartTexts(scene)], font);
  const parts: string[] = [],
    plain = doc.look === 'plain',
    reel = doc.look === 'reel';
  // 사진 릴스: 사진 꽉 채움(사진이 없으면 짙은 회색). 브랜드 글자는 없다.
  // 아래 그라데이션은 흰 표지 제목이 있는 장면에만(11/2 사용자: 장면마다 깔리는 그라데이션은 뺀다).
  if (reel) {
    if (!overlay)
      parts.push(
        scene.image
          ? `<rect width="${W}" height="${H}" fill="#000000"/><image href="${escapeAttr(o.photo ?? '')}" x="0" y="0" width="${W}" height="${H}"/>`
          : `<rect width="${W}" height="${H}" fill="#1c1c1f"/>`
      );
    if (scene.layers?.some(l => l.id.startsWith('reel-title')))
      parts.push(
        `<defs><linearGradient id="reelShade" x1="0" y1="0" x2="0" y2="1"><stop offset=".38" stop-color="#000" stop-opacity="0"/><stop offset=".7" stop-color="#000" stop-opacity=".55"/><stop offset="1" stop-color="#000" stop-opacity=".8"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#reelShade)"/>`
      );
  } else if (plain && (overlay || scene.image)) {
    if (!overlay)
      parts.push(
        `<rect width="${W}" height="${H}" fill="#000000"/><image href="${escapeAttr(o.photo ?? '')}" x="0" y="0" width="${W}" height="${H}"/>`
      );
  } else if (overlay) {
    parts.push(
      `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".45" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#shade)"/>`
    );
  } else if (scene.image) {
    parts.push(
      `<rect width="${W}" height="${H}" fill="#000000"/><image href="${escapeAttr(o.photo ?? '')}" x="0" y="0" width="${W}" height="${H}"/>`
    );
    parts.push(
      `<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".45" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#shade)"/>`
    );
  } else parts.push(`<rect width="${W}" height="${H}" fill="${scene.background ?? doc.accent}"/>`);
  const brandSize = Math.round(u * 0.03);
  if (!plain && !reel)
    parts.push(
      textSvg(doc.brand, {
        font,
        weight: 400,
        size: brandSize,
        maxWidth: inner,
        x: side,
        y: Math.round(H * 0.05),
        align: 'left',
        color: '#ffffff',
      })
    );
  const onMedia = overlay || !!scene.image;
  let y = Math.round(onMedia || scene.chart ? H * 0.1 : H * 0.3);
  if (scene.headline.trim()) {
    const size = Math.round(u * (onMedia ? 0.07 : 0.085)),
      o = { font, weight: 700 as const, size, maxWidth: inner, lineHeight: 1.25 };
    drawTemplateText(parts, boxes, 'headline', scene.headline, {
      ...o,
      x: W / 2,
      y,
      align: 'center',
      color,
      highlight: scene.keywords?.length ? { words: scene.keywords, color: '#ffd84d' } : undefined,
    });
    y += layoutText(scene.headline, o).height + Math.round(size * 0.5);
  }
  if (scene.body.trim()) {
    const size = Math.round(u * 0.042),
      o = { font, weight: 400 as const, size, maxWidth: inner, lineHeight: 1.45 };
    drawTemplateText(parts, boxes, 'body', scene.body, {
      ...o,
      x: W / 2,
      y,
      align: 'center',
      color: '#f2f2f2',
    });
    y += layoutText(scene.body, o).height + Math.round(size * 0.8);
  }
  if (scene.chart)
    parts.push(
      chartSvg(scene.chart, {
        font,
        x: side,
        y,
        width: inner,
        bottom: Math.round(H * (doc.ratio === '16:9' ? 0.76 : 0.68)),
        W: u,
        color,
      })
    );
  return svgDoc(W, H, parts.join(''));
}

/** 문장 하나의 투명한 전체 화면 자막 덧그림. 강조 단어는 프리셋별로 색을 입힌다. */
export async function captionPng(
  text: string,
  preset: CaptionPreset | 'custom',
  doc: VideoDoc,
  highlight: string[],
  scale = 1,
  visible?: number
) {
  const png = await sharp(Buffer.from(captionSvg(text, preset, doc, highlight, visible)))
    .png()
    .toBuffer();
  return scale === 1
    ? png
    : sharp(png)
        .resize(Math.round(frameSize(doc.ratio).width * scale))
        .png()
        .toBuffer();
}
export function captionSvg(
  text: string,
  preset: CaptionPreset | 'custom',
  doc: VideoDoc,
  highlight: string[],
  visible?: number
) {
  const { width: W, height: H } = frameSize(doc.ratio);
  assertGlyphs([text], doc.font);
  const cc = preset === 'custom' ? (doc.customCaption ?? DEFAULT_STYLE) : null;
  // 직접 지정은 교수님 자막처럼 크기를 1080폭 기준 px로 쓰고 폭은 화면의 82%다.
  const small = preset === 'top-small',
    size = cc ? cc.size : Math.round(W * (small ? 0.036 : 0.05)),
    maxWidth = Math.round(W * (cc ? 0.82 : 0.84)),
    pad = Math.round(size * 0.45);
  const o = { font: doc.font, weight: 700 as const, size, maxWidth, lineHeight: 1.3 };
  const lay = layoutText(text, o),
    boxW = Math.round(Math.max(...lay.lines.map(l => l.width)) + pad * 2),
    boxH = lay.height + pad * 2;
  // 뷰어에서 끌어 옮긴 자막 위치(영상 전체)가 있으면 그 자리가 가운데다.
  const pos = doc.captionPos,
    cx = pos ? Math.round(pos.x * W) : W / 2;
  const top = pos
    ? Math.round(pos.y * H - boxH / 2)
    : small
      ? Math.round(H * 0.08)
      : Math.round(
          H * (cc ? (cc.position === 'middle' ? 0.5 : 0.74) : doc.ratio === '16:9' ? 0.8 : 0.74) -
            boxH / 2
        );
  // 브랜드 상자는 강조색보다 어두운 색조로 해서 브랜드색 카드 위에서도 눈에 띄게 한다.
  const fill = preset === 'brand-box' ? shade(doc.accent, 0.55) : '#000000',
    opacity = preset === 'brand-box' ? 1 : 0.62;
  const hiColor = cc
    ? cc.highlight
    : preset === 'yellow'
      ? '#ffd84d'
      : preset === 'brand-box'
        ? '#ffffff'
        : '#ffd84d';
  // 테두리 흰 글자: 상자 없이 검은 테두리를 먼저 그리고 그 위에 흰 글자.
  if (preset === 'outline') {
    const stroke = Math.max(4, Math.round(size * 0.16)),
      at = { ...o, x: cx, y: top + pad, align: 'center' as const, visible };
    return svgDoc(
      W,
      H,
      textSvg(text, { ...at, color: '#000000', stroke: { color: '#000000', width: stroke } }) +
        textSvg(text, {
          ...at,
          color: '#ffffff',
          highlight: highlight.length ? { words: highlight, color: '#ffe14d' } : undefined,
        })
    );
  }
  const box = `<rect x="${Math.round(cx - boxW / 2)}" y="${top}" width="${boxW}" height="${boxH}" rx="${Math.round(size * 0.25)}" fill="${fill}" fill-opacity="${opacity}"/>`;
  const words = preset === 'brand-box' ? [] : highlight;
  const body = textSvg(text, {
    ...o,
    x: cx,
    y: top + pad,
    align: 'center',
    color: cc ? cc.color : '#ffffff',
    highlight: words.length ? { words, color: hiColor } : undefined,
    visible,
  });
  return svgDoc(W, H, box + body);
}
