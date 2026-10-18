import { unexpectedValues } from '../lib/text.mjs';
import { FORMATS } from '../lib/manifest.mjs';

// 띄어쓰기는 낱말 경계로 남긴다. 공백을 지우고 비교하면 '16,900원 두 가지' 가 '원두' 로 붙는다.
const spaced = s => (s ?? '').normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').toLowerCase();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// 용어 안의 띄어쓰기는 있어도 없어도 같은 용어로 본다('연산 루틴' = '연산루틴').
const has = (text, term) => new RegExp(spaced(term).trim().split(' ').map(esc).join('\\s*')).test(text);

export function layer1({ manifest, brief, others, texts, ocrTexts = [], probe }) {
  const failures = [];
  // 낭독 문장은 숫자를 한글로 읽어 값 대조는 못 하지만, 다른 브랜드 용어·피할 표현은 검사한다.
  const narration = (manifest.video?.sentences ?? []).map(s => s.narration ?? '');
  const all = [...texts, ...ocrTexts, ...narration].join(' \n ');
  const extra = [...new Set([...texts.flatMap(t => unexpectedValues(t, brief)), ...ocrTexts.flatMap(t => unexpectedValues(t, brief, { ocr: true }))])];
  if (extra.length) failures.push({ check: 'facts', detail: extra });
  const flat = spaced(all);
  const mixed = others.flatMap(o => [o.brand, ...o.uniqueTerms]).filter(term => has(flat, term));
  if (mixed.length) failures.push({ check: 'brandMix', detail: mixed });
  const avoid = brief.avoid.filter(term => has(flat, term));
  if (avoid.length) failures.push({ check: 'avoid', detail: avoid });
  const f = FORMATS[manifest.format];
  if (manifest.format === 'card') {
    const n = probe.cards.length;
    if (n < f.min || n > f.max) failures.push({ check: 'spec', detail: `장수 ${n}` });
    probe.cards.forEach((c, i) => { if (c.width !== f.width || c.height !== f.height) failures.push({ check: 'spec', detail: `카드 ${i + 1} 크기 ${c.width}x${c.height}` }); });
    if (!manifest.caption?.trim()) failures.push({ check: 'spec', detail: '캡션 없음' });
  } else {
    if (probe.width !== f.width || probe.height !== f.height) failures.push({ check: 'spec', detail: `해상도 ${probe.width}x${probe.height}` });
    if (Math.abs(probe.fps - f.fps) > 0.01) failures.push({ check: 'spec', detail: `fps ${probe.fps}` });
    if (probe.duration < f.minSec || probe.duration > f.maxSec) failures.push({ check: 'spec', detail: `길이 ${probe.duration.toFixed(1)}초` });
    if (!probe.hasAudio) failures.push({ check: 'spec', detail: '오디오 없음' });
    const digits = manifest.video.sentences.filter(s => /[0-9]/.test(s.narration)).map(s => s.narration);
    if (digits.length) failures.push({ check: 'narrationDigits', detail: digits });
  }
  return { pass: failures.length === 0, failures };
}
