import type { ClientInput } from './clients';
export const brandFields = {
  name: { label: '브랜드 이름', max: 80 },
  audience: { label: '주요 독자', max: 160 },
  goal: { label: '브랜드 목표', max: 200 },
  voice: { label: '말투', max: 2000 },
  visualRules: { label: '시각 규칙', max: 2000 },
  pillars: { label: '주요 주제', max: 2000 },
  avoid: { label: '피할 표현', max: 2000 },
  accent: { label: '강조 색상', max: 7 },
} as const;
export type BrandField = keyof typeof brandFields;
export type ReviewSource = {
  id: string;
  title: string;
  text: string;
  url: string;
  kind: 'knowledge' | 'human_dialogue';
};
export type BrandChange = {
  field: BrandField;
  value: string;
  reason: string;
  basis: 'source' | 'suggestion';
  citations: { sourceId: string; quote: string }[];
};
export type BrandReviewResult = { summary: string; changes: BrandChange[]; questions: string[] };
export type BrandReview = {
  id: string;
  requestKey: string;
  kind: 'profile' | 'memory';
  method?: 'ai' | 'human';
  contract?: 'extractive-memory-v1';
  profileVersion: number;
  brandVersion: number;
  revision: number;
  status: 'running' | 'succeeded' | 'failed' | 'stale';
  decision: 'pending' | 'applied' | 'dismissed';
  sources: ReviewSource[];
  result: BrandReviewResult | null;
  errorCode: string | null;
  errorDetail?: string | null;
  appliedVersion: number | null;
  applied: { field: BrandField; before: string; after: string }[];
  createdAt: string;
};
export type BrandChoice = { field: BrandField; value: string; selected: boolean };
export type ManualMemory = { sourceId: string; field: BrandField; quote: string; value: string };
export function validateManualMemory(
  v: unknown,
  kind: BrandReview['kind'] = 'memory'
): ManualMemory {
  const x = v as ManualMemory;
  if (
    !x ||
    !(kind === 'profile'
      ? Object.hasOwn(brandFields, x.field)
      : ['voice', 'pillars', 'avoid', 'visualRules'].includes(x.field)) ||
    typeof x.sourceId !== 'string' ||
    x.sourceId.length > 100 ||
    typeof x.quote !== 'string' ||
    x.quote.length > 700 ||
    typeof x.value !== 'string' ||
    x.value.length > 2000
  )
    throw new Error('직접 기억의 복구 형식을 확인해 주세요.');
  return { sourceId: x.sourceId, field: x.field, quote: x.quote, value: x.value };
}
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
function exact(v: Record<string, unknown>, keys: string[]) {
  if (Object.keys(v).some(k => !keys.includes(k)))
    throw new Error('지원하지 않는 브랜드 변경 항목입니다.');
}
export function brandValue(field: unknown, value: unknown) {
  if (typeof field !== 'string' || !Object.hasOwn(brandFields, field))
    throw new Error('지원하지 않는 브랜드 필드입니다.');
  if (
    typeof value !== 'string' ||
    value.length > brandFields[field as BrandField].max ||
    !value.trim()
  )
    throw new Error('브랜드 제안의 길이와 내용을 확인해 주세요.');
  const v = value.trim();
  if (field === 'accent' && !/^#[a-f0-9]{6}$/i.test(v))
    throw new Error('색상은 #RRGGBB 형식이어야 합니다.');
  return { field: field as BrandField, value: v };
}
export function validateBrandReview(
  v: unknown,
  sources: ReviewSource[],
  kind: BrandReview['kind']
): BrandReviewResult {
  if (!object(v)) throw new Error('브랜드 제안 형식을 확인해 주세요.');
  exact(v, ['summary', 'changes', 'questions']);
  if (
    typeof v.summary !== 'string' ||
    !v.summary.trim() ||
    v.summary.length > 2000 ||
    !Array.isArray(v.changes) ||
    v.changes.length > 8 ||
    !Array.isArray(v.questions) ||
    v.questions.length > 5
  )
    throw new Error('브랜드 제안의 내용과 한도를 확인해 주세요.');
  const changes = v.changes.map(x => {
    if (!object(x)) throw new Error('브랜드 변경안 형식을 확인해 주세요.');
    exact(x, ['field', 'value', 'reason', 'basis', 'citations']);
    const c = brandValue(x.field, x.value);
    if (kind === 'memory' && !['voice', 'pillars', 'avoid', 'visualRules'].includes(c.field))
      throw new Error('기억 후보로 변경할 수 없는 필드입니다.');
    if (
      typeof x.reason !== 'string' ||
      !x.reason.trim() ||
      x.reason.length > 1000 ||
      !['source', 'suggestion'].includes(String(x.basis)) ||
      !Array.isArray(x.citations) ||
      !x.citations.length ||
      x.citations.length > 3
    )
      throw new Error('변경 이유와 원문 근거를 확인해 주세요.');
    const citations = x.citations.map(q => {
      if (!object(q)) throw new Error('근거 형식을 확인해 주세요.');
      exact(q, ['sourceId', 'quote']);
      const source = sources.find(s => s.id === q.sourceId);
      if (
        !source ||
        typeof q.quote !== 'string' ||
        q.quote.trim().length < 5 ||
        q.quote.length > 700 ||
        !source.text.includes(q.quote)
      )
        throw new Error('존재하는 원문의 정확한 인용이 필요합니다.');
      return { sourceId: source.id, quote: q.quote };
    });
    return { ...c, reason: x.reason.trim(), basis: x.basis as BrandChange['basis'], citations };
  });
  if (new Set(changes.map(c => c.field)).size !== changes.length)
    throw new Error('브랜드 필드가 중복됐습니다.');
  const questions = v.questions.map(q => {
    if (typeof q !== 'string' || !q.trim() || q.length > 500)
      throw new Error('추가 질문 형식을 확인해 주세요.');
    return q.trim();
  });
  return { summary: v.summary.trim(), changes, questions };
}
export function selectedBrandChanges(v: unknown, offer: BrandReviewResult) {
  if (!Array.isArray(v) || !v.length || v.length > 8)
    throw new Error('반영할 브랜드 항목을 선택해 주세요.');
  const changes = v.map(x => {
    if (!object(x)) throw new Error('선택 형식을 확인해 주세요.');
    exact(x, ['field', 'value']);
    const c = brandValue(x.field, x.value);
    if (!offer.changes.some(o => o.field === c.field))
      throw new Error('제안하지 않은 브랜드 필드입니다.');
    return c;
  });
  if (new Set(changes.map(c => c.field)).size !== changes.length)
    throw new Error('선택한 필드가 중복됐습니다.');
  return changes;
}
export function patchedBrand(
  c: ClientInput,
  changes: { field: BrandField; value: string }[],
  id: string
) {
  return {
    ...c,
    ...Object.fromEntries(changes.map(x => [x.field, x.value])),
    ruleEvidence: `사람이 검수한 브랜드 제안 ${id}`,
    changeNote: '자료/대화 기반 후보에서 선택한 필드만 검수 후 반영',
  };
}
export function validateBrandChoices(v: unknown): Record<string, BrandChoice[]> {
  if (!object(v) || Object.keys(v).length > 20)
    throw new Error('브랜드 수정 복구 기록을 확인해 주세요.');
  const out: Record<string, BrandChoice[]> = {};
  for (const [id, rows] of Object.entries(v)) {
    if (id.length > 80 || !Array.isArray(rows) || rows.length > 8)
      throw new Error('복구 한도를 확인해 주세요.');
    out[id] = rows.map(x => {
      if (!object(x) || typeof x.selected !== 'boolean')
        throw new Error('복구 형식을 확인해 주세요.');
      if (
        typeof x.field !== 'string' ||
        !Object.hasOwn(brandFields, x.field) ||
        typeof x.value !== 'string' ||
        x.value.length > brandFields[x.field as BrandField].max
      )
        throw new Error('복구 필드와 길이를 확인해 주세요.');
      return { field: x.field as BrandField, value: x.value, selected: x.selected };
    });
    if (new Set(out[id].map(x => x.field)).size !== out[id].length)
      throw new Error('복구 필드가 중복됐습니다.');
  }
  return out;
}

/** Limited numeric grounding for new AI profiles; exact source text is not a truth certificate.
 * Human-authored candidates, questions and existing historical records retain their contract. */
export function validateAIProfileNumbers(result: BrandReviewResult) {
  const quantity = String.raw`\d[\d,]*(?:\.\d+)?\s*(?:(?:천만|백만|조|억|만|천|백)\s*)?`;
  const patterns = [
    new RegExp(
      String.raw`(?:매출(?:액)?|revenue|sales)[^\d\n.!?。;]{0,32}?${quantity}(?:원|달러|USD|KRW|%)`,
      'gi'
    ),
    new RegExp(
      String.raw`(?:누적\s*)?(?:고객|사용자|회원)[^\d\n.!?。;]{0,24}?${quantity}(?:명|개|곳|건)`,
      'gi'
    ),
    new RegExp(String.raw`${quantity}(?:명|개|곳)\s*(?:의\s*)?(?:고객|사용자|회원)`, 'gi'),
  ];
  const normalized = (text: string) => text.replace(/\s+/g, '').toLowerCase();
  const check = (text: string, citations: BrandChange['citations']) => {
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        const claim = normalized(match[0]);
        if (!citations.some(c => normalized(c.quote).includes(claim)))
          throw new Error(
            '매출·고객 수치에는 해당 표현이 포함된 첨부 원문 인용이 필요합니다. 수치를 빼거나 질문으로 남겨 주세요.'
          );
      }
    }
  };
  for (const change of result.changes) {
    check(change.value, change.citations);
    check(change.reason, change.citations);
  }
  check(
    result.summary,
    result.changes.flatMap(c => c.citations)
  );
  return result;
}
