// 정보 전달 영상의 판(board) 그리기(유비 10/27, 레퍼런스 메이커 에반): 어두운 바탕 위 흰 판(점 격자), 판 위 화면 요소, 검은 둥근 자막 상자.
// 요소는 부분(part)마다 따로 그린다. 뷰어와 렌더가 부분마다 다른 때 나타나게(스태거·슬라이드인) 움직이므로, 부분은 자기 크기의 SVG와 화면 속 자리(px)를 가진다.
// 글자는 번들 글꼴 윤곽선으로 그린다(뷰어 화면 = MP4 화면). 설계: docs/superpowers/specs/2026-10-27-info-video-components-design.md 4절.
import { textSvg, layoutText, type FontId } from './text-outline';
import { frameSize } from './scene-frame';
import { parseCount } from '@/features/video/utils/motion';
import {
  boardVisual,
  type SceneVisual,
  type Tone,
  type Enter,
} from '@/features/video/utils/visual';
export { boardVisual, exitsIntoSame } from '@/features/video/utils/visual';
import type { VideoDoc, VideoScene } from '@/features/video/utils/scene-doc';

export const BOARD_COLORS = {
  bg: '#0b0b0d',
  board: '#ffffff',
  dot: '#dfe3e8',
  ink: '#111418',
  muted: '#6b7280',
  line: '#c9ced6',
  track: '#e5e7eb',
  onInk: '#ffffff',
  onInkMuted: '#aab2bd',
  highlight: '#ffd84d',
  white: '#ffffff',
} as const;
const C = BOARD_COLORS;
/** 요소 색 이름 → 색(레퍼런스 모션 영상의 쨍한 색). */
const TONE: Record<Exclude<Tone, 'accent'>, string> = {
  ink: '#111418',
  white: '#ffffff',
  yellow: '#FFE14D',
  mint: '#22D3A6',
  blue: '#4C8DFF',
  purple: '#7C5CFF',
  pink: '#FF4D8D',
  red: '#FF4D4D',
};
export const toneColor = (t: Tone | undefined, accent: string, fallback: string) =>
  !t ? fallback : t === 'accent' ? accent : TONE[t];
/** 바탕 밝기에 따라 글자색(검정/흰). */
export function onColor(hex: string) {
  const n = parseInt(hex.slice(1), 16),
    r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? C.ink : C.white;
}
/** 흰 판 없이 바탕색 위에 바로 그리는 요소(큰 글자·타일·진행 막대·큰 숫자). 다른 요소는 바탕색 위에 흰 판을 둔다. */
export const drawsOnColor = (v: SceneVisual | undefined) =>
  !!v &&
  (v.kind === 'headline' ||
    v.kind === 'tiles' ||
    v.kind === 'progress' ||
    (v.kind === 'number' && !!v.big));

export interface VisualPart {
  id: string;
  svg: string;
  /** 화면(프레임) 속 자리와 크기(px). */ x: number;
  y: number;
  w: number;
  h: number;
  /** 같은 요소 안에서 몇 번째 부분인지(스태거 순서)와 모두 몇 개인지. */ index: number;
  count: number;
  role: 'static' | 'count' | 'marquee';
  /** 카운트업 부분의 최종값(예: '27.6%'). */ countValue?: string;
  /** 이 부분에 쓴 가장 작은 글자 크기(px). 글자가 없으면 최소 글자 크기. */ fontPx: number;
  /** 이 부분만의 늦춤(초, ✓는 카드가 다 나온 뒤)과 등장 덮어쓰기(진행 막대 이름은 서서히, 막대는 차오름). */ delay?: number;
  enter?: Enter;
  /** 차오름 기준(왼쪽에서 오른쪽으로). */ anchor?: 'left';
}
type Rect = { x: number; y: number; w: number; h: number };

const R = (n: number) => Math.round(n * 10) / 10;
const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w)}" height="${Math.round(h)}" viewBox="0 0 ${Math.round(w)} ${Math.round(h)}">${body}</svg>`;
const wide = (doc: Pick<VideoDoc, 'ratio'>) => {
  const { width, height } = frameSize(doc.ratio);
  return width > height;
};

/** 판 자리. 세로(9:16)는 위 고정 제목 아래부터 화면 55%까지(자막이 위 65% 안에 들어가게), 자막을 입히지 않으면 65%까지. */
export function boardRect(doc: Pick<VideoDoc, 'ratio'> & { burnCaptions?: false }): Rect {
  const { width: W, height: H } = frameSize(doc.ratio);
  // 자막을 입히지 않으면 자막 자리가 필요 없으므로 세로 판을 앱 버튼이 가리는 아래 35% 바로 위(65%)까지 넓힌다.
  const r =
    doc.ratio === '16:9'
      ? { x: W * 0.05, y: H * 0.06, w: W * 0.9, h: H * 0.7 }
      : doc.ratio === '9:16'
        ? {
            x: W * 0.06,
            y: H * 0.17,
            w: W * 0.88,
            h: H * (doc.burnCaptions === false ? 0.48 : 0.38),
          }
        : { x: W * 0.06, y: H * 0.08, w: W * 0.88, h: H * 0.62 };
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
}
/** 최소 글자 크기: 16:9는 판 높이의 4%, 그 밖은 화면 폭의 4.5%. */
export function minFontPx(doc: Pick<VideoDoc, 'ratio'> & { burnCaptions?: false }) {
  const { width: W } = frameSize(doc.ratio);
  return doc.ratio === '16:9' ? boardRect(doc).h * 0.04 : W * 0.045;
}

