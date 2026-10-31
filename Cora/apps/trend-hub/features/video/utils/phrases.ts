// 숏폼 구절 자막(교수님 Rita-agent Cardnews-shorts compose.phrases·engine._caption_timeline을 옮김).
// 근거: 조회수 높은 한국어·영어 정보형 쇼츠 18건 조사·9건 계측 — 자막은 한 구절(4~12자)씩 한 줄.
// 문장 자막을 끊기 좋은 자리(쉼표 > 주제·연결 어미 > 격조사)에서 한 줄 구절로 나누고, 문장 시간 안에서 음절 수에 비례해 나눈다.
import type { Caption } from './scene-doc';

/** 자막 한 줄 최대 글자 수(한글 기준). */
export const CAP_CHARS = 13;
const BREAK_STRONG = [
  '는',
  '은',
  '고',
  '며',
  '서',
  '면',
  '지만',
  '는데',
  '은데',
  '니다',
  '어요',
  '죠',
  '데도',
];
const BREAK_WEAK = [
  '이',
  '가',
  '을',
  '를',
  '에게',
  '에서',
  '으로',
  '로',
  '와',
  '과',
  '도',
  '까지',
  '부터',
  '보다',
  '처럼',
  '에',
];
const NO_BREAK = [
  '의',
  '한',
  '두',
  '세',
  '네',
  '몇',
  '새',
  '그',
  '이런',
  '그런',
  '저런',
  '어떤',
  '모든',
  '약',
  '총',
  '단',
  '원래',
  '바로',
  '가장',
  '꼭',
  '더',
  '잘',
  '안',
  '못',
];

/** 화면에서 차지하는 폭(한글·숫자 1, 나머지 0.55). */
export const visualLength = (s: string) =>
  Array.from(s).reduce((n, c) => n + (/[가-힣0-9]/.test(c) ? 1 : 0.55), 0);
/** 이 단어 뒤에서 끊기 좋은 정도: 2 문장부호, 1.5 주제·연결 어미, 1 격조사, -1 끊으면 안 됨. */
export function goodBreak(word: string) {
  const w = word.replace(/["'”’)»]+$/, '');
  if (/[,，:;·]$/.test(w)) return 2;
  if (NO_BREAK.includes(w) || w.endsWith('의') || /\d[\d.,]*(만|천|억|조|백)?$/.test(w)) return -1;
  if (Array.from(w).length >= 2 && BREAK_STRONG.some(e => w.endsWith(e))) return 1.5;
  if (Array.from(w).length >= 2 && BREAK_WEAK.some(e => w.endsWith(e))) return 1;
  return 0;
}

/** 문장 하나를 한 줄 구절들로. */
export function phrases(sentence: string, cap = CAP_CHARS): string[] {
  const words = sentence.split(' ').filter(Boolean),
    out: string[] = [];
  let i = 0;
  while (i < words.length) {
    let j = i,
      length = 0,
      best: [number, number] | null = null;
    while (j < words.length) {
      const add = visualLength(words[j]) + (j > i ? 0.55 : 0);
      if (length + add > cap && j > i) break;
      length += add;
      const g = goodBreak(words[j]);
      if (g > 0 && length >= cap * 0.3) {
        const score = length / cap + (g === 2 ? 0.6 : g === 1.5 ? 0.3 : 0);
        if (!best || score >= best[1]) best = [j, score];
      }
      j++;
    }
    if (j < words.length && best) j = best[0] + 1;
    out.push(words.slice(i, j).join(' '));
    i = j;
  }
  // 너무 짧은 꼬리 구절은 넘치지 않으면 앞 구절에 붙인다.
  if (
    out.length >= 2 &&
    visualLength(out[out.length - 1]) <= 3 &&
    visualLength(out[out.length - 2] + ' ' + out[out.length - 1]) <= cap + 2
  )
    out[out.length - 2] += ' ' + out.pop()!;
  return out;
}

const syllables = (s: string) =>
  Math.max(
    1,
    Array.from(s).filter(c => /[가-힣0-9]/.test(c)).length +
      Math.ceil(Array.from(s).filter(c => /[A-Za-z]/.test(c)).length / 2)
  );
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * 문장 자막들을 구절 자막으로. 각 문장 시간 안에서 음절 수에 비례해 나누고, 구절 사이 빈틈은 다음 구절 시작까지 이어 둔다.
 * 마지막 구절은 0.15초 더 보이되 장면 길이를 넘지 않는다.
 */
export function phraseCaptions(captions: Caption[], sceneSeconds: number): Caption[] {
  const out: Caption[] = [];
  for (const c of captions) {
    const ph = phrases(c.text),
      w = ph.map(syllables),
      tot = w.reduce((a, b) => a + b, 0);
    let t = c.start;
    ph.forEach((text, k) => {
      const d = ((c.end - c.start) * w[k]) / tot;
      out.push({ start: r2(t), end: r2(k === ph.length - 1 ? c.end : t + d), text });
      t += d;
    });
  }
  for (let k = 0; k < out.length - 1; k++) out[k].end = out[k + 1].start;
  if (out.length)
    out[out.length - 1].end = r2(Math.min(sceneSeconds, out[out.length - 1].end + 0.15));
  return out;
}
