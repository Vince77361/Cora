// D56 문장 하나만 다시 쓰기: 고른 글자를 문장 경계까지 넓히고, 그 문장만 바꾼 제안 1개를 받는다.
// 같은 카드의 다른 문장과 다른 카드는 글자 단위로 그대로 둔다.
import type { Draft } from './model';

const END = /[.!?。！？]/;
/** 선택 범위를 문장 경계(마침표·물음표·느낌표·줄바꿈)까지 넓힌다. */
export function sentenceAt(text: string, start: number, end: number) {
  let s = Math.max(0, Math.min(start, end)),
    e = Math.min(text.length, Math.max(start, end));
  while (s > 0 && !END.test(text[s - 1]) && text[s - 1] !== '\n') s--;
  while (e < text.length && text[e] !== '\n' && !END.test(text[e - 1] ?? '')) e++;
  while (s < e && /\s/.test(text[s])) s++;
  while (e > s && /\s/.test(text[e - 1])) e--;
  return { start: s, end: e, sentence: text.slice(s, e) };
}
export function sentencePrompt(
  d: Draft,
  slide: number,
  field: 'headline' | 'body',
  sentence: string,
  instructions: string
) {
  const card = d.slides[slide];
  return [
    '너는 인스타그램 카드뉴스 에디터다. 아래 카드에서 <sentence> 한 문장만 다시 써서 한 문장으로 답한다.',
    '규칙: 다른 문장은 쓰지 않는다. 자료에 없는 가격·날짜·수치를 새로 만들지 않는다. 원래 길이와 비슷하게, 한국어로 자연스럽게. 따옴표나 설명 없이 문장만.',
    `브랜드: ${d.brief.brand}`,
    instructions ? `브랜드 지시(자료): ${instructions.slice(0, 500)}` : '',
    `카드 ${slide + 1} ${field === 'headline' ? '제목' : '본문'} 전체(자료): ${card[field]}`,
    `<sentence>${sentence}</sentence>`,
  ]
    .filter(Boolean)
    .join('\n');
}
/** 응답에서 문장 하나만 받는다. 비었거나 너무 길거나 여러 줄이면 거절한다. */
export function parseSentence(text: string, original: string) {
  const line = (text.trim().split('\n')[0] ?? '')
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .trim();
  const max = Math.min(150, Math.max(60, Array.from(original).length * 2));
  if (!line) throw new Error('AI가 문장을 돌려주지 않았습니다. 다시 만들어 주세요.');
  if (Array.from(line).length > max)
    throw new Error(`제안이 너무 깁니다(${max}자 이내). 다시 만들어 주세요.`);
  return line;
}
/** 바꾸기: 그 문장 자리에 넣는다. 아래에 추가: 그 문장 뒤에 줄을 바꿔 덧붙인다. */
export function applySentence(
  text: string,
  start: number,
  end: number,
  replacement: string,
  mode: 'replace' | 'append'
) {
  return mode === 'replace'
    ? text.slice(0, start) + replacement + text.slice(end)
    : text.slice(0, end) + '\n' + replacement + text.slice(end);
}