type T = { font: FontId; min: number };
/** maxLines 줄 안에 들어가는 가장 큰 크기(start부터 줄여 가되 min 아래로는 내리지 않는다). */
function fit(
  text: string,
  maxWidth: number,
  start: number,
  t: T,
  weight: 400 | 700 = 700,
  maxLines = 1
) {
  let size = Math.max(t.min, start);
  while (size > t.min) {
    if (layoutText(text, { font: t.font, weight, size, maxWidth }).lines.length <= maxLines) break;
    size = Math.max(t.min, size - 2);
  }
  return size;
}
function write(
  text: string,
  t: T,
  o: {
    x: number;
    y: number;
    size: number;
    maxWidth: number;
    color: string;
    weight?: 400 | 700;
    align?: 'left' | 'center' | 'right';
    highlight?: { words: string[]; color: string };
  }
) {
  const weight = o.weight ?? 700;
  return {
    svg: textSvg(text, {
      font: t.font,
      weight,
      size: o.size,
      maxWidth: o.maxWidth,
      x: o.x,
      y: o.y,
      align: o.align ?? 'center',
      color: o.color,
      lineHeight: 1.25,
      ...(o.highlight ? { highlight: o.highlight } : {}),
    }),
    height: layoutText(text, {
      font: t.font,
      weight,
      size: o.size,
      maxWidth: o.maxWidth,
      lineHeight: 1.25,
    }).height,
  };
}
const pill = (w: number, h: number, fill: string) =>
  `<rect x="0" y="0" width="${R(w)}" height="${R(h)}" rx="${R(h / 2)}" fill="${fill}"/>`;

/** 판 배경: 어두운 바탕, 둥근 흰 판, 옅은 점 격자. 장면 바탕색이 있으면 화면 전체를 그 색으로(옅은 격자), 큰 글자·타일·진행 막대는 흰 판 없이. */
export function boardBackgroundSvg(
  doc: Pick<VideoDoc, 'ratio'> & { burnCaptions?: false },
  scene?: Pick<VideoScene, 'boardBg' | 'visual' | 'image'>
) {
  const { width: W, height: H } = frameSize(doc.ratio),
    r = boardRect(doc),
    rx = Math.round(Math.min(W, H) * 0.03),
    step = Math.round(Math.min(W, H) * 0.026);
  if (scene?.boardBg) {
    const bg = scene.boardBg,
      line = onColor(bg) === C.ink ? 'rgba(17,20,24,.07)' : 'rgba(255,255,255,.06)',
      g = step * 3;
    return svg(
      W,
      H,
      `<defs><pattern id="grid" width="${g}" height="${g}" patternUnits="userSpaceOnUse"><path d="M ${g} 0 L 0 0 0 ${g}" fill="none" stroke="${line}" stroke-width="2"/></pattern></defs>` +
        `<rect width="${W}" height="${H}" fill="${bg}"/><rect width="${W}" height="${H}" fill="url(#grid)"/>` +
        (drawsOnColor(boardVisual(scene))
          ? ''
          : `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${rx}" fill="${C.board}"/>`)
    );
  }
  return svg(
    W,
    H,
    `<defs><pattern id="dots" width="${step}" height="${step}" patternUnits="userSpaceOnUse"><circle cx="${step / 2}" cy="${step / 2}" r="${R(step * 0.06 + 0.8)}" fill="${C.dot}"/></pattern></defs>` +
      `<rect width="${W}" height="${H}" fill="${C.bg}"/><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${rx}" fill="${C.board}"/><rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="${rx}" fill="url(#dots)"/>`
  );
}

/** 판 아래 검은 둥근 자막 상자(흰 굵은 글씨, 핵심어 노랑). 세로 화면은 위 65% 안. */
export function boardCaptionSvg(text: string, doc: VideoDoc, keywords: string[]) {
  const { width: W, height: H } = frameSize(doc.ratio),
    r = boardRect(doc),
    t: T = { font: doc.font, min: minFontPx(doc) };
  const size = Math.max(t.min, doc.ratio === '16:9' ? H * 0.04 : W * 0.045),
    maxWidth = W * 0.8,
    padX = size * 0.7,
    padY = size * 0.35;
  const lay = layoutText(text, { font: t.font, weight: 700, size, maxWidth, lineHeight: 1.25 }),
    tw = Math.max(...lay.lines.map(l => l.width), size),
    bw = tw + padX * 2,
    bh = lay.height + padY * 2;
  const below = r.y + r.h,
    cy = doc.captionPos
      ? doc.captionPos.y * H
      : doc.ratio === '9:16'
        ? H * 0.6
        : below + (H - below) / 2,
    cx = doc.captionPos ? doc.captionPos.x * W : W / 2;
  const x = Math.max(0, cx - bw / 2),
    y = Math.max(0, cy - bh / 2);
  return svg(
    W,
    H,
    `<rect x="${R(x)}" y="${R(y)}" width="${R(bw)}" height="${R(bh)}" rx="${R(Math.min(bh / 2, size * 0.9))}" fill="${C.ink}"/>` +
      write(text, t, {
        x: cx,
        y: y + padY,
        size,
        maxWidth,
        color: C.onInk,
        highlight: keywords.length ? { words: keywords, color: C.highlight } : undefined,
      }).svg
  );
}

