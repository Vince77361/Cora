// 글꼴 선택 목록에 쓰는 예문 그림을 만드는 서버 전용 코드.
import sharp from 'sharp';
import { BUNDLED_FONTS, textSvg, layoutText, type FontId } from './text-outline';

/** D143: 목록의 글꼴마다 그 글꼴로 그린 한국어 예문을 보여 준다. */
export async function fontSamplePng(id: string) {
  const font = BUNDLED_FONTS.find(f => f.id === id);
  if (!font) throw new Error('번들 글꼴만 고를 수 있습니다.');
  const o = { font: font.id as FontId, weight: 700 as const, size: 40, maxWidth: 900 };
  const width = Math.ceil(layoutText(font.sample, o).lines[0].width) + 8;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="56">${textSvg(font.sample, { ...o, x: 4, y: 4, align: 'left', color: '#17332b' })}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
