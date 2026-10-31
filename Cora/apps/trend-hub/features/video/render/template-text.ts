// 템플릿이 그리는 장면 제목·본문의 자리와 글자 설정. 뷰어가 그 자리를 눌러 고치고, '자유 배치로 풀기'가 같은 모습의 글자 요소로 바꿀 때 쓴다.
import { textSvg, layoutText, type TextSvgOptions } from './text-outline';

export interface TemplateBox {
  field: 'headline' | 'body';
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  weight: 400 | 700;
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  color: string;
  highlight?: string;
}

/** 글 한 덩어리를 그리고(같은 SVG) 그 자리를 기록한다. */
export function drawTemplateText(
  parts: string[],
  boxes: TemplateBox[] | undefined,
  field: TemplateBox['field'],
  text: string,
  o: TextSvgOptions
) {
  parts.push(textSvg(text, o));
  if (!boxes) return;
  const x =
    o.align === 'center' ? o.x - o.maxWidth / 2 : o.align === 'right' ? o.x - o.maxWidth : o.x;
  boxes.push({
    field,
    x: Math.round(x),
    y: Math.round(o.y),
    w: Math.round(o.maxWidth),
    h: layoutText(text, o).height,
    size: o.size,
    weight: o.weight,
    lineHeight: o.lineHeight ?? 1.3,
    letterSpacing: o.letterSpacing ?? 0,
    align: o.align,
    color: o.color,
    highlight: o.highlight?.color,
  });
}