/** 요소를 부분들로 그린다. 요소가 없거나 사진인데 사진이 없으면 빈 목록. */
/** countText: 숫자 게이지를 이 값(카운트업 단계)으로 그린다. 크기·자리는 최종값 기준 그대로. */
export function visualParts(scene: VideoScene, doc: VideoDoc, countText?: string): VisualPart[] {
  const v = boardVisual(scene);
  if (!v) return [];
  const r = boardRect(doc),
    t: T = { font: scene.font ?? doc.font, min: minFontPx(doc) },
    id = (k: number) => `${scene.id}-v${k}`,
    h = wide(doc),
    accent = doc.accent;
  const part = (
    k: number,
    count: number,
    rect: Rect,
    body: string,
    fontPx: number,
    extra: Partial<VisualPart> = {}
  ): VisualPart => ({
    id: id(k),
    svg: svg(rect.w, rect.h, body),
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.w),
    h: Math.round(rect.h),
    index: k,
    count,
    role: 'static',
    fontPx,
    ...extra,
  });
  switch (v.kind) {
    case 'number':
      return [numberPart(v, countText)];
    case 'headline': {
      // 줄마다 부분 하나(통통 튀며 차례로). 글자는 판 폭에 맞춰 최대한 크게, 알약 글은 위나 아래.
      const fg = scene.boardBg ? onColor(scene.boardBg) : C.ink,
        n = v.lines.length,
        gap = r.h * 0.03,
        pillS = Math.max(t.min, r.h * 0.05);
      const sizes = v.lines.map(l =>
        fit(l.text, r.w * 0.92, Math.min((r.h * 0.8) / n, r.w * 0.26), t, 700, 1)
      );
      const lineH = sizes.map(s => s * 1.2),
        pillH = v.pill ? pillS * 1.9 : 0,
        total = lineH.reduce((a, b) => a + b, 0) + gap * (n - 1) + (v.pill ? pillH + gap : 0);
      let y = r.y + (r.h - total) / 2;
      const parts: VisualPart[] = [],
        count = n + (v.pill ? 1 : 0);
      let k = 0;
      const addPill = () => {
        const pw =
            layoutText(v.pill!, { font: t.font, weight: 700, size: pillS, maxWidth: r.w }).lines[0]
              .width +
            pillS * 1.6,
          pt = v.pillTone ? toneColor(v.pillTone, accent, C.ink) : fg === C.ink ? C.ink : C.white,
          pc = onColor(pt);
        parts.push(
          part(
            k,
            count,
            { x: r.x + (r.w - pw) / 2, y, w: pw, h: pillH },
            pill(pw, pillH, pt) +
              write(v.pill!, t, {
                x: pw / 2,
                y: (pillH - pillS * 1.25) / 2,
                size: pillS,
                maxWidth: pw,
                color: pc,
              }).svg,
            pillS
          )
        );
        k++;
        y += pillH + gap;
      };
      if (v.pill && v.pillPos === 'above') addPill();
      v.lines.forEach((l, i) => {
        const s = sizes[i];
        parts.push(
          part(
            k,
            count,
            { x: r.x, y, w: r.w, h: lineH[i] },
            write(l.text, t, {
              x: r.w / 2,
              y: (lineH[i] - s * 1.25) / 2,
              size: s,
              maxWidth: r.w * 0.96,
              color: toneColor(l.tone, accent, fg),
            }).svg,
            s
          )
        );
        k++;
        y += lineH[i] + gap;
      });
      if (v.pill && v.pillPos !== 'above') addPill();
      return parts;
    }
    case 'tiles': {
      // 2열(5~6장은 3열) 격자. 카드가 차례로 튀어나온 뒤 ✓·✗가 하나씩 붙는다.
      const n = v.items.length,
        cols = n > 4 ? 3 : 2,
        rows = Math.ceil(n / cols),
        gap = r.w * 0.03,
        tw = (r.w - gap * (cols - 1)) / cols,
        th = Math.min((r.h - gap * (rows - 1)) / rows, tw * 0.78);
      const y0 = r.y + (r.h - (th * rows + gap * (rows - 1))) / 2,
        palette: Tone[] = ['yellow', 'mint', 'blue', 'purple', 'pink', 'red'];
      const parts: VisualPart[] = [],
        markD = t.min * 1.5;
      let marks = 0;
      v.items.forEach((it, k) => {
        const x = r.x + (k % cols) * (tw + gap),
          y = y0 + Math.floor(k / cols) * (th + gap),
          bg = toneColor(it.tone ?? palette[k % palette.length], accent, C.ink),
          fg = onColor(bg);
        const bs = fit(it.big, tw * 0.84, th * 0.3, t),
          ss = t.min;
        parts.push(
          part(
            k,
            n,
            { x, y, w: tw, h: th },
            `<rect x="0" y="0" width="${R(tw)}" height="${R(th)}" rx="${R(tw * 0.08)}" fill="${bg}"/>` +
              (it.small
                ? write(it.small, t, {
                    x: tw / 2,
                    y: th * 0.5 - bs * 0.62 - ss * 1.35,
                    size: ss,
                    maxWidth: tw * 0.84,
                    color: fg,
                    weight: 400,
                  }).svg
                : '') +
              write(it.big, t, {
                x: tw / 2,
                y: th * 0.5 - bs * 0.62 + (it.small ? ss * 0.35 : 0),
                size: bs,
                maxWidth: tw * 0.84,
                color: fg,
              }).svg,
            Math.min(bs, it.small ? ss : bs)
          )
        );
      });
      v.items.forEach((it, k) => {
        if (!it.mark) return;
        const x = r.x + (k % cols) * (tw + gap) + tw - markD * 0.8,
          y = y0 + Math.floor(k / cols) * (th + gap) - markD * 0.2,
          ok = it.mark === 'ok',
          c = ok ? C.ink : '#E5484D';
        const icon = ok
          ? `<path d="M ${R(markD * 0.28)} ${R(markD * 0.52)} L ${R(markD * 0.44)} ${R(markD * 0.68)} L ${R(markD * 0.74)} ${R(markD * 0.34)}" fill="none" stroke="${C.white}" stroke-width="${R(markD * 0.1)}" stroke-linecap="round" stroke-linejoin="round"/>`
          : `<path d="M ${R(markD * 0.33)} ${R(markD * 0.33)} L ${R(markD * 0.67)} ${R(markD * 0.67)} M ${R(markD * 0.67)} ${R(markD * 0.33)} L ${R(markD * 0.33)} ${R(markD * 0.67)}" stroke="${C.white}" stroke-width="${R(markD * 0.1)}" stroke-linecap="round"/>`;
        parts.push(
          part(
            n + marks,
            n,
            { x, y, w: markD, h: markD },
            `<circle cx="${R(markD / 2)}" cy="${R(markD / 2)}" r="${R(markD / 2 - 2)}" fill="${c}" stroke="${C.white}" stroke-width="3"/>` +
              icon,
            t.min,
            { enter: 'pop', delay: Math.round((0.15 * (n - 1) + 0.5 + 0.25 * marks) * 100) / 100 }
          )
        );
        marks++;
      });
      return parts;
    }
    case 'progress': {
      // 줄마다: 꼬리표 알약 + 이름(서서히) / 그 아래 막대 자리와 차오르는 막대(왼쪽부터).
      const fg = scene.boardBg ? onColor(scene.boardBg) : C.ink,
        n = v.items.length,
        rowH = Math.min((r.h * 0.9) / n, t.min * 4.2),
        y0 = r.y + (r.h - rowH * n) / 2,
        bh = Math.max(10, t.min * 0.42),
        palette: Tone[] = ['yellow', 'pink', 'mint', 'blue'];
      const track = fg === C.ink ? 'rgba(17,20,24,.12)' : 'rgba(255,255,255,.14)',
        parts: VisualPart[] = [];
      v.items.forEach((it, k) => {
        const y = y0 + k * rowH,
          col = toneColor(palette[k % palette.length], accent, C.ink),
          s = t.min,
          tagW = it.tag
            ? layoutText(it.tag, { font: t.font, weight: 700, size: s * 0.9, maxWidth: r.w })
                .lines[0].width +
              s * 0.9
            : 0;
        const head =
          (it.tag
            ? `<rect x="0" y="0" width="${R(tagW)}" height="${R(s * 1.35)}" rx="${R(s * 0.25)}" fill="${col}"/>` +
              write(it.tag, t, {
                x: tagW / 2,
                y: s * 0.1,
                size: s * 0.9,
                maxWidth: tagW,
                color: onColor(col),
              }).svg
            : '') +
          write(it.label, t, {
            x: tagW + (it.tag ? s * 0.5 : 0),
            y: s * 0.05,
            size: s,
            maxWidth: r.w - tagW,
            color: fg,
            align: 'left',
          }).svg +
          `<rect x="0" y="${R(s * 1.9)}" width="${R(r.w)}" height="${R(bh)}" rx="${R(bh / 2)}" fill="${track}"/>`;
        parts.push(part(k, n, { x: r.x, y, w: r.w, h: s * 1.9 + bh }, head, s, { enter: 'fade' }));
        const fw = Math.max(bh, r.w * it.value);
        parts.push(
          part(
            k,
            n,
            { x: r.x, y: y + s * 1.9, w: fw, h: bh },
            `<rect x="0" y="0" width="${R(fw)}" height="${R(bh)}" rx="${R(bh / 2)}" fill="${col}"/>`,
            s,
            { anchor: 'left', delay: 0.15 }
          )
        );
      });
      return parts;
    }
    case 'flow': {
      const n = v.steps.length,
        pad = (h ? r.w : r.h) * (h ? 0.06 : 0.03),
        gap = (h ? r.w : r.h) * (h ? 0.04 : 0.025);
      return v.steps.map((s, k) => {
        const boxW = h ? (r.w - pad * 2 - gap * (n - 1)) / n : r.w * 0.92,
          boxH = h ? Math.min(r.h * 0.42, boxW * 0.62) : (r.h - pad * 2 - gap * (n - 1)) / n;
        const x = h ? r.x + pad + k * (boxW + gap) : r.x + (r.w - boxW) / 2,
          y = h ? r.y + (r.h - boxH) / 2 : r.y + pad + k * (boxH + gap),
          last = k === n - 1,
          next = v.steps[k + 1];
        const fill = s.pending ? C.board : C.ink,
          fg = s.pending ? C.ink : C.onInk,
          sub = s.pending ? C.muted : C.onInkMuted;
        const box = `<rect x="1.5" y="1.5" width="${R(boxW - 3)}" height="${R(boxH - 3)}" rx="${R(Math.min(boxW, boxH) * 0.14)}" fill="${fill}"${s.pending ? ` stroke="${C.ink}" stroke-width="3" stroke-dasharray="10 8"` : ''}/>`;
        const link = last
          ? ''
          : h
            ? `<line x1="${R(boxW)}" y1="${R(boxH / 2)}" x2="${R(boxW + gap)}" y2="${R(boxH / 2)}" stroke="${C.line}" stroke-width="3"${next?.pending ? ' stroke-dasharray="8 6"' : ''}/>`
            : `<line x1="${R(boxW / 2)}" y1="${R(boxH)}" x2="${R(boxW / 2)}" y2="${R(boxH + gap)}" stroke="${C.line}" stroke-width="3"${next?.pending ? ' stroke-dasharray="8 6"' : ''}/>`;
        let body = '',
          min = Infinity;
        if (h) {
          const ts = fit(s.title, boxW * 0.84, boxH * 0.24, t, 700, 2),
            ns = t.min;
          min = Math.min(ts, s.note ? ns : ts);
          const title = write(s.title, t, {
              x: boxW / 2,
              y: 0,
              size: ts,
              maxWidth: boxW * 0.84,
              color: fg,
            }),
            noteH = s.note ? ns * 1.25 : 0,
            top = (boxH - title.height - (s.note ? noteH + ts * 0.25 : 0)) / 2;
          body =
            write(s.title, t, { x: boxW / 2, y: top, size: ts, maxWidth: boxW * 0.84, color: fg })
              .svg +
            (s.note
              ? write(s.note, t, {
                  x: boxW / 2,
                  y: top + title.height + ts * 0.25,
                  size: ns,
                  maxWidth: boxW * 0.84,
                  color: sub,
                  weight: 400,
                }).svg
              : '');
        } else {
          const ts = fit(s.title, boxW * 0.56, boxH * 0.42, t),
            ns = t.min;
          min = Math.min(ts, s.note ? ns : ts);
          const cy = (boxH - ts * 1.25) / 2;
          body =
            write(s.title, t, {
              x: boxW * 0.06,
              y: cy,
              size: ts,
              maxWidth: boxW * 0.56,
              color: fg,
              align: 'left',
            }).svg +
            (s.note
              ? write(s.note, t, {
                  x: boxW * 0.94,
                  y: (boxH - ns * 1.25) / 2,
                  size: ns,
                  maxWidth: boxW * 0.36,
                  color: sub,
                  weight: 400,
                  align: 'right',
                }).svg
              : '');
        }
        return part(
          k,
          n,
          { x, y, w: h ? boxW + (last ? 0 : gap) : boxW, h: h ? boxH : boxH + (last ? 0 : gap) },
          box + body + link,
          min
        );
      });
    }
    case 'compare': {
      const n = v.rows.length + 1,
        tw = r.w * (h ? 0.84 : 0.94),
        x0 = r.x + (r.w - tw) / 2,
        rowH = Math.min((r.h * 0.86) / n, t.min * 3.2),
        y0 = r.y + (r.h - rowH * n) / 2;
      const cols = [tw * 0.3, tw * 0.35, tw * 0.35],
        cx = [cols[0] * 0.05, cols[0] + cols[1] / 2, cols[0] + cols[1] + cols[2] / 2];
      const cell = (text: string, c: number, color: string, weight: 400 | 700) => {
        const mw = cols[c] * 0.9,
          s = fit(text, mw, rowH * 0.42, t, weight, 1);
        return {
          s,
          svg: write(text, t, {
            x: cx[c],
            y:
              (rowH -
                s *
                  1.25 *
                  Math.min(
                    2,
                    layoutText(text, { font: t.font, weight, size: s, maxWidth: mw }).lines.length
                  )) /
              2,
            size: s,
            maxWidth: mw,
            color,
            weight,
            align: c === 0 ? 'left' : 'center',
          }).svg,
        };
      };
      const head = [cell(v.columns[0], 1, C.muted, 700), cell(v.columns[1], 2, C.muted, 700)];
      const parts = [
        part(
          0,
          n,
          { x: x0, y: y0, w: tw, h: rowH },
          head.map(c => c.svg).join('') +
            `<line x1="0" y1="${R(rowH - 2)}" x2="${R(tw)}" y2="${R(rowH - 2)}" stroke="${C.ink}" stroke-width="3"/>`,
          Math.min(...head.map(c => c.s))
        ),
      ];
      v.rows.forEach((row, k) => {
        const cells = [
          cell(row.label, 0, C.ink, 700),
          cell(row.left, 1, C.ink, 400),
          cell(row.right, 2, accent, 700),
        ];
        parts.push(
          part(
            k + 1,
            n,
            { x: x0, y: y0 + rowH * (k + 1), w: tw, h: rowH },
            cells.map(c => c.svg).join('') +
              `<line x1="0" y1="${R(rowH - 1)}" x2="${R(tw)}" y2="${R(rowH - 1)}" stroke="${C.line}" stroke-width="2"/>`,
            Math.min(...cells.map(c => c.s))
          )
        );
      });
      return parts;
    }
    case 'bars': {
      // 칸 안 좌표(요소 칸 위가 0). 예전에는 판 위치(r.y)를 한 번 더 더해 세로 판에서 막대 아래·이름표가 칸 밖으로 잘렸다(유비 10/29).
      const n = v.items.length,
        areaW = r.w * 0.8,
        colW = areaW / n,
        x0 = r.x + (r.w - areaW) / 2,
        pad = r.h * 0.1,
        ph = r.h * 0.86,
        maxV = Math.max(...v.items.map(i => i.value), 1);
      const sizes = v.items.map(it => ({
        vs: fit(`${it.value}${v.unit}`, colW * 0.9, t.min * 1.7, t),
        ls: fit(it.label, colW * 0.9, t.min * 1.25, t, 400),
      }));
      const vsMax = Math.max(...sizes.map(x => x.vs)),
        lsMax = Math.max(...sizes.map(x => x.ls)),
        maxBar = Math.max(r.h * 0.2, Math.min(r.h * 0.56, ph - pad - vsMax * 1.4 - lsMax * 1.8));
      return v.items.map((it, k) => {
        const bh = Math.max(4, (maxBar * it.value) / maxV),
          bw = Math.min(colW * 0.5, r.w * 0.11),
          { vs, ls } = sizes[k];
        const barTop = pad + maxBar - bh + vsMax * 1.4,
          best = it.value === maxV;
        const body =
          write(`${it.value}${v.unit}`, t, {
            x: colW / 2,
            y: barTop - vs * 1.35,
            size: vs,
            maxWidth: colW * 0.9,
            color: best ? accent : C.ink,
          }).svg +
          `<rect x="${R((colW - bw) / 2)}" y="${R(barTop)}" width="${R(bw)}" height="${R(bh)}" rx="${R(bw * 0.12)}" fill="${best ? accent : C.ink}"/>` +
          write(it.label, t, {
            x: colW / 2,
            y: barTop + bh + ls * 0.4,
            size: ls,
            maxWidth: colW * 0.9,
            color: C.muted,
            weight: 400,
          }).svg;
        return part(k, n, { x: x0 + k * colW, y: r.y, w: colW, h: ph }, body, Math.min(vs, ls));
      });
    }
    case 'list': {
      const n = v.items.length,
        rowH = (r.h * 0.84) / n,
        x0 = r.x + r.w * (h ? 0.12 : 0.06),
        w = r.w * (h ? 0.76 : 0.88),
        y0 = r.y + r.h * 0.08;
      return v.items.map((item, k) => {
        const d = Math.min(rowH * 0.62, t.min * 1.9),
          ts = fit(item, w - d * 1.5, rowH * 0.36, t, 700, 2);
        const num = v.numbered
          ? `<circle cx="${R(d / 2)}" cy="${R(rowH / 2)}" r="${R(d / 2)}" fill="${accent}"/>` +
            write(String(k + 1), t, {
              x: d / 2,
              y: rowH / 2 - Math.max(t.min, d * 0.5) * 0.62,
              size: Math.max(t.min, d * 0.5),
              maxWidth: d,
              color: C.onInk,
            }).svg
          : `<circle cx="${R(d / 2)}" cy="${R(rowH / 2)}" r="${R(d * 0.18)}" fill="${accent}"/>`;
        const lines = Math.min(
          2,
          layoutText(item, { font: t.font, weight: 700, size: ts, maxWidth: w - d * 1.5 }).lines
            .length
        );
        return part(
          k,
          n,
          { x: x0, y: y0 + k * rowH, w, h: rowH },
          num +
            write(item, t, {
              x: d * 1.5,
              y: (rowH - ts * 1.25 * lines) / 2,
              size: ts,
              maxWidth: w - d * 1.5,
              color: C.ink,
              align: 'left',
            }).svg,
          Math.min(ts, v.numbered ? Math.max(t.min, d * 0.5) : ts)
        );
      });
    }
    case 'card': {
      const cw = r.w * (h ? 0.5 : 0.78),
        ts = fit(v.title, cw * 0.82, cw * 0.11, t, 700, 2),
        ns = t.min,
        icon = v.icon ? Math.min(cw * 0.28, r.h * 0.3) : 0;
      const title = layoutText(v.title, {
          font: t.font,
          weight: 700,
          size: ts,
          maxWidth: cw * 0.82,
          lineHeight: 1.25,
        }),
        pad = ts * 0.8;
      const ch = Math.min(
          r.h * 0.9,
          pad * 2 + (icon ? icon + pad * 0.6 : 0) + title.height + (v.note ? ns * 1.6 : 0)
        ),
        x = r.x + (r.w - cw) / 2,
        y = r.y + (r.h - ch) / 2;
      let yy = pad,
        body = `<rect x="0" y="0" width="${R(cw)}" height="${R(ch)}" rx="${R(cw * 0.06)}" fill="${C.ink}"/>`;
      if (v.icon) {
        body += `<image href="${v.icon}" x="${R((cw - icon) / 2)}" y="${R(yy)}" width="${R(icon)}" height="${R(icon)}" preserveAspectRatio="xMidYMid meet"/>`;
        yy += icon + pad * 0.6;
      }
      body += write(v.title, t, {
        x: cw / 2,
        y: yy,
        size: ts,
        maxWidth: cw * 0.82,
        color: C.onInk,
      }).svg;
      yy += title.height + ns * 0.35;
      if (v.note)
        body += write(v.note, t, {
          x: cw / 2,
          y: yy,
          size: ns,
          maxWidth: cw * 0.82,
          color: C.onInkMuted,
          weight: 400,
        }).svg;
      return [part(0, 1, { x, y, w: cw, h: ch }, body, Math.min(ts, v.note ? ns : ts))];
    }
    case 'relation': {
      const bw = h ? r.w * 0.3 : r.w * 0.8,
        bh = h ? r.h * 0.3 : r.h * 0.26,
        gap = h ? r.w * 0.16 : r.h * 0.16;
      const lx = h ? r.x + (r.w - bw * 2 - gap) / 2 : r.x + (r.w - bw) / 2,
        ly = h ? r.y + (r.h - bh) / 2 : r.y + (r.h - bh * 2 - gap) / 2;
      const ls = fit(v.left, bw * 0.84, bh * 0.3, t, 700, 2),
        rs = fit(v.right, bw * 0.84, bh * 0.3, t, 700, 2);
      const box = (text: string, s: number, ox: number, oy: number, filled: boolean) =>
        `<rect x="${R(ox + 1.5)}" y="${R(oy + 1.5)}" width="${R(bw - 3)}" height="${R(bh - 3)}" rx="${R(bh * 0.16)}" fill="${filled ? C.ink : C.board}"${filled ? '' : ` stroke="${C.ink}" stroke-width="3"${v.dashed ? ' stroke-dasharray="10 8"' : ''}`}/>` +
        write(text, t, {
          x: ox + bw / 2,
          y:
            oy +
            (bh -
              s *
                1.25 *
                Math.min(
                  2,
                  layoutText(text, { font: t.font, weight: 700, size: s, maxWidth: bw * 0.84 })
                    .lines.length
                )) /
              2,
          size: s,
          maxWidth: bw * 0.84,
          color: filled ? C.onInk : C.ink,
        }).svg;
      const left = part(0, 2, { x: lx, y: ly, w: bw, h: bh }, box(v.left, ls, 0, 0, true), ls);
      const linkS = t.min,
        line = h
          ? `<line x1="0" y1="${R(bh / 2)}" x2="${R(gap)}" y2="${R(bh / 2)}" stroke="${C.ink}" stroke-width="3"${v.dashed ? ' stroke-dasharray="10 8"' : ''}/>`
          : `<line x1="${R(bw / 2)}" y1="0" x2="${R(bw / 2)}" y2="${R(gap)}" stroke="${C.ink}" stroke-width="3"${v.dashed ? ' stroke-dasharray="10 8"' : ''}/>`;
      const label = v.link
        ? write(v.link, t, {
            x: h ? gap / 2 : bw / 2 + linkS * 0.4,
            y: h ? bh / 2 - linkS * 1.6 : gap / 2 - linkS * 0.62,
            size: linkS,
            maxWidth: h ? gap * 1.6 : bw * 0.44,
            color: C.muted,
            weight: 400,
            align: h ? 'center' : 'left',
          }).svg
        : '';
      const right = h
        ? part(
            1,
            2,
            { x: lx + bw, y: ly, w: gap + bw, h: bh },
            line + label + box(v.right, rs, gap, 0, false),
            Math.min(rs, v.link ? linkS : rs)
          )
        : part(
            1,
            2,
            { x: lx, y: ly + bh, w: bw, h: gap + bh },
            line + label + box(v.right, rs, 0, gap, false),
            Math.min(rs, v.link ? linkS : rs)
          );
      return [left, right];
    }
    case 'ticker': {
      const { width: W } = frameSize(doc.ratio),
        s = Math.max(t.min, r.h * 0.07),
        gap = s * 0.8,
        chipH = s * 2;
      const chip = (w: string) =>
        layoutText(w, { font: t.font, weight: 700, size: s, maxWidth: W * 4 }).lines[0].width +
        s * 1.6;
      const words: string[] = [];
      let width = 0;
      while (width < W || words.length < v.words.length) {
        const w = v.words[words.length % v.words.length];
        words.push(w);
        width += chip(w) + gap;
      }
      let x = 0,
        body = '';
      for (const rep of [0, 1])
        for (const w of words) {
          const cw = chip(w);
          body +=
            `<rect x="${R(x)}" y="0" width="${R(cw)}" height="${R(chipH)}" rx="${R(chipH / 2)}" fill="${C.board}" stroke="${C.ink}" stroke-width="3"/>` +
            write(w, t, {
              x: x + cw / 2,
              y: (chipH - s * 1.25) / 2,
              size: s,
              maxWidth: cw,
              color: C.ink,
            }).svg;
          x += cw + gap;
          void rep;
        }
      return [
        part(0, 1, { x: 0, y: r.y + (r.h - chipH) / 2, w: x, h: chipH }, body, s, {
          role: 'marquee',
        }),
      ];
    }
    case 'source': {
      const inset = Math.min(r.w, r.h) * 0.06,
        fw = r.w - inset * 2,
        ns = t.min,
        fh = r.h - inset * 2 - ns * 2.2,
        bar = Math.max(ns * 0.9, fh * 0.07),
        cid = `clip-${id(0)}`;
      const body =
        `<defs><clipPath id="${cid}"><rect x="0" y="${R(bar)}" width="${R(fw)}" height="${R(fh - bar)}"/></clipPath></defs>` +
        `<rect x="1.5" y="1.5" width="${R(fw - 3)}" height="${R(fh - 3)}" rx="${R(bar * 0.4)}" fill="${C.board}" stroke="${C.line}" stroke-width="3"/>` +
        [0, 1, 2]
          .map(
            i =>
              `<circle cx="${R(bar * (0.6 + i * 0.55))}" cy="${R(bar / 2)}" r="${R(bar * 0.16)}" fill="${C.line}"/>`
          )
          .join('') +
        `<image href="${v.image}" x="0" y="${R(bar)}" width="${R(fw)}" height="${R(fh - bar)}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${cid})"/>` +
        write(v.name, t, {
          x: fw / 2,
          y: fh + ns * 0.5,
          size: ns,
          maxWidth: fw,
          color: C.muted,
          weight: 400,
        }).svg;
      return [part(0, 1, { x: r.x + inset, y: r.y + inset, w: fw, h: fh + ns * 2 }, body, ns)];
    }
    case 'photo': {
      if (!scene.image) return [];
      const inset = Math.min(r.w, r.h) * 0.04,
        w = r.w - inset * 2,
        hh = r.h - inset * 2,
        cid = `clip-${id(0)}`;
      return [
        part(
          0,
          1,
          { x: r.x + inset, y: r.y + inset, w, h: hh },
          `<defs><clipPath id="${cid}"><rect width="${R(w)}" height="${R(hh)}" rx="${R(Math.min(w, hh) * 0.04)}"/></clipPath></defs><image href="${scene.image}" width="${R(w)}" height="${R(hh)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>`,
          t.min
        ),
      ];
    }
  }
  // 숫자 게이지: 원형 게이지(브랜드색 호) + 큰 숫자 + 검은 이름표. text가 있으면 그 값(카운트업 단계)으로 그린다.
  function numberPart(
    nv: Extract<SceneVisual, { kind: 'number' }>,
    text: string | undefined
  ): VisualPart {
    if (nv.big) {
      // 링 없는 큰 숫자(레퍼런스 '151줄 → 0줄'): 위에 작은 이름표, 가운데 아주 큰 숫자.
      const fg = scene.boardBg ? onColor(scene.boardBg) : C.ink,
        shownB = text ?? nv.value,
        ls = t.min,
        ns = fit(
          nv.value.length >= (nv.from?.length ?? 0) ? nv.value : nv.from!,
          r.w * 0.9,
          r.h * 0.42,
          t
        ),
        lh = nv.label ? ls * 1.6 : 0,
        h = lh + ns * 1.25;
      const body =
        (nv.label
          ? write(nv.label, t, {
              x: r.w / 2,
              y: 0,
              size: ls,
              maxWidth: r.w * 0.9,
              color: fg,
              weight: 700,
            }).svg
          : '') +
        write(shownB, t, {
          x: r.w / 2,
          y: lh,
          size: ns,
          maxWidth: r.w,
          color: toneColor('yellow', accent, fg),
        }).svg;
      return part(
        0,
        1,
        { x: r.x, y: r.y + (r.h - h) / 2, w: r.w, h },
        body,
        Math.min(ns, nv.label ? ls : ns),
        { role: 'count', countValue: nv.value }
      );
    }
    const d = Math.min(r.h * 0.62, r.w * 0.45),
      label = nv.label,
      ls = t.min,
      lh = label ? ls * 2 : 0,
      ph = d + (label ? lh + ls * 0.8 : 0),
      pw = Math.max(
        d,
        label
          ? layoutText(label, { font: t.font, weight: 700, size: ls, maxWidth: r.w * 0.9 }).lines[0]
              .width +
              ls * 1.6
          : 0
      );
    const shown = text ?? nv.value,
      final = parseCount(nv.value),
      cur = parseCount(shown);
    const full = final
      ? Math.min(
          1,
          Math.max(
            0,
            nv.max
              ? final.number / nv.max
              : final.suffix.trim().startsWith('%')
                ? final.number / 100
                : 1
          )
        )
      : 1;
    const frac =
      final && cur && final.number !== 0
        ? full * Math.max(0, Math.min(1, cur.number / final.number))
        : full;
    const sw = d * 0.08,
      rad = (d - sw) / 2,
      circ = 2 * Math.PI * rad,
      cx = pw / 2,
      cy = d / 2,
      ns = fit(shown.length >= nv.value.length ? shown : nv.value, d * 0.72, d * 0.24, t);
    let body =
      `<circle cx="${R(cx)}" cy="${R(cy)}" r="${R(rad)}" fill="none" stroke="${C.track}" stroke-width="${R(sw)}"/>` +
      `<circle cx="${R(cx)}" cy="${R(cy)}" r="${R(rad)}" fill="none" stroke="${accent}" stroke-width="${R(sw)}" stroke-linecap="round" stroke-dasharray="${R(circ * frac)} ${R(circ)}" transform="rotate(-90 ${R(cx)} ${R(cy)})"/>` +
      write(shown, t, { x: cx, y: cy - ns * 0.66, size: ns, maxWidth: d * 0.8, color: C.ink }).svg;
    if (label) {
      const lw = pw;
      body += `<g transform="translate(${R((pw - lw) / 2)} ${R(d + ls * 0.8)})">${pill(lw, lh, C.ink)}${write(label, t, { x: lw / 2, y: (lh - ls * 1.25) / 2, size: ls, maxWidth: lw * 0.9, color: C.onInk }).svg}</g>`;
    }
    return part(
      0,
      1,
      { x: r.x + (r.w - pw) / 2, y: r.y + (r.h - ph) / 2, w: pw, h: ph },
      body,
      Math.min(ns, label ? ls : ns),
      { role: 'count', countValue: nv.value }
    );
  }
}
/** 카운트업 한 단계(그 값으로 다시 그린 숫자 게이지). 자리·크기는 최종값 부분과 같다. */
export function countPartSvg(p: VisualPart, scene: VideoScene, doc: VideoDoc, text: string) {
  return scene.visual?.kind === 'number' ? (visualParts(scene, doc, text)[0]?.svg ?? p.svg) : p.svg;
}

