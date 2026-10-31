// 번들 글꼴로 글자를 벡터 윤곽선으로 그리고 없는 글자를 걸러내는 서버 전용 코드.
import path from 'node:path';
import opentype from 'opentype.js';
import { BUNDLED_FONTS, type FontId, type Weight } from '../utils/bundled-fonts';

export { BUNDLED_FONTS, type FontId, type Weight };

/**
 * D143/D68 렌더되는 카드와 영상 화면의 글자 그리기. 글자를 번들 글꼴 파일의 벡터 윤곽선으로 바꾸므로
 * 서버에 어떤 글꼴이 있든 대체 글꼴로 넘어가지 않는다(Blotato는 그래서 한글이 네모로 나왔다).
 * 번들 글꼴에 없는 글자는 렌더 전에 거절한다.
 */
const fontDir = () =>
  process.env.CORA_BUNDLED_FONT_DIR || path.join(process.cwd(), 'assets', 'fonts');
const cache = new Map<string, opentype.Font>();
export function bundledFont(id: FontId, weight: Weight = 400) {
  const entry = BUNDLED_FONTS.find(f => f.id === id);
  if (!entry)
    throw new Error('번들 글꼴만 쓸 수 있습니다: ' + BUNDLED_FONTS.map(f => f.id).join(', '));
  const file = path.join(fontDir(), entry.files[weight]);
  let font = cache.get(file);
  // lowMemory: 한글 글꼴(글리프 1만 개 이상)을 한 번에 다 풀면 4개에 힙 200MB가 넘어 512MB 서버가 죽는다. 쓰는 글자만 그때 읽는다(결과는 같음).
  if (!font) {
    try {
      font = opentype.loadSync(file, { lowMemory: true });
    } catch {
      throw new Error(`번들 글꼴 파일을 읽지 못했습니다: ${entry.files[weight]}`);
    }
    cache.set(file, font);
  }
  return font;
}
const drawable = (ch: string) => !/^\s$/.test(ch);
/** 잉크가 나오는 글자(공백 제외). 타자기 자막이 드러내는 단위. */
export const inkCount = (text: string) => Array.from(text).filter(drawable).length;
/** 번들 글꼴에 글리프가 없는 글자(코드 포인트 기준)를 처음 나온 순서대로. */
export function missingGlyphs(text: string, id: FontId): string[] {
  const fonts = [bundledFont(id, 400), bundledFont(id, 700)],
    out: string[] = [];
  for (const ch of Array.from(text))
    if (drawable(ch) && !out.includes(ch) && fonts.some(f => f.charToGlyphIndex(ch) === 0))
      out.push(ch);
  return out;
}
export function assertGlyphs(texts: string[], id: FontId) {
  const missing = [...new Set(texts.flatMap(t => missingGlyphs(t, id)))];
  if (missing.length)
    throw new Error(
      `글꼴에 없는 글자가 있어 렌더하지 않았습니다: ${missing.join(' ')} (${BUNDLED_FONTS.find(f => f.id === id)!.label}). 그 글자를 지우거나 바꿔 주세요.`
    );
}

export interface LayoutOptions {
  font: FontId;
  weight: Weight;
  size: number;
  maxWidth: number;
  lineHeight?: number;
  letterSpacing?: number;
}
export interface Line {
  text: string;
  width: number;
}
const measure = (font: opentype.Font, text: string, o: LayoutOptions) =>
  font.getAdvanceWidth(text, o.size, { kerning: true }) +
  Math.max(0, Array.from(text).length - 1) * (o.letterSpacing ?? 0);
/** 단어 줄바꿈. 한 줄보다 넓은 단어 하나(한국어에 흔하다)는 글자 사이에서 끊는다. */
export function layoutText(text: string, o: LayoutOptions) {
  const font = bundledFont(o.font, o.weight),
    lines: Line[] = [];
  const push = (t: string) => lines.push({ text: t, width: measure(font, t, o) });
  for (const paragraph of text.replace(/\r/g, '').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/ +/).filter(Boolean)) {
      const candidate = line ? line + ' ' + word : word;
      if (measure(font, candidate, o) <= o.maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        push(line);
        line = '';
      }
      if (measure(font, word, o) <= o.maxWidth) {
        line = word;
        continue;
      }
      for (const ch of Array.from(word)) {
        if (line && measure(font, line + ch, o) > o.maxWidth) {
          push(line);
          line = '';
        }
        line += ch;
      }
    }
    push(line);
  }
  const lh = o.lineHeight ?? 1.3;
  return { lines, height: Math.round(o.size * lh * lines.length), lineHeight: lh };
}

export interface TextSvgOptions extends LayoutOptions {
  x: number;
  y: number;
  align: 'left' | 'center' | 'right';
  color: string;
  highlight?: { words: string[]; color: string };
  /** 보이는 글자 앞 n개만 그리고 나머지는 자리를 지킨다(타자기 자막). */
  visible?: number;
  /** 글자 테두리(숏폼 구절 자막: 흰 글씨에 검은 테두리). 이 층을 먼저 그리고 그 위에 글자를 한 번 더 그린다. */
  stroke?: { color: string; width: number };
}
const HEX = /^#[0-9a-fA-F]{6}$/;
/** 왼쪽 위(또는 위쪽 가운데·오른쪽)가 x,y인 글 덩어리의 SVG <path> 요소. */
export function textSvg(text: string, o: TextSvgOptions) {
  if (
    !HEX.test(o.color) ||
    (o.highlight && !HEX.test(o.highlight.color)) ||
    (o.stroke && (!HEX.test(o.stroke.color) || !(o.stroke.width > 0 && o.stroke.width <= 40)))
  )
    throw new Error('글자 색은 #RRGGBB 형식입니다.');
  assertGlyphs([text], o.font);
  const font = bundledFont(o.font, o.weight),
    { lines, lineHeight } = layoutText(text, o);
  const ascent = (font.ascender / font.unitsPerEm) * o.size,
    words = (o.highlight?.words ?? []).filter(Boolean);
  const parts: string[] = [];
  let shown = 0;
  lines.forEach((line, i) => {
    let x =
      o.align === 'center' ? o.x - line.width / 2 : o.align === 'right' ? o.x - line.width : o.x;
    const baseline = o.y + ascent + i * o.size * lineHeight;
    for (const seg of segments(line.text, words)) {
      for (const ch of Array.from(seg.text)) {
        const d =
          drawable(ch) && (o.visible === undefined || shown++ < o.visible)
            ? font.getPath(ch, x, baseline, o.size).toPathData(2)
            : '';
        if (d)
          parts.push(
            o.stroke
              ? `<path d="${d}" fill="${o.stroke.color}" stroke="${o.stroke.color}" stroke-width="${o.stroke.width}" stroke-linejoin="round"/>`
              : `<path d="${d}" fill="${seg.hit ? o.highlight!.color : o.color}"/>`
          );
        x += font.getAdvanceWidth(ch, o.size, { kerning: true }) + (o.letterSpacing ?? 0);
      }
    }
  });
  return parts.join('');
}
function segments(text: string, words: string[]) {
  if (!words.length) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let rest = text;
  while (rest) {
    let best = -1,
      word = '';
    for (const w of words) {
      const i = rest.indexOf(w);
      if (i >= 0 && (best < 0 || i < best)) {
        best = i;
        word = w;
      }
    }
    if (best < 0) {
      out.push({ text: rest, hit: false });
      break;
    }
    if (best > 0) out.push({ text: rest.slice(0, best), hit: false });
    out.push({ text: word, hit: true });
    rest = rest.slice(best + word.length);
  }
  return out;
}
