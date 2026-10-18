export const normalize = s => (s ?? '').normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** 기대 글자 중 실제 글자에서 순서대로 찾은 비율(LCS / 기대 길이). 추가 글자는 감점하지 않는다. */
export function similarity(expected, actual) {
  const a = Array.from(normalize(expected)), b = Array.from(normalize(actual));
  if (!a.length) return 1;
  const dp = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let prev = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length] / a.length;
}

const UNITS = '시간|mL|ml|kg|g|L|명|회|주|개|분|문제|층|잔|큰술|작은술|도|세|학년|기|장|팩|년|일|가지|단계|번|cm|mm|매|인|개월|봉|병';
// 띄어 써도 단위로 보는 것은 라틴 문자 단위뿐이다('500 mL'). 한글 단위는 숫자에 붙어 있어야 한다('5 매 수업' 은 단위가 아님).
const LATIN_UNITS = 'mL|ml|kg|g|L|cm|mm';
const pad = n => String(Number(n)).padStart(2, '0');

export function extractValues(input) {
  let s = (input ?? '').normalize('NFC').replace(/\s*(?:℃|°\s*[Cc])/g, '도').replace(/(\d)\s*[,，]\s*(?=\d{3}(?!\d))/g, '$1');
  const out = new Set();
  // 작은 N/M(N ≤ M ≤ 10)은 쪽 번호라 지운다. 나머지 '12/30' 같은 것은 날짜로 읽는다.
  s = s.replace(/(\d+)\s*\/\s*(\d+)/g, (_, a, b) => {
    const n = Number(a), m = Number(b);
    if (n >= 1 && m <= 10 && n <= m) return ' ';
    if (n >= 1 && n <= 12 && m >= 1 && m <= 31) out.add(`date:${n}-${m}`);
    else out.add(`num:${n}`), out.add(`num:${m}`);
    return ' ';
  });
  const take = (re, fn) => { s = s.replace(re, (...m) => { out.add(fn(m)); return ' '; }); };
  take(/(\d+(?:\.\d+)?)\s*만\s*(?:(\d+)\s*천\s*)?원/g, m => `money:${Math.round(Number(m[1]) * 10000 + Number(m[2] || 0) * 1000)}`);
  take(/(\d+)\s*천\s*원/g, m => `money:${Number(m[1]) * 1000}`);
  // 띄어 쓴 '2 원두'·'7 매장'처럼 숫자 뒤에 다른 낱말이 오면 단위가 아니다.
  take(/(\d+)(?:원|\s+원(?![가-힣]))/g, m => `money:${Number(m[1])}`);
  take(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/g, m => `date:${Number(m[1])}-${Number(m[2])}`);
  take(/(오전|오후)\s*(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분)?/g, m => { let h = Number(m[2]); if (m[1] === '오후' && h < 12) h += 12; return `time:${h}:${pad(m[3] || 0)}`; });
  take(/(\d{1,2}):(\d{2})(?!\d)/g, m => `time:${Number(m[1])}:${m[2]}`);
  // 오전/오후 없는 'N시' 는 12시간 표기라 따로 둔다(오전 3시와 오후 3시를 섞지 않기 위해).
  take(/(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분)?/g, m => `time12:${Number(m[1])}:${pad(m[2] || 0)}`);
  take(/(\d{1,2})\s*월/g, m => `month:${Number(m[1])}`);
  take(new RegExp(`(\\d+(?:\\.\\d+)?)(?:(${UNITS})|\\s+(${LATIN_UNITS})(?![가-힣A-Za-z]))`, 'g'), m => `num:${Number(m[1])}${(m[2] ?? m[3]).toLowerCase()}`);
  take(/(\d+(?:\.\d+)?)/g, m => `num:${Number(m[1])}`);
  return out;
}

export function allowedValues(brief) {
  const set = new Set();
  const sources = [...brief.facts.map(f => f.text), brief.cta, ...(brief.allowedNumbers ?? [])];
  for (const src of sources) for (const x of extractValues(src)) {
    set.add(x);
    const t = /^time:(\d+):(\d+)$/.exec(x);
    if (t) set.add(`time12:${Number(t[1]) % 12 || 12}:${t[2]}`);
    const d = /^date:(\d+)-(\d+)$/.exec(x);
    if (d) { set.add(`num:${d[2]}일`); set.add(`month:${d[1]}`); }
    // 줄바꿈으로 단위가 떨어져 읽힌 사실 숫자('20 / 문제로')는 같은 숫자로 인정한다.
    const u = /^num:(\d+(?:\.\d+)?)\D+$/.exec(x);
    if (u) set.add(`num:${Number(u[1])}`);
  }
  return set;
}

export function unexpectedValues(text, brief, { ocr = false } = {}) {
  const allowed = allowedValues(brief);
  return [...extractValues(text)].filter(x => {
    if (allowed.has(x)) return false;
    // '오후 2시' 와 그 아래 줄 '50분 수업' 이 이어 읽히면 time:14:50 이 된다. 시와 분이 각각 허용된 값이면 같은 사실이다.
    // OCR 글자에서만: 줄이 다른 '오후 2시' 와 '50분' 이 이어 읽힌 경우. 대본·캡션처럼 줄바꿈이 없는 글에는 적용하지 않는다.
    const t = /^(time|time12):(\d+):(\d+)$/.exec(x);
    if (ocr && t && Number(t[3]) && allowed.has(`${t[1]}:${t[2]}:00`) && allowed.has(`num:${Number(t[3])}분`)) return false;
    return true;
  });
}