/** 튀어나옴·차오름 한 장: 부분 그림을 크기·투명도를 넣어 감싼다. 넘침(통통)이 잘리지 않게 둘레에 여유를 둔다. 반환 pad는 부분 자리에서 뺄 값(px). */
export function framedPartSvg(
  p: Pick<VisualPart, 'svg' | 'w' | 'h' | 'anchor'>,
  st: { scale: number; sx: number; opacity: number }
) {
  const pad =
    p.anchor === 'left'
      ? { x: 0, y: 0, r: Math.round(p.w * 0.15) }
      : { x: Math.round(p.w * 0.15), y: Math.round(p.h * 0.15), r: Math.round(p.w * 0.15) };
  const w2 = p.w + pad.x + pad.r,
    h2 = p.h + pad.y * 2;
  const tr =
    p.anchor === 'left'
      ? `translate(${pad.x} ${pad.y}) scale(${st.sx} 1)`
      : `translate(${R(pad.x + p.w / 2)} ${R(pad.y + p.h / 2)}) scale(${st.scale}) translate(${R(-p.w / 2)} ${R(-p.h / 2)})`;
  return {
    svg: svg(
      w2,
      h2,
      `<g opacity="${R(st.opacity * 1000) / 1000}" transform="${tr}">${p.svg.replace(/^<svg /, `<svg x="0" y="0" `)}</g>`
    ),
    padX: pad.x,
    padY: pad.y,
    w: w2,
    h: h2,
  };
}
