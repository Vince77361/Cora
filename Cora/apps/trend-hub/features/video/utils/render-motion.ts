import { BRAND_COLOR, hexColor, ratioGeometry } from './geometry';
/** F047 text-only motion video: title + up to 6 lines slide/fade in over a solid brand color. Duration 5-30 s. */
export interface MotionInput {
  title: string;
  lines: string[];
  seconds: number;
  ratio: ReturnType<typeof ratioGeometry>['ratio'];
  background: string;
  color: string;
  accent: string;
}
export function parseMotion(b: Record<string, unknown>): MotionInput {
  const title = typeof b.title === 'string' ? b.title.trim() : '';
  if (!title || title.length > 40) throw new Error('제목은 1~40자여야 합니다.');
  const lines = b.lines === undefined ? [] : b.lines;
  if (
    !Array.isArray(lines) ||
    lines.length > 6 ||
    lines.some(
      l => typeof l !== 'string' || !l.trim() || l.length > 60 || /[\u0000-\u001f]/.test(l)
    )
  )
    throw new Error('본문 줄은 60자 이하 문장 최대 6개입니다.');
  const seconds = b.seconds === undefined ? 10 : b.seconds;
  if (typeof seconds !== 'number' || !(seconds >= 5 && seconds <= 30))
    throw new Error('영상 길이는 5~30초입니다.');
  return {
    title,
    lines: (lines as string[]).map(l => l.trim()),
    seconds,
    ratio: ratioGeometry(b.ratio).ratio,
    background: hexColor(b.background, BRAND_COLOR, '배경색'),
    color: hexColor(b.color, '#ffffff', '글자색'),
    accent: hexColor(b.accent, '#ffd84d', '강조색'),
  };
}
export const FADE_IN = 0.6,
  FADE_OUT = 0.5;
/** Start second of each element (index 0 = title). Every element has finished fading in before the shared fade-out starts. */
export function motionSchedule(lineCount: number, seconds: number) {
  const step = Math.min(1, (seconds - 2.5) / Math.max(1, lineCount));
  const starts = [
    0.3,
    ...Array.from({ length: lineCount }, (_, i) => Math.round((1 + i * step) * 100) / 100),
  ];
  return { starts, fadeOutStart: Math.round((seconds - FADE_OUT - 0.1) * 100) / 100 };
}
