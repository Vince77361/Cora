// 매거진 모양(표지·본문) 장면을 배경 층과 글자 층으로 나눠 그린다. 배경만 움직이고 글자는 그 위에 서서히 나타난다.
import sharp from 'sharp';
import { textSvg, layoutText, assertGlyphs } from './text-outline';
import { framedPhoto, frameSize, shade, photoFit } from './scene-frame';
import { drawTemplateText, type TemplateBox } from './template-text';
import type { VideoDoc, VideoScene } from '@/features/video/utils/scene-doc';

export type MagazineKind = 'cover' | 'body';
/** 미디어(사진·영상)가 들어가는 칸. 표지는 화면 전체, 본문은 위쪽 칸. */
export interface Panel {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface MagazineLayout {
  kind: MagazineKind;
  panel: Panel | null;
  captionY: number;
  /** 가로 화면: 자막을 사진 칸 가운데에 둔다(없으면 화면 가운데). */ captionX?: number;
  captionW?: number;
}
/** 가로 화면(16:9 등): 본문은 왼쪽 글 · 오른쪽 사진으로 나눈다. */
export const isLandscape = (W: number, H: number) => W > H * 1.2;
/** 가로 화면에서 글이 차지하는 폭(표지·사진 없는 본문은 60%, 사진 있는 본문은 왼쪽 칸). */
export function landscapeTextWidth(W: number, side: number, panel: Panel | null) {
  return panel && panel.x > 0 ? panel.x - side * 2 : Math.round(W * 0.6) - side;
}

const svgDoc = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const hasMedia = (s: VideoScene) => !!(s.image || s.video);
const toPng = async (svg: string, W: number, H: number, scale: number) => {
  const png = await sharp(Buffer.from(svg), { limitInputPixels: W * H * 4 })
    .png()
    .toBuffer();
  return scale === 1
    ? png
    : sharp(png)
        .resize(Math.round(W * scale))
        .png()
        .toBuffer();
};
/** 색을 흰색 쪽으로 섞는다. 어두운 브랜드색도 빛 번짐으로 보이게 한다. */
const tint = (hex: string, amount: number) =>
  '#' +
  [1, 3, 5]
    .map(i => {
      const c = parseInt(hex.slice(i, i + 2), 16);
      return Math.round(c + (255 - c) * amount)
        .toString(16)
        .padStart(2, '0');
    })
    .join('');

/** 첫 장면은 표지, 나머지는 본문. 본문에 미디어가 있으면 위쪽 칸(세로 화면은 52%, 그 밖은 46%)에 넣는다. */
export function magazineLayout(scene: VideoScene, doc: VideoDoc, index: number): MagazineLayout {
  const lay = baseLayout(scene, doc, index),
    { width: W, height: H } = frameSize(doc.ratio);
  // 사용자가 뷰어에서 끌어 옮긴 자막 위치(영상 전체)가 있으면 그 자리에 둔다.
  return doc.captionPos
    ? {
        ...lay,
        captionY: Math.round(doc.captionPos.y * H),
        captionX: Math.round(doc.captionPos.x * W),
      }
    : lay;
}
function baseLayout(scene: VideoScene, doc: VideoDoc, index: number): MagazineLayout {
  const { width: W, height: H } = frameSize(doc.ratio);
  // 숏폼(교수님 Cardnews-shorts의 전체 화면형): 모든 장면이 사진 전체 화면, 자막은 가운데.
  // 숏폼 자막은 교수님 full 화면형처럼 화면 61% 높이(1920 기준 1180)에 둔다.
  if (doc.format === 'short')
    return { kind: 'cover', panel: { x: 0, y: 0, w: W, h: H }, captionY: Math.round(H * 0.615) };
  if (index === 0)
    return { kind: 'cover', panel: { x: 0, y: 0, w: W, h: H }, captionY: Math.round(H * 0.42) };
  if (!hasMedia(scene)) return { kind: 'body', panel: null, captionY: Math.round(H * 0.3) };
  if (isLandscape(W, H)) {
    const pw = Math.round((W * 0.5) / 2) * 2;
    return {
      kind: 'body',
      panel: { x: W - pw, y: 0, w: pw, h: H },
      captionY: Math.round(H * 0.86),
      captionX: W - pw / 2,
      captionW: Math.round(pw * 0.86),
    };
  }
  const ph = Math.round((H * (H > W * 1.5 ? 0.52 : 0.46)) / 2) * 2;
  return {
    kind: 'body',
    panel: { x: 0, y: 0, w: W, h: ph },
    captionY: ph - Math.round(Math.min(W, H) * 0.06),
  };
}

/**
 * 사진이 없을 때의 배경: 브랜드색을 아주 어둡게 깐 위에 브랜드색 빛 번짐 두 개, 고운 필름 결, 가장자리 어둡게.
 * 같은 브랜드라도 장면마다 빛 위치를 바꿔(index) 화면이 단조롭지 않게 한다.
 */
export function moodSvg(W: number, H: number, accent: string, index: number) {
  const base = shade(accent, 0.86),
    glow = tint(accent, 0.15),
    glow2 = tint(accent, 0.45);
  const spots = [
    [0.82, 0.12, 0.18, 0.92],
    [0.15, 0.2, 0.85, 0.85],
    [0.75, 0.85, 0.2, 0.1],
  ][index % 3];
  return `<defs>
  <radialGradient id="g1" cx="${spots[0]}" cy="${spots[1]}" r=".75"><stop offset="0" stop-color="${glow}" stop-opacity=".9"/><stop offset=".55" stop-color="${glow}" stop-opacity=".18"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>
  <radialGradient id="g2" cx="${spots[2]}" cy="${spots[3]}" r=".6"><stop offset="0" stop-color="${glow2}" stop-opacity=".45"/><stop offset="1" stop-color="${glow2}" stop-opacity="0"/></radialGradient>
  <radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".65"/></radialGradient>
  <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="${7 + index}" result="n"/><feColorMatrix in="n" type="saturate" values="0"/></filter>
 </defs>
 <rect width="${W}" height="${H}" fill="${base}"/><rect width="${W}" height="${H}" fill="url(#g1)"/><rect width="${W}" height="${H}" fill="url(#g2)"/>
 <rect width="${W}" height="${H}" filter="url(#grain)" opacity=".06"/><rect width="${W}" height="${H}" fill="url(#vig)"/>`;
}

/**
 * 움직일 배경 층. 표지는 화면 크기, 본문은 미디어 칸 크기(칸이 없으면 화면 크기의 검은 바탕).
 * 영상 장면은 배경 대신 클립을 쓰므로 여기서 그리지 않는다.
 */
export async function magazineBackgroundPng(
  scene: VideoScene,
  doc: VideoDoc,
  index: number,
  scale = 1
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    lay = magazineLayout(scene, doc, index);
  if (lay.kind === 'cover' && scene.image) {
    const p = await framedPhoto(scene.image, W, H, scene.frame, scene.color, photoFit(scene, doc));
    return toPng(
      svgDoc(W, H, `<image href="${p}" x="0" y="0" width="${W}" height="${H}"/>`),
      W,
      H,
      scale
    );
  }
  if (lay.kind !== 'cover' && lay.panel && scene.image) {
    const { w, h } = lay.panel,
      p = await framedPhoto(scene.image, w, h, scene.frame, scene.color, photoFit(scene, doc));
    return toPng(
      svgDoc(w, h, `<image href="${p}" x="0" y="0" width="${w}" height="${h}"/>`),
      w,
      h,
      scale
    );
  }
  return toPng(magazinePlainBackgroundSvg(scene, doc, index), W, H, scale);
}

/** 사진 없이 그리는 배경(표지 무드·본문 검은 바탕)의 화면 크기 SVG. 편집기 뷰어도 이것을 그대로 쓴다. */
export function magazinePlainBackgroundSvg(scene: VideoScene, doc: VideoDoc, index: number) {
  const { width: W, height: H } = frameSize(doc.ratio),
    lay = magazineLayout(scene, doc, index);
  const accent = scene.background ?? doc.accent;
  if (lay.kind === 'cover') return svgDoc(W, H, moodSvg(W, H, accent, index));
  // 본문인데 미디어가 없다: 검은 바탕 위 아래쪽에 은은한 브랜드색 빛만 둔다.
  const glow = tint(accent, 0.2);
  return svgDoc(
    W,
    H,
    `<defs><radialGradient id="b" cx=".85" cy=".1" r=".7"><stop offset="0" stop-color="${glow}" stop-opacity=".35"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="#0b0b0d"/><rect width="${W}" height="${H}" fill="url(#b)"/>`
  );
}

/** 글자 층(투명 바탕): 표지는 아래 그늘·작은 라벨·큰 제목·워드마크, 본문은 번호·제목·회색 본문·작은 워드마크. */
export async function magazineOverlayPng(
  scene: VideoScene,
  doc: VideoDoc,
  index: number,
  scale = 1
) {
  const { width: W, height: H } = frameSize(doc.ratio);
  return toPng(magazineOverlaySvg(scene, doc, index), W, H, scale);
}
/** 글자 층의 SVG(화면 크기). 렌더와 편집기 뷰어가 같이 쓴다. */
export function magazineOverlaySvg(
  scene: VideoScene,
  doc: VideoDoc,
  index: number,
  boxes?: TemplateBox[]
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    u = Math.min(W, H),
    wide = isLandscape(W, H),
    side = Math.round(W * (wide ? 0.06 : 0.075));
  const font = scene.font ?? doc.font,
    color = scene.textColor ?? doc.textColor ?? '#ffffff',
    lay = magazineLayout(scene, doc, index);
  const inner = wide
    ? landscapeTextWidth(W, side, lay.kind === 'body' ? lay.panel : null)
    : W - side * 2;
  const wordmark = doc.brand.trim().toUpperCase();
  assertGlyphs([scene.headline, scene.body, wordmark, scene.tag ?? ''], font);
  // 핵심어는 사진 위에서도 또렷한 노랑. 브랜드색을 밝힌 색은 어두운 브랜드에서 흐려졌다.
  const hi = scene.keywords?.length ? { words: scene.keywords, color: '#ffd84d' } : undefined;
  const parts: string[] = [];
  // 세로 화면은 아래 15%를 인스타그램 버튼이 가리므로 글자를 그 위에서 끝낸다.
  const bottom = Math.round(H * (H > W * 1.5 ? 0.8 : 0.92));
  if (lay.kind === 'cover') {
    parts.push(`<defs><linearGradient id="sh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset=".55" stop-color="#000" stop-opacity=".55"/><stop offset="1" stop-color="#000" stop-opacity=".9"/></linearGradient>
   <linearGradient id="top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".35"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs>
   <rect y="${Math.round(H * 0.45)}" width="${W}" height="${H - Math.round(H * 0.45)}" fill="url(#sh)"/><rect width="${W}" height="${Math.round(H * 0.16)}" fill="url(#top)"/>`);
    if (wordmark) {
      const ws = Math.round(u * 0.024);
      parts.push(
        textSvg(wordmark, {
          font,
          weight: 700,
          size: ws,
          maxWidth: inner,
          x: W / 2,
          y: Math.round(H * 0.045),
          align: 'center',
          color: '#ffffff',
          letterSpacing: Math.round(ws * 0.28),
        })
      );
    }
    const hs = Math.round(u * 0.083),
      ho = {
        font,
        weight: 700 as const,
        size: hs,
        maxWidth: inner,
        lineHeight: 1.18,
        letterSpacing: -Math.round(hs * 0.03),
      };
    const bs = Math.round(u * 0.032),
      bo = { font, weight: 400 as const, size: bs, maxWidth: inner, lineHeight: 1.5 };
    const hh = scene.headline.trim() ? layoutText(scene.headline, ho).height : 0,
      bh = scene.body.trim() ? layoutText(scene.body, bo).height + Math.round(bs * 0.9) : 0;
    let y = bottom - hh - bh;
    if (scene.tag?.trim()) {
      const ts = Math.round(u * 0.022),
        tw = layoutText(scene.tag, {
          font,
          weight: 400,
          size: ts,
          maxWidth: inner,
          letterSpacing: Math.round(ts * 0.08),
        }).lines[0].width,
        ph = Math.round(ts * 1.9),
        py = y - ph - Math.round(hs * 0.38);
      parts.push(
        `<rect x="${side}" y="${py}" width="${Math.round(tw + ts * 1.6)}" height="${ph}" rx="${Math.round(ph / 2)}" fill="#000" fill-opacity=".25" stroke="#ffffff" stroke-opacity=".85" stroke-width="${Math.max(1.5, Math.round(u * 0.0018))}"/>`
      );
      parts.push(
        textSvg(scene.tag, {
          font,
          weight: 400,
          size: ts,
          maxWidth: inner,
          x: side + Math.round(ts * 0.8),
          y: py + Math.round((ph - ts * 1.3) / 2),
          align: 'left',
          color: '#ffffff',
          letterSpacing: Math.round(ts * 0.08),
        })
      );
    }
    if (hh)
      drawTemplateText(parts, boxes, 'headline', scene.headline, {
        ...ho,
        x: side,
        y,
        align: 'left',
        color,
        highlight: hi,
      });
    if (bh)
      drawTemplateText(parts, boxes, 'body', scene.body, {
        ...bo,
        x: side,
        y: y + hh + Math.round(bs * 0.9),
        align: 'left',
        color: '#e6e6e6',
      });
  } else {
    // 사진 없는 본문: 글 덩어리를 세로 가운데쯤에 두고, 큰 흐린 번호를 장식으로 깐다.
    const bigNo = !lay.panel;
    if (bigNo) {
      const gs = Math.round(u * 0.42);
      parts.push(
        textSvg(String(index).padStart(2, '0'), {
          font,
          weight: 700,
          size: gs,
          maxWidth: W,
          x: W - side,
          y: Math.round(H * 0.06),
          align: 'right',
          color: '#ffffff',
          letterSpacing: -Math.round(gs * 0.04),
        }).replace(/<path /g, '<path fill-opacity=".06" ')
      );
    }
    const side_ = wide && lay.panel;
    const top = side_
      ? Math.round(H * 0.2)
      : lay.panel
        ? lay.panel.y + lay.panel.h
        : Math.round(H * (H > W * 1.5 ? 0.4 : 0.34));
    // 가로 화면: 사진 칸 왼쪽 경계를 부드럽게 녹인다.
    if (side_)
      parts.push(
        `<defs><linearGradient id="fadeX" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0b0b0d" stop-opacity="1"/><stop offset="1" stop-color="#0b0b0d" stop-opacity="0"/></linearGradient></defs><rect x="${lay.panel!.x - 1}" width="${Math.round(lay.panel!.w * 0.18)}" height="${H}" fill="url(#fadeX)"/>`
      );
    // 칸 아래 경계를 부드럽게: 사진이 검은 바탕으로 녹아들게 한다.
    else if (lay.panel)
      parts.push(
        `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0b0d" stop-opacity="0"/><stop offset="1" stop-color="#0b0b0d" stop-opacity="1"/></linearGradient></defs><rect y="${top - Math.round(H * 0.08)}" width="${W}" height="${Math.round(H * 0.08) + 2}" fill="url(#fade)"/>`
      );
    const ns = Math.round(u * 0.05),
      ny = top + Math.round(u * 0.06);
    // 큰 흐린 번호가 있으면 작은 동그라미 번호는 겹치니 그리지 않는다.
    if (!bigNo) {
      parts.push(
        `<circle cx="${side + ns / 2}" cy="${ny + ns / 2}" r="${ns / 2}" fill="#ffffff" fill-opacity=".14"/>`
      );
      parts.push(
        textSvg(String(index), {
          font,
          weight: 700,
          size: Math.round(ns * 0.5),
          maxWidth: ns,
          x: side + ns / 2,
          y: ny + Math.round(ns * 0.22),
          align: 'center',
          color: '#ffffff',
        })
      );
    }
    const hs = Math.round(u * (bigNo ? 0.074 : 0.064)),
      ho = {
        font,
        weight: 700 as const,
        size: hs,
        maxWidth: inner,
        lineHeight: 1.22,
        letterSpacing: -Math.round(hs * 0.025),
      };
    let y = bigNo ? ny : ny + ns + Math.round(u * 0.035);
    if (scene.headline.trim()) {
      drawTemplateText(parts, boxes, 'headline', scene.headline, {
        ...ho,
        x: side,
        y,
        align: 'left',
        color,
        highlight: hi,
      });
      y += layoutText(scene.headline, ho).height + Math.round(hs * 0.45);
    }
    if (scene.body.trim()) {
      const bs = Math.round(u * 0.034);
      drawTemplateText(parts, boxes, 'body', scene.body, {
        font,
        weight: 400,
        size: bs,
        maxWidth: inner,
        lineHeight: 1.65,
        x: side,
        y,
        align: 'left',
        color: '#bdbdbd',
      });
    }
    if (wordmark) {
      const ws = Math.round(u * 0.02);
      parts.push(
        textSvg(wordmark, {
          font,
          weight: 700,
          size: ws,
          maxWidth: inner,
          x: W - side,
          y: bottom - ws,
          align: 'right',
          color: '#ffffff',
          letterSpacing: Math.round(ws * 0.25),
        })
      );
    }
  }
  return svgDoc(W, H, parts.join(''));
}

/** 매거진 자막: 상자 없이 굵은 흰 글자에 부드러운 그림자. 핵심어는 브랜드색을 밝힌 색. */
export async function magazineCaptionPng(
  text: string,
  doc: VideoDoc,
  highlight: string[],
  at: number | { y: number; x?: number; w?: number },
  scale = 1,
  visible?: number
) {
  const { width: W, height: H } = frameSize(doc.ratio);
  return toPng(magazineCaptionSvg(text, doc, highlight, at, visible), W, H, scale);
}
export function magazineCaptionSvg(
  text: string,
  doc: VideoDoc,
  highlight: string[],
  at: number | { y: number; x?: number; w?: number },
  visible?: number
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    u = Math.min(W, H),
    centerY = typeof at === 'number' ? at : at.y,
    cx = typeof at === 'number' ? W / 2 : (at.x ?? W / 2),
    cw = typeof at === 'number' ? undefined : at.w;
  assertGlyphs([text], doc.font);
  if (doc.format === 'short') return shortsCaptionSvg(text, doc, highlight, cx, centerY, visible);
  const size = Math.round(u * 0.046),
    o = {
      font: doc.font,
      weight: 700 as const,
      size,
      maxWidth: cw ?? Math.round(W * 0.84),
      lineHeight: 1.3,
    };
  const lay = layoutText(text, o),
    top = Math.round(centerY - lay.height / 2);
  const words = highlight.filter(Boolean),
    hi = words.length ? { words, color: '#ffd84d' } : undefined;
  const shadow = textSvg(text, { ...o, x: cx, y: top, align: 'center', color: '#000000', visible });
  const body = textSvg(text, {
    ...o,
    x: cx,
    y: top,
    align: 'center',
    color: '#ffffff',
    highlight: hi,
    visible,
  });
  return svgDoc(
    W,
    H,
    `<defs><filter id="s" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="${Math.round(size * 0.18)}"/></filter></defs><g filter="url(#s)" opacity=".75">${shadow}</g>${body}`
  );
}

/** 숏폼 숫자 강조(교수님 compose._NUM_TOKEN): 숫자와 붙은 단위는 노랗게. */
const NUM_TOKEN =
  /\d[\d,.]*\s*(?:%p|%|퍼센트|만|천|억|조|년|명|개|배|일|초|분|시간|위|번|원|달러|살|곳|가지)*/g;
/**
 * 숏폼 구절 자막(교수님 compose.caption_image): 한 줄, 굵은 흰 글씨 + 검은 테두리, 상자 없음, 핵심어·숫자는 노랑(#FFDD00).
 * 한 줄을 넘으면 글자를 줄인다(1080폭 기준 74px에서 48px까지).
 */
export function shortsCaptionSvg(
  text: string,
  doc: VideoDoc,
  highlight: string[],
  cx: number,
  centerY: number,
  visible?: number
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    u = Math.min(W, H),
    limit = Math.round(W * 0.926);
  const words = [
    ...highlight.filter(Boolean),
    ...(text.match(NUM_TOKEN) ?? []).map(x => x.trim()).filter(Boolean),
  ];
  let size = Math.round((u * 74) / 1080);
  const min = Math.round((u * 48) / 1080);
  const opts = () => ({
    font: doc.font,
    weight: 700 as const,
    size,
    maxWidth: W * 4,
    lineHeight: 1.2,
  });
  while (size > min && Math.max(...layoutText(text, opts()).lines.map(l => l.width)) > limit)
    size -= 2;
  const o = opts(),
    lay = layoutText(text, o),
    top = Math.round(centerY - lay.height / 2),
    stroke = Math.max(Math.round((u * 5) / 1080), Math.round(size / 11)) * 2;
  const outline = textSvg(text, {
    ...o,
    x: cx,
    y: top,
    align: 'center',
    color: '#000000',
    stroke: { color: '#000000', width: stroke },
    visible,
  });
  const body = textSvg(text, {
    ...o,
    x: cx,
    y: top,
    align: 'center',
    color: '#ffffff',
    highlight: words.length ? { words, color: '#ffdd00' } : undefined,
    visible,
  });
  return svgDoc(
    W,
    H,
    `<defs><filter id="s" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="${Math.round(size * 0.12)}"/></filter></defs><g filter="url(#s)" opacity=".6" transform="translate(3,4)">${outline}</g>${outline}${body}`
  );
}
