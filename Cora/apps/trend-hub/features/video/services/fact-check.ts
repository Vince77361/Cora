// 영상 글의 숫자를 브랜드 자료와 대조하는 사실 확인 코드.
import type { VideoDoc } from '@/features/video/utils/scene-doc';

/**
 * 작업 13-3: 영상 글의 가격·시간·날짜·단위 수량을 브랜드 자료와 비교한다.
 * 자료에 없는 값, 자료와 다른 메뉴 가격, 자료의 숫자처럼 들리는 말("5분"을 "오븐"으로)을 표시한다.
 * 자동으로 고치거나 막지는 않는다.
 */
export interface FactFinding {
  scene: number;
  where: 'headline' | 'body' | 'caption' | 'narration';
  value: string;
  expected?: string;
  message: string;
}
const TOKEN =
  /\d{1,3}(?:,\d{3})+원|\d+원|\d{1,2}:\d{2}|\d{1,2}월\s*\d{1,2}일|\d+(?:분|초|시간|명|인|개|주|회|층|장)/g;
const PRICE_PAIR = /([가-힣A-Za-z]{2,})\s*(\d{1,3}(?:,\d{3})+원|\d+원)/g;
const squash = (s: string) => s.replace(/\s+/g, '');
const SINO = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구', '십'];

// 한글 음절 → 자모 번호. 거의 같은 소리(븐/분)가 자모 하나 차이가 된다.
function jamo(s: string) {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xac00;
    if (c >= 0 && c < 11172)
      out.push(Math.floor(c / 588), 100 + Math.floor((c % 588) / 28), 200 + (c % 28));
    else out.push(1000 + ch.charCodeAt(0));
  }
  return out;
}
function distance(a: number[], b: number[]) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
  return d[a.length][b.length];
}
/** "5분" → "오분": 작은 숫자는 음성 인식이 듣는 대로 한자어로 읽는다. */
function reading(token: string) {
  const m = /^(\d{1,2})([가-힣]+)$/.exec(token);
  if (!m) return null;
  const n = Number(m[1]);
  if (n < 1 || n > 10) return null;
  return SINO[n] + m[2];
}

export function checkFacts(d: VideoDoc, material: string): FactFinding[] {
  const facts = squash(material),
    out: FactFinding[] = [],
    seen = new Set<string>();
  const pricesInFacts = new Map<string, string>();
  for (const m of material.matchAll(PRICE_PAIR))
    if (!pricesInFacts.has(m[1])) pricesInFacts.set(m[1], m[2]);
  const readings = [...new Set([...material.matchAll(TOKEN)].map(m => squash(m[0])))].flatMap(t => {
    const r = reading(t);
    return r ? [{ token: t, reading: r }] : [];
  });
  const add = (f: FactFinding) => {
    const k = `${f.scene}|${f.value}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(f);
    }
  };
  d.scenes.forEach((s, i) => {
    const texts: [FactFinding['where'], string][] = [
      ['headline', s.headline],
      ['body', s.body],
      ...s.captions.map(c => ['caption', c.text] as [FactFinding['where'], string]),
      ['narration', s.narration],
    ];
    for (const [where, text] of texts) {
      if (!text) continue;
      const checkedPrices = new Set<string>();
      for (const m of text.matchAll(PRICE_PAIR)) {
        // 메뉴 이름 뒤에 조사가 붙을 수 있어(라떼는 5,000원) 이름이 찾은 단어의 앞부분일 수 있다.
        const name = [...pricesInFacts.keys()].find(
          k => m[1].startsWith(k) || m[1].endsWith(k) || k.endsWith(m[1])
        );
        if (name && pricesInFacts.get(name) !== m[2]) {
          add({
            scene: i,
            where,
            value: m[2],
            expected: pricesInFacts.get(name),
            message: `${name} 가격이 브랜드 자료(${pricesInFacts.get(name)})와 다릅니다.`,
          });
          checkedPrices.add(m[2]);
        }
      }
      for (const m of text.matchAll(TOKEN)) {
        const v = m[0];
        if (checkedPrices.has(v)) continue;
        if (!facts.includes(squash(v)))
          add({
            scene: i,
            where,
            value: v,
            message: '브랜드 자료에 없는 값입니다. 사실인지 확인해 주세요.',
          });
      }
      for (const word of text.split(/[\s,.!?…]+/).filter(Boolean)) {
        for (const r of readings) {
          const head = word.slice(0, r.reading.length);
          if (
            head.length === r.reading.length &&
            head !== r.reading &&
            !facts.includes(head) &&
            !/\d/.test(head) &&
            distance(jamo(head), jamo(r.reading)) <= 1
          )
            add({
              scene: i,
              where,
              value: head,
              expected: r.token,
              message: `'${head}'은(는) 브랜드 자료의 '${r.token}'를 잘못 옮겼을 수 있습니다.`,
            });
        }
      }
    }
  });
  return out;
}
