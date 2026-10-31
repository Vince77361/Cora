// 음성에 보낼 원고 다듬기와 발음 일치율(교수님 Rita-agent Cardnews-shorts speech_text.py를 옮김).
// 자막에는 쓴 글을 그대로 쓰고, 음성 합성에만 아래 변환을 적용한다.
// 1. 숫자를 한글 읽기로(54% → 오십사 퍼센트, 3명 → 세 명, 25살 → 스물다섯 살). 영어 단어 뒤 숫자를 영어로 읽는 오류를 막는다.
// 2. 발음 사전(브랜드·외래어)을 적용한다(AI → 에이아이, 브랜드 영어 이름 → 한글 읽기).

export interface PronounceEntry {
  from: string;
  to: string;
}
export const DEFAULT_PRONOUNCE: Record<string, string> = {
  AI: '에이아이',
  SNS: '에스엔에스',
  PMF: '피엠에프',
  IRB: '아이알비',
  SEM: '에스이엠',
  'PLS-SEM': '피엘에스 에스이엠',
  'G*Power': '지파워',
  t검정: '티 검정',
};
export const MAX_PRONOUNCE = 30;

const DIG = '영일이삼사오육칠팔구';
const NATIVE: Record<number, string> = {
  1: '한',
  2: '두',
  3: '세',
  4: '네',
  5: '다섯',
  6: '여섯',
  7: '일곱',
  8: '여덟',
  9: '아홉',
  10: '열',
  20: '스물',
  30: '서른',
  40: '마흔',
  50: '쉰',
  60: '예순',
  70: '일흔',
  80: '여든',
  90: '아흔',
};
const NATIVE_COUNTERS = [
  '명',
  '개',
  '시간',
  '시',
  '살',
  '번',
  '마리',
  '잔',
  '권',
  '곳',
  '가지',
  '달',
  '사람',
  '대',
];

function under10000(n: number) {
  let s = '';
  for (const [v, name] of [
    [1000, '천'],
    [100, '백'],
    [10, '십'],
  ] as const) {
    const q = Math.floor(n / v);
    n %= v;
    if (q) s += (q === 1 ? '' : DIG[q]) + name;
  }
  return s + (n ? DIG[n] : '');
}
/** 한자어 수 읽기(1936 → 천구백삼십육). */
export function sino(n: number) {
  if (n === 0) return '영';
  let out = '';
  for (const [v, name] of [
    [1e12, '조'],
    [1e8, '억'],
    [1e4, '만'],
  ] as const)
    if (n >= v) {
      const q = Math.floor(n / v);
      n %= v;
      out += (q === 1 && name === '만' ? '' : under10000(q)) + name;
    }
  return out + under10000(n);
}
/** 고유어 수 읽기(1~99): 세, 스물다섯. */
export function native(n: number) {
  if (NATIVE[n]) return NATIVE[n];
  const t = Math.floor(n / 10),
    o = n % 10;
  return NATIVE[t * 10] + (o ? NATIVE[o] : '');
}
const numStr = (int: string, frac?: string) =>
  sino(Number(int.replace(/,/g, ''))) +
  (frac
    ? ' 점 ' +
      Array.from(frac)
        .map(c => DIG[Number(c)])
        .join('')
    : '');
const NUM_RE = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(%p|%P|퍼센트포인트|퍼센트|%|％)?/g;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 음성에 보낼 글. pronounce는 영상·브랜드별 발음 사전(기본 사전 위에 덮어쓴다). */
export function speakable(text: string, pronounce: PronounceEntry[] = []) {
  const d: Record<string, string> = { ...DEFAULT_PRONOUNCE };
  for (const e of pronounce) d[e.from] = e.to;
  for (const k of Object.keys(d).sort((a, b) => b.length - a.length))
    text = text.replace(new RegExp(`(?<![A-Za-z])${escapeRe(k)}(?![A-Za-z])`, 'g'), d[k]);
  const src = text;
  const out = src.replace(
    NUM_RE,
    (m, int: string, frac: string | undefined, pct: string | undefined, offset: number) => {
      const after = src.slice(offset + m.length, offset + m.length + 3),
        n = Number(int.replace(/,/g, ''));
      if (pct)
        return numStr(int, frac) + (/^(%p|퍼센트포인트)$/i.test(pct) ? ' 퍼센트포인트' : ' 퍼센트');
      const head = after.trimStart(),
        lim = head.startsWith('살') ? 99 : 19; // 나이는 고유어(스물다섯 살), 그 밖은 19까지만
      if (
        !frac &&
        n >= 1 &&
        n <= lim &&
        NATIVE_COUNTERS.some(c => head.startsWith(c)) &&
        !head.startsWith('시즌')
      )
        return native(n) + ' ';
      return numStr(int, frac) + (after[0] && !' .,!?만억조천'.includes(after[0]) ? ' ' : '');
    }
  );
  return out.replace(/\s{2,}/g, ' ').trim();
}

/** 발음 사전 글(줄마다 "영어=한글")을 항목으로. 잘못된 줄은 이유와 함께 거절한다. */
export function parsePronounce(text: string): PronounceEntry[] {
  const out: PronounceEntry[] = [];
  for (const [k, line] of text.split('\n').entries()) {
    const l = line.trim();
    if (!l) continue;
    const m = /^(.{1,40}?)\s*=\s*(.{1,40})$/.exec(l);
    if (!m) throw new Error(`발음 사전 ${k + 1}번째 줄은 "MindLens=마인드렌즈"처럼 적어 주세요.`);
    out.push({ from: m[1].trim(), to: m[2].trim() });
  }
  if (out.length > MAX_PRONOUNCE) throw new Error(`발음 사전은 ${MAX_PRONOUNCE}개까지예요.`);
  return out;
}

// 받아 적은 글과 비교할 때는 영어 이름(받아 적기에서 영문·한글이 제각각)을 빼고, 숫자만 한글 읽기로 맞춰 한글끼리 비교한다.
const norm = (s: string) =>
  speakable(s.replace(/[A-Za-z][A-Za-z*-]*/g, ' ')).replace(/[^가-힣]/g, '');
/** 원고 글자 가운데 실제로 들린 비율(0~1, 재현율). 받아 적기에만 있는 글자는 감점하지 않는다. */
export function matchRatio(script: string, heard: string) {
  const a = Array.from(norm(script)),
    b = Array.from(norm(heard));
  if (!a.length) return 1;
  // 가장 긴 공통 부분열(교수님 SequenceMatcher의 일치 블록 합과 같은 목적).
  let prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++)
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length] / a.length;
}
