import {
  defaultDesign,
  cardHeight,
  fontFamily,
  type Draft,
  type Slide,
  type Layer,
} from '@/features/card-editor/utils/model';
import { assertBrowserRenderImages } from './browser-render-images';
import { embedCardFonts } from '../utils/card-fonts-browser';
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!
  );
export function wrap(s: string, units: number): string[] {
  const lines: string[] = [];
  for (const paragraph of s.split('\n')) {
    let line = '';
    let width = 0;
    for (const char of Array.from(paragraph)) {
      const w = /[\x00-\x7f]/.test(char) ? 0.58 : 1;
      if (width + w > units && line) {
        lines.push(line);
        line = '';
        width = 0;
      }
      line += char;
      width += w;
    }
    lines.push(line);
  }
  return lines;
}
/** Layers are drawn after the card, ordered by z (ties keep array order), and clipped to the canvas. Hidden layers are skipped. */
function layersSvg(layers: Layer[] | undefined, height: number, fam: string): string {
  const shown = (layers ?? [])
    .map((l, i) => ({ l, i }))
    .filter(({ l }) => !l.hidden)
    .sort((a, b) => a.l.z - b.l.z || a.i - b.i);
  if (!shown.length) return '';
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  const body = shown
    .map(({ l, i }, order) => {
      const cx = l.x + l.w / 2,
        cy = l.y + l.h / 2;
      const attrs = `id="layer-${order + 1}" data-layer-id="${escape(l.id)}" data-layer-type="${l.type}"${l.rotation ? ` transform="rotate(${fmt(l.rotation)} ${fmt(cx)} ${fmt(cy)})"` : ''}${l.opacity !== undefined && l.opacity !== 1 ? ` opacity="${fmt(l.opacity)}"` : ''}`;
      if (l.type === 'shape') {
        if (l.shape === 'ellipse')
          return `<g ${attrs}><ellipse cx="${fmt(cx)}" cy="${fmt(cy)}" rx="${fmt(l.w / 2)}" ry="${fmt(l.h / 2)}" fill="${l.fill}"/></g>`;
        if (l.shape === 'line')
          return `<g ${attrs}><line x1="${fmt(l.x)}" y1="${fmt(cy)}" x2="${fmt(l.x + l.w)}" y2="${fmt(cy)}" stroke="${l.fill}" stroke-width="${fmt(Math.max(1, l.h))}" stroke-linecap="round"/></g>`;
        return `<g ${attrs}><rect x="${fmt(l.x)}" y="${fmt(l.y)}" width="${fmt(l.w)}" height="${fmt(l.h)}" rx="${fmt(Math.min(l.radius ?? 0, l.w / 2, l.h / 2))}" fill="${l.fill}"/></g>`;
      }
      if (l.type === 'text') {
        const size = l.fontSize ?? 48,
          ls = l.letterSpacing ?? 0,
          lh = l.lineHeight ?? 1.3;
        const rows = wrap(l.text ?? '', l.w / (size + ls));
        const anchor = l.align === 'center' ? 'middle' : l.align === 'right' ? 'end' : 'start';
        const tx = l.align === 'center' ? l.x + l.w / 2 : l.align === 'right' ? l.x + l.w : l.x;
        const style = `${ls ? ` letter-spacing="${fmt(ls)}"` : ''}${l.italic ? ' font-style="italic"' : ''}${l.underline ? ' text-decoration="underline"' : ''}`;
        const em = l.emphasis ?? '',
          mark = l.emphasisColor ?? '#d24b2a';
        const spans = (row: string) =>
          !em || !row.includes(em)
            ? escape(row)
            : row
                .split(em)
                .map(escape)
                .join(`<tspan fill="${mark}" font-weight="800">${escape(em)}</tspan>`);
        return `<g ${attrs}${l.font ? ` font-family="${fontFamily(l.font)}"` : ''}>${rows.map((row, r) => `<text x="${fmt(tx)}" y="${fmt(l.y + size + r * size * lh)}" text-anchor="${anchor}" fill="${l.color}" font-size="${fmt(size)}" font-weight="${l.weight ?? 700}"${style}>${spans(row)}</text>`).join('')}</g>`;
      }
      const clip = `layer-clip-${order + 1}`;
      return `<g ${attrs}><defs><clipPath id="${clip}"><rect x="${fmt(l.x)}" y="${fmt(l.y)}" width="${fmt(l.w)}" height="${fmt(l.h)}"/></clipPath></defs><image href="${escape(l.src ?? '')}" x="${fmt(l.x)}" y="${fmt(l.y)}" width="${fmt(l.w)}" height="${fmt(l.h)}" preserveAspectRatio="${l.type === 'logo' ? 'xMidYMid meet' : 'xMidYMid slice'}" clip-path="url(#${clip})"/></g>`;
    })
    .join('');
  return `<defs><clipPath id="canvas-clip"><rect width="1080" height="${height}"/></clipPath></defs><g clip-path="url(#canvas-clip)" font-family="${fam}">${body}</g>`;
}
/** 띄어쓰기 단위로 줄을 나눈다. 한 단어가 한 줄보다 길 때만 글자 단위로 자른다. */
function wrapWords(s: string, units: number): string[] {
  const unit = (t: string) =>
    Array.from(t).reduce((n, c) => n + (/[\x00-\x7f]/.test(c) ? 0.58 : 1), 0);
  const lines: string[] = [];
  for (const paragraph of s.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/ +/)) {
      const next = line ? line + ' ' + word : word;
      if (unit(next) <= units || !line) {
        line = next;
        continue;
      }
      lines.push(line);
      line = word;
    }
    for (const piece of unit(line) > units ? wrap(line, units) : [line]) lines.push(piece);
  }
  return lines;
}
/** 매거진 모양(@ai.trend.kr 참고): 첫 장은 꽉 찬 사진 표지, 나머지는 검은 바탕에 위쪽 사진 칸·번호·굵은 제목. */
function magazineArtwork(slide: Slide, draft: Draft, index: number) {
  const design = { ...defaultDesign, ...draft.design };
  const height = cardHeight(design.ratio);
  const cover = index === 0;
  const accent = /^#[\da-f]{6}$/i.test(draft.brief.accent) ? draft.brief.accent : '#205b4a';
  const yellow = '#ffd84d';
  const st = slide.style ?? {};
  const ls = st.letterSpacing ?? -1;
  const lh = st.lineHeight ?? 1.5;
  const fam = fontFamily(st.font ?? (design.font === 'sans' ? 'pretendard' : design.font));
  const x = st.align === 'center' ? 540 : st.align === 'right' ? 992 : 80;
  const anchor = st.align === 'center' ? 'middle' : st.align === 'right' ? 'end' : 'start';
  const em = st.emphasis ?? '';
  const spans = (line: string, mark: string) =>
    !em || !line.includes(em)
      ? escape(line)
      : line
          .split(em)
          .map(escape)
          .join(`<tspan fill="${mark}">${escape(em)}</tspan>`);
  const rows = (
    lines: string[],
    y: number,
    size: number,
    color: string,
    weight: number,
    lineHeight: number,
    mark: string,
    lastMark = false
  ) =>
    lines
      .map(
        (line, i) =>
          `<text x="${x}" y="${Math.round(y + i * size * lineHeight)}" text-anchor="${anchor}" letter-spacing="${ls}" fill="${lastMark && i === lines.length - 1 ? mark : color}" font-size="${Math.round(size)}" font-weight="${weight}">${spans(line, mark)}</text>`
      )
      .join('');
  const brand = escape(draft.brief.brand.toUpperCase());
  const fitAttr =
    st.imageFit === 'contain'
      ? 'xMidYMid meet'
      : `xMid${st.imagePosition === 'top' ? 'YMin' : st.imagePosition === 'bottom' ? 'YMax' : 'YMid'} slice`;
  const bright = st.imageBrightness && st.imageBrightness !== 1 ? st.imageBrightness : 0;
  const filter = bright
    ? `<filter id="bright"><feComponentTransfer><feFuncR type="linear" slope="${bright}"/><feFuncG type="linear" slope="${bright}"/><feFuncB type="linear" slope="${bright}"/></feComponentTransfer></filter>`
    : '';
  const photo = (y: number, h: number) =>
    slide.image
      ? `<image href="${escape(slide.image)}" x="0" y="${y}" width="1080" height="${h}" preserveAspectRatio="${fitAttr}"${bright ? ' filter="url(#bright)"' : ''}/>`
      : '';
  // 사진이 없을 때의 배경: 브랜드 색을 어둡게 깐 두 개의 빛 번짐. 입자(노이즈)는 PNG가 영상 한 장 한도(800KB)를 넘겨 넣지 않는다.
  const mood = `<radialGradient id="g1" cx=".85" cy=".1" r=".75"><stop offset="0" stop-color="${accent}" stop-opacity=".95"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient><radialGradient id="g2" cx=".1" cy=".75" r=".6"><stop offset="0" stop-color="${accent}" stop-opacity=".45"/><stop offset="1" stop-color="${accent}" stop-opacity="0"/></radialGradient>`;
  const moodLayer = (h: number) =>
    `<rect width="1080" height="${h}" fill="#0b0b0d"/><rect width="1080" height="${h}" fill="url(#g1)"/><rect width="1080" height="${h}" fill="url(#g2)"/>`;
  let headSize: number,
    head: string[],
    bodySize: number,
    body: string[],
    headY: number,
    bodyY: number,
    inner: string;
  const bottom = height - (cover ? 120 : 150);
  if (cover) {
    headSize = 96 * design.textScale;
    head = wrapWords(slide.headline, 900 / (headSize + ls));
    while (head.length > 3 && headSize > 56) {
      headSize -= 4;
      head = wrapWords(slide.headline, 900 / (headSize + ls));
    }
    bodySize = 34 * design.textScale;
    body = slide.body ? wrapWords(slide.body, 880 / (bodySize + ls)) : [];
    while (body.length > 3 && bodySize > 24) {
      bodySize -= 2;
      body = wrapWords(slide.body, 880 / (bodySize + ls));
    }
    const bodyH = body.length ? body.length * bodySize * lh + 44 : 0;
    headY = bottom - bodyH - (head.length - 1) * headSize * 1.18;
    bodyY = bottom - bodyH + 44 + bodySize;
    const tagY = headY - headSize - 70;
    const tag = 'CARD NEWS';
    const tagW = tag.length * 15 + 56;
    const tagX = anchor === 'middle' ? 540 - tagW / 2 : anchor === 'end' ? 992 - tagW : x;
    inner =
      `${slide.image ? photo(0, height) : moodLayer(height)}<rect width="1080" height="${height}" fill="url(#fadeTop)"/><rect width="1080" height="${height}" fill="url(#fadeBottom)"/>` +
      `<text x="540" y="96" text-anchor="middle" fill="#ffffff" font-size="24" font-weight="700" letter-spacing="7">${brand}</text>` +
      `<rect x="${tagX}" y="${tagY}" width="${tagW}" height="52" rx="26" fill="none" stroke="#ffffff" stroke-opacity=".85" stroke-width="2"/><text x="${tagX + tagW / 2}" y="${tagY + 35}" text-anchor="middle" fill="#ffffff" font-size="22" font-weight="700" letter-spacing="3">${tag}</text>` +
      rows(head, headY, headSize, '#ffffff', 700, 1.18, yellow, !em && head.length > 1) +
      rows(body, bodyY, bodySize, '#d9d9de', 400, lh, yellow);
  } else {
    const panelH = slide.image ? Math.round(height * (height > 1350 ? 0.5 : 0.46)) : 0;
    headSize = 76 * design.textScale;
    head = wrapWords(slide.headline, 900 / (headSize + ls));
    while (head.length > 3 && headSize > 44) {
      headSize -= 2;
      head = wrapWords(slide.headline, 900 / (headSize + ls));
    }
    bodySize = 40 * design.textScale;
    body = wrapWords(slide.body, 900 / (bodySize + ls));
    // 사진 없는 카드는 제목·본문 덩어리를 세로 가운데에 두어 아래가 비지 않게 한다.
    const headH = (head.length - 1) * headSize * 1.22,
      gap = 48,
      block = () => headSize + headH + gap + bodySize + (body.length - 1) * bodySize * lh;
    const minTop = slide.image ? panelH + 90 : 330;
    while (minTop + block() > bottom && bodySize > 24) {
      bodySize -= 2;
      body = wrapWords(slide.body, 900 / (bodySize + ls));
    }
    const top = slide.image ? minTop : Math.max(minTop, Math.round((height - block()) / 2 + 20));
    headY = top + headSize;
    bodyY = headY + headH + gap + bodySize;
    const num = String(index).padStart(2, '0');
    const badge = slide.image
      ? `<circle cx="${anchor === 'middle' ? 540 : anchor === 'end' ? 964 : 108}" cy="${panelH}" r="28" fill="${yellow}"/><text x="${anchor === 'middle' ? 540 : anchor === 'end' ? 964 : 108}" y="${panelH + 10}" text-anchor="middle" fill="#0b0b0d" font-size="26" font-weight="700">${num}</text>`
      : `<text x="${anchor === 'end' ? 1000 : anchor === 'middle' ? 540 : 64}" y="${top - 50}" text-anchor="${anchor}" fill="#ffffff" fill-opacity=".09" font-size="240" font-weight="700" letter-spacing="-8">${num}</text>`;
    inner =
      `<rect width="1080" height="${height}" fill="${design.background ?? '#0b0b0d'}"/>${slide.image ? `${photo(0, panelH)}<rect width="1080" height="${panelH}" fill="url(#fadePanel)"/>` : ''}${badge}` +
      rows(head, headY, headSize, design.textColor ?? '#ffffff', 700, 1.22, yellow) +
      rows(body, bodyY, bodySize, '#a9a9b2', 400, lh, yellow) +
      `<text x="80" y="${height - 70}" fill="#6d6d76" font-size="22" font-weight="700" letter-spacing="2">${String(index + 1).padStart(2, '0')} / ${String(draft.slides.length).padStart(2, '0')}</text><text x="1000" y="${height - 70}" text-anchor="end" fill="#ffffff" fill-opacity=".75" font-size="22" font-weight="700" letter-spacing="6">${brand}</text>`;
  }
  const overflow = bodyY + (body.length - 1) * bodySize * lh > height - 60;
  const defs = `<defs>${mood}${filter}<linearGradient id="fadeTop" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".22" stop-color="#000" stop-opacity="0"/></linearGradient><linearGradient id="fadeBottom" x1="0" y1="0" x2="0" y2="1"><stop offset=".35" stop-color="#000" stop-opacity="0"/><stop offset=".72" stop-color="#000" stop-opacity=".72"/><stop offset="1" stop-color="#000" stop-opacity=".94"/></linearGradient><linearGradient id="fadePanel" x1="0" y1="0" x2="0" y2="1"><stop offset=".6" stop-color="#0b0b0d" stop-opacity="0"/><stop offset="1" stop-color="#0b0b0d" stop-opacity="1"/></linearGradient></defs>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="${height}" viewBox="0 0 1080 ${height}">${defs}<g font-family="${fam}">${inner}</g>${layersSvg(slide.layers, height, fam)}</svg>`;
  const regions = {
    headline: {
      x: 80,
      y: headY - headSize,
      w: 920,
      h: Math.max(headSize, head.length * headSize * 1.2),
    },
    body: {
      x: 80,
      y: bodyY - bodySize,
      w: 920,
      h: Math.max(bodySize, body.length * bodySize * lh),
    },
  };
  return {
    svg,
    overflow,
    regions,
    height,
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  };
}
/** 사진 표지형(유비 10/30, 레퍼런스 fashion_platform·ekke·the_edit): 모든 장이 사진 꽉 채움 + 아래 그라데이션, 아래 1/3에 말머리·짧은 제목(·본문). 장 번호 없음. */
function reelArtwork(slide: Slide, draft: Draft, index: number) {
  const design = { ...defaultDesign, ...draft.design };
  const height = cardHeight(design.ratio);
  const cover = index === 0;
  const yellow = '#FFE14D';
  const st = slide.style ?? {};
  const ls = st.letterSpacing ?? -1;
  const lh = st.lineHeight ?? 1.45;
  const fam = fontFamily(st.font ?? (design.font === 'sans' ? 'pretendard' : design.font));
  const x = st.align === 'center' ? 540 : st.align === 'right' ? 1008 : 72;
  const anchor = st.align === 'center' ? 'middle' : st.align === 'right' ? 'end' : 'start';
  const em = st.emphasis ?? '';
  const width = 936;
  const spans = (line: string) =>
    !em || !line.includes(em)
      ? escape(line)
      : line
          .split(em)
          .map(escape)
          .join(`<tspan fill="${yellow}">${escape(em)}</tspan>`);
  const rows = (
    lines: string[],
    y: number,
    size: number,
    color: string,
    weight: number,
    lineHeight: number,
    opacity = 1
  ) =>
    lines
      .map(
        (line, i) =>
          `<text x="${x}" y="${Math.round(y + i * size * lineHeight)}" text-anchor="${anchor}" letter-spacing="${ls}" fill="${color}"${opacity < 1 ? ` fill-opacity="${opacity}"` : ''} font-size="${Math.round(size)}" font-weight="${weight}">${spans(line)}</text>`
      )
      .join('');
  const fitAttr =
    st.imageFit === 'contain'
      ? 'xMidYMid meet'
      : `xMid${st.imagePosition === 'top' ? 'YMin' : st.imagePosition === 'bottom' ? 'YMax' : 'YMid'} slice`;
  const bright = st.imageBrightness && st.imageBrightness !== 1 ? st.imageBrightness : 0;
  const filter = bright
    ? `<filter id="bright"><feComponentTransfer><feFuncR type="linear" slope="${bright}"/><feFuncG type="linear" slope="${bright}"/><feFuncB type="linear" slope="${bright}"/></feComponentTransfer></filter>`
    : '';
  const back = slide.image
    ? `<rect width="1080" height="${height}" fill="#000000"/><image href="${escape(slide.image)}" x="0" y="0" width="1080" height="${height}" preserveAspectRatio="${fitAttr}"${bright ? ' filter="url(#bright)"' : ''}/>`
    : `<rect width="1080" height="${height}" fill="#1c1c1f"/>`;
  const fit = (text: string, start: number, min: number, maxLines: number, step: number) => {
    let size = start * design.textScale,
      lines = text ? wrapWords(text, width / (size + ls)) : [];
    while (lines.length > maxLines && size > min) {
      size -= step;
      lines = wrapWords(text, width / (size + ls));
    }
    return { size, lines };
  };
  const head = fit(slide.headline, cover ? 96 : 70, cover ? 52 : 42, 3, 2),
    body = fit(slide.body, cover ? 34 : 38, 24, 3, 2);
  const kickSize = (cover ? 34 : 30) * design.textScale,
    kicker = slide.kicker ? wrap(slide.kicker, width / (kickSize + ls)).slice(0, 1) : [];
  // 아래에서부터 쌓는다: 본문 → 제목 → 말머리.
  const bottom = height - (cover ? 120 : 110);
  const bodyH = body.lines.length ? (body.lines.length - 1) * body.size * lh + body.size : 0,
    headH = head.lines.length ? (head.lines.length - 1) * head.size * 1.2 + head.size : 0;
  const bodyY = bottom - bodyH + body.size,
    headY = bottom - bodyH - (bodyH ? 30 : 0) - headH + head.size,
    kickY = headY - head.size - 22;
  const top = kicker.length ? kickY - kickSize : headY - head.size;
  const inner =
    back +
    `<rect width="1080" height="${height}" fill="url(#reelShade)"/>` +
    rows(kicker, kickY, kickSize, '#ffffff', 700, 1.3, 0.78) +
    rows(head.lines, headY, head.size, '#ffffff', 800, 1.2) +
    rows(body.lines, bodyY, body.size, '#e9e9ee', 500, lh) +
    `<text x="1008" y="${height - 48}" text-anchor="end" fill="#ffffff" fill-opacity=".6" font-size="22" font-weight="700" letter-spacing="1">${escape(draft.brief.brand)}</text>`;
  const shadeTop = Math.max(0.2, Math.min(0.5, (top - 120) / height));
  const defs = `<defs>${filter}<linearGradient id="reelShade" x1="0" y1="0" x2="0" y2="1"><stop offset="${shadeTop.toFixed(2)}" stop-color="#000" stop-opacity="0"/><stop offset="${Math.min(0.85, shadeTop + 0.3).toFixed(2)}" stop-color="#000" stop-opacity=".62"/><stop offset="1" stop-color="#000" stop-opacity=".86"/></linearGradient></defs>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="${height}" viewBox="0 0 1080 ${height}">${defs}<g font-family="${fam}">${inner}</g>${layersSvg(slide.layers, height, fam)}</svg>`;
  const overflow = top < 80;
  const regions = {
    headline: { x: 72, y: headY - head.size, w: width, h: Math.max(head.size, headH) },
    body: { x: 72, y: bodyY - body.size, w: width, h: Math.max(body.size, bodyH) },
  };
  return {
    svg,
    overflow,
    regions,
    height,
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  };
}
export function artwork(slide: Slide, draft: Draft, index: number) {
  if (draft.design?.template === 'reel') return reelArtwork(slide, draft, index);
  if (draft.design?.template === 'magazine') return magazineArtwork(slide, draft, index);
  const design = { ...defaultDesign, ...draft.design };
  const height = cardHeight(design.ratio);
  const photoHeight = height <= 1080 ? 220 : 340;
  const bottom = height - 160;
  const cover = design.template === 'bold' || (index === 0 && design.template !== 'minimal');
  const accent = /^#[\da-f]{6}$/i.test(draft.brief.accent) ? draft.brief.accent : '#205b4a';
  const st = slide.style ?? {};
  const ls = st.letterSpacing ?? 0;
  const lh = st.lineHeight ?? 1.55;
  const x = st.align === 'center' ? 540 : st.align === 'right' ? 992 : 88;
  const anchor = st.align === 'center' ? 'middle' : st.align === 'right' ? 'end' : 'start';
  // Letter spacing widens every character, so the wrap width shrinks by the same amount per character.
  let titleSize = (cover ? 88 : 72) * design.textScale;
  let title = wrap(slide.headline, 890 / (titleSize + ls));
  while (title.length > 4 && titleSize > 42) {
    titleSize -= 2;
    title = wrap(slide.headline, 890 / (titleSize + ls));
  }
  const titleEnd = 230 + title.length * titleSize * 1.28;
  const imageY = titleEnd + 30;
  const bodyY = slide.image ? imageY + photoHeight + 45 : titleEnd + 85;
  let bodySize = 44 * design.textScale;
  let lines = wrap(slide.body, 875 / (bodySize + ls));
  while (bodyY + lines.length * bodySize * lh > bottom - 20 && bodySize > 26) {
    bodySize -= 2;
    lines = wrap(slide.body, 875 / (bodySize + ls));
  }
  const overflow = bodyY + lines.length * bodySize * lh > bottom;
  const fg = cover ? '#ffffff' : (design.textColor ?? '#193b32');
  const muted = cover ? '#dbebe3' : '#53665c';
  const mark = cover ? '#eab895' : accent;
  const em = st.emphasis ?? '';
  // Emphasis colours every occurrence of the chosen phrase inside a wrapped line; a phrase split across two lines is not joined.
  const spans = (line: string) => {
    if (!em || !line.includes(em)) return escape(line);
    return line
      .split(em)
      .map(escape)
      .join(`<tspan fill="${mark}" font-weight="800">${escape(em)}</tspan>`);
  };
  const text = (
    rows: string[],
    y: number,
    size: number,
    color: string,
    weight: number,
    lineHeight: number
  ) =>
    rows
      .map(
        (line, i) =>
          `<text x="${x}" y="${y + i * size * lineHeight}" text-anchor="${anchor}" letter-spacing="${ls}" fill="${color}" font-size="${size}" font-weight="${weight}">${spans(line)}</text>`
      )
      .join('');
  const fitAttr =
    st.imageFit === 'contain'
      ? 'xMidYMid meet'
      : `xMid${st.imagePosition === 'top' ? 'YMin' : st.imagePosition === 'bottom' ? 'YMax' : 'YMid'} slice`;
  const bright = st.imageBrightness && st.imageBrightness !== 1 ? st.imageBrightness : 0;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1080" height="${height}" viewBox="0 0 1080 ${height}"><rect width="1080" height="${height}" fill="${cover ? accent : (design.background ?? '#f7f5ef')}"/><circle cx="1040" cy="70" r="250" fill="${cover ? '#fff' : accent}" opacity=".07"/><g font-family="${fontFamily(st.font ?? design.font)}"><text x="88" y="106" fill="${muted}" font-size="27" letter-spacing="2">${escape(draft.brief.brand)}</text><rect x="88" y="154" width="58" height="6" rx="3" fill="${cover ? '#eab895' : accent}"/>${text(title, 230, titleSize, fg, 700, 1.28)}${slide.image ? `<defs><clipPath id="photo"><rect x="88" y="${imageY}" width="904" height="${photoHeight}" rx="20"/></clipPath>${bright ? `<filter id="bright"><feComponentTransfer><feFuncR type="linear" slope="${bright}"/><feFuncG type="linear" slope="${bright}"/><feFuncB type="linear" slope="${bright}"/></feComponentTransfer></filter>` : ''}</defs>${st.imageFit === 'contain' ? `<rect x="88" y="${imageY}" width="904" height="${photoHeight}" rx="20" fill="${cover ? '#ffffff22' : '#e9e6dc'}"/>` : ''}<image href="${escape(slide.image)}" x="88" y="${imageY}" width="904" height="${photoHeight}" preserveAspectRatio="${fitAttr}" clip-path="url(#photo)"${bright ? ' filter="url(#bright)"' : ''}/>` : ''}${text(lines, bodyY, bodySize, muted, 400, lh)}<line x1="88" y1="${height - 120}" x2="992" y2="${height - 120}" stroke="${muted}" opacity=".25"/><text x="88" y="${height - 70}" fill="${muted}" font-size="23">${escape(draft.brief.brand)}</text><text x="992" y="${height - 70}" text-anchor="end" fill="${muted}" font-size="23">${String(index + 1).padStart(2, '0')} / ${String(draft.slides.length).padStart(2, '0')}</text></g>${layersSvg(slide.layers, height, design.font === 'serif' ? 'Georgia, AppleMyungjo, Batang, serif' : 'Arial, Apple SD Gothic Neo, Malgun Gothic, sans-serif')}</svg>`;
  // D63: where the template title and body sit, so a click on the card can focus the matching input.
  const headlineBox = {
    x: 88,
    y: 230 - titleSize,
    w: 904,
    h: Math.max(titleSize, title.length * titleSize * 1.28),
  };
  const regions = {
    headline: headlineBox,
    body: {
      x: 88,
      y: bodyY - bodySize,
      w: 904,
      h: Math.max(bodySize, lines.length * bodySize * lh),
    },
  };
  return {
    svg,
    overflow,
    regions,
    height,
    url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  };
}
export async function png(source: string): Promise<Uint8Array> {
  await assertBrowserRenderImages([source]);
  // D04: the PNG uses the same bundled font files the preview shows.
  const svg = await embedCardFonts(source);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('이미지 내보내기를 지원하지 않는 브라우저입니다.');
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        b => (b ? resolve(b) : reject(new Error('PNG 변환에 실패했습니다.'))),
        'image/png'
      )
    );
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}
