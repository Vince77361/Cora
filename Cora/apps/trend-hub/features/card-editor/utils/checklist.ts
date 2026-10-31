// D78 점검표(여섯 줄): 저장본 하나로 계산한다. 저장은 막지 않고 미통과만 적는다(D64·D119). 자료함에서 바로 연다(D87).
import { CARD_TEXT_LIMITS, type Draft } from './model';
import { prohibitedExpressions } from '@/lib/brand/brand-rules';

export interface CheckRow {
  id: 'text-limit' | 'caption' | 'avoid' | 'numbers' | 'cards' | 'source';
  label: string;
  pass: boolean;
  detail: string;
}
const len = (s: string) => Array.from(s).length;
/** 카드·캡션에 나온 숫자 중 자료 원문에 없는 것. */
export function unmatchedNumbers(d: Draft) {
  const material = d.brief.material.replace(/,/g, ''),
    seen = new Set<string>();
  for (const t of [...d.slides.flatMap(s => [s.headline, s.body]), d.caption])
    for (const m of t.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? [])
      if (!material.includes(m)) seen.add(m);
  return [...seen];
}
export function checklist(d: Draft): CheckRow[] {
  const over = d.slides.flatMap((s, i) => [
    ...(len(s.headline) > CARD_TEXT_LIMITS.headline
      ? [`${i + 1}번 제목 ${len(s.headline)}/${CARD_TEXT_LIMITS.headline}자`]
      : []),
    ...(len(s.body) > CARD_TEXT_LIMITS.body
      ? [`${i + 1}번 본문 ${len(s.body)}/${CARD_TEXT_LIMITS.body}자`]
      : []),
  ]);
  const cap = len(d.caption),
    avoid = d.brandRules
      ? prohibitedExpressions(
          d.brandRules,
          [...d.slides.flatMap(s => [s.headline, s.body]), d.caption].join('\n')
        )
      : [];
  const numbers = unmatchedNumbers(d),
    empty = d.slides
      .map((s, i) => (!s.headline.trim() && !s.body.trim() ? i + 1 : 0))
      .filter(Boolean);
  return [
    {
      id: 'text-limit',
      label: '글자 한도',
      pass: !over.length,
      detail: over.length
        ? over.join(', ')
        : `제목 ${CARD_TEXT_LIMITS.headline}자·본문 ${CARD_TEXT_LIMITS.body}자 이내`,
    },
    {
      id: 'caption',
      label: '캡션 길이',
      pass: cap <= CARD_TEXT_LIMITS.caption,
      detail: `${cap.toLocaleString('ko-KR')} / ${CARD_TEXT_LIMITS.caption.toLocaleString('ko-KR')}자`,
    },
    {
      id: 'avoid',
      label: '금지 표현',
      pass: !avoid.length,
      detail: d.brandRules
        ? avoid.length
          ? `발견: ${avoid.join(', ')}`
          : '브랜드 피할 표현 없음'
        : '브랜드 규칙이 없는 작업 · 피할 표현을 확인하지 못함',
    },
    {
      id: 'numbers',
      label: '숫자 대조',
      pass: !numbers.length,
      detail: numbers.length
        ? `자료에 없는 숫자: ${numbers.join(', ')}`
        : '카드·캡션의 숫자가 모두 자료에 있음',
    },
    {
      id: 'cards',
      label: '카드 장수·빈 카드',
      pass: d.slides.length >= 2 && d.slides.length <= 12 && !empty.length,
      detail: empty.length ? `빈 카드: ${empty.join(', ')}번` : `${d.slides.length}장`,
    },
    {
      id: 'source',
      label: '출처 기록',
      pass: !!d.brief.material.trim(),
      detail: d.brief.sourceUrl
        ? `자료와 링크 ${d.brief.sourceUrl}`
        : d.brief.material.trim()
          ? '자료 원문 보관(링크 없음)'
          : '자료 원문 없음',
    },
  ];
}
