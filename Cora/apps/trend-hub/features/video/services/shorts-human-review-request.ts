import type { ShortsCandidate } from './shorts-plan-request';
import type {
  ShortsHumanFields,
  ShortsHumanReview,
} from '@/features/video/utils/shorts-human-review';
import { toErrorMessage } from '@/lib/http/errors';
export type { ShortsHumanFields, ShortsHumanReview };
export type HumanReviewScope = {
  actorId: string;
  planId: string;
  sourceId: string;
  candidateIndex: number;
  sourceHash: string;
  candidate: ShortsCandidate;
  mode: string;
};
export type HumanReviewState = {
  planId: string;
  sourceId: string;
  candidateIndex: number;
  candidate: ShortsCandidate;
  mode: string;
  planHash: string;
  sourceHash: string | null;
  sourceCurrent: boolean;
  version: number;
  scoreDefinition: string;
  scoreUncertainty: string;
  reviews: (ShortsHumanReview & { current: boolean })[];
};
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const candidateKeys = [
  'startIndex',
  'endIndex',
  'start',
  'end',
  'duration',
  'title',
  'hook',
  'reason',
  'keyword',
  'score',
] as const;
function candidateValid(v: unknown): v is ShortsCandidate {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return (
    Object.keys(o).length === candidateKeys.length &&
    candidateKeys.every(k =>
      ['title', 'hook', 'reason', 'keyword'].includes(k)
        ? typeof o[k] === 'string'
        : typeof o[k] === 'number' && Number.isFinite(o[k])
    )
  );
}
export function sameShortsCandidate(a: ShortsCandidate, b: unknown) {
  return candidateValid(b) && candidateKeys.every(k => a[k] === b[k]);
}
function fieldsValid(v: unknown): v is ShortsHumanFields {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const f = v as ShortsHumanFields;
  return (
    ['sentence', 'context', 'goal'].every(k =>
      ['good', 'needs_work', 'unreviewed'].includes(f[k as keyof ShortsHumanFields])
    ) &&
    typeof f.note === 'string' &&
    !!f.note.trim() &&
    f.note.length <= 2000 &&
    [f.sentence, f.context, f.goal].some(x => x !== 'unreviewed')
  );
}
function reviewValid(r: unknown, scope: HumanReviewScope) {
  if (!r || typeof r !== 'object') return false;
  const x = r as ShortsHumanReview;
  return (
    fieldsValid(x) &&
    typeof x.id === 'string' &&
    typeof x.createdAt === 'string' &&
    Number.isFinite(Date.parse(x.createdAt)) &&
    x.planId === scope.planId &&
    x.sourceId === scope.sourceId &&
    x.candidateIndex === scope.candidateIndex &&
    Number.isSafeInteger(x.version) &&
    x.version >= 1 &&
    x.version <= 100 &&
    hash(x.planHash) &&
    hash(x.sourceHash) &&
    candidateValid(x.candidate)
  );
}
function stateValid(v: unknown, scope: HumanReviewScope): v is HumanReviewState {
  if (!v || typeof v !== 'object') return false;
  const x = v as HumanReviewState;
  if (
    x.planId !== scope.planId ||
    x.sourceId !== scope.sourceId ||
    x.candidateIndex !== scope.candidateIndex ||
    x.mode !== scope.mode ||
    x.sourceHash !== scope.sourceHash ||
    !sameShortsCandidate(scope.candidate, x.candidate) ||
    !hash(x.planHash) ||
    typeof x.sourceCurrent !== 'boolean' ||
    !Number.isSafeInteger(x.version) ||
    x.version < 0 ||
    x.version > 100 ||
    typeof x.scoreDefinition !== 'string' ||
    !x.scoreDefinition ||
    typeof x.scoreUncertainty !== 'string' ||
    !x.scoreUncertainty ||
    !Array.isArray(x.reviews) ||
    x.reviews.length > 100
  )
    return false;
  return (
    x.reviews.every(
      (r, i) =>
        reviewValid(r, scope) &&
        typeof r.current === 'boolean' &&
        r.version <= x.version &&
        (i === 0 ? r.version === x.version : r.version < x.reviews[i - 1].version)
    ) &&
    (x.reviews.length > 0 || x.version === 0)
  );
}
/** Explicit read or one explicit save. Every awaited fetch/JSON is checked; no generation, retry or implicit assessment. */
export async function requestShortsHumanReview(
  scope: HumanReviewScope,
  action:
    { kind: 'read' } | { kind: 'save'; expected: HumanReviewState; fields: ShortsHumanFields },
  {
    current,
    signal,
    fetcher = fetch,
  }: { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch }
): Promise<HumanReviewState | null> {
  const valid = () => current() && !signal.aborted;
  if (!valid()) return null;
  if (
    !scope.actorId ||
    !hash(scope.sourceHash) ||
    !candidateValid(scope.candidate) ||
    !Number.isInteger(scope.candidateIndex) ||
    scope.candidateIndex < 0 ||
    scope.candidateIndex > 7
  )
    throw new Error('저장 추천의 원래 구간을 선택해 주세요.');
  if (
    action.kind === 'save' &&
    (!stateValid(action.expected, scope) || !fieldsValid(action.fields))
  )
    throw new Error('평가를 불러온 뒤 확인한 기준과 근거를 직접 입력해 주세요.');
  const url =
    '/api/cora/video-shorts?planId=' +
    encodeURIComponent(scope.planId) +
    '&candidateIndex=' +
    scope.candidateIndex;
  async function read(url: string, data?: Record<string, unknown>) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: data ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
      headers: data ? { 'Content-Type': 'application/json' } : undefined,
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok) throw new Error(toErrorMessage(v, '현재 평가를 확인하지 못했습니다.'));
    return v;
  }
  async function session() {
    const v = await read('/api/cora/session');
    if (!v) return false;
    if (v.user?.id !== scope.actorId)
      throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
    return true;
  }
  async function context() {
    const v = await read(url);
    if (!v) return null;
    if (!stateValid(v, scope))
      throw new Error('저장 추천 구간과 평가 응답이 다릅니다. 다시 확인해 주세요.');
    return v;
  }
  if (!(await session())) return null;
  const before = await context();
  if (!before) return null;
  if (!(await session())) return null;
  if (action.kind === 'read') return valid() ? before : null;
  if (
    !before.sourceCurrent ||
    before.planHash !== action.expected.planHash ||
    before.version !== action.expected.version
  )
    throw new Error('추천 원본·자막 또는 평가 버전이 바뀌었습니다. 저장하지 않았습니다.');
  let saved: unknown;
  try {
    const v = await read('/api/cora/video-shorts', {
      action: 'human-review',
      planId: scope.planId,
      candidateIndex: scope.candidateIndex,
      expectedVersion: before.version,
      planHash: before.planHash,
      fields: action.fields,
    });
    if (!v) return null;
    saved = v.review;
  } catch (e) {
    if (!valid() || !(await session())) return null;
    const latest = await context();
    if (!latest || !(await session())) return null;
    throw e;
  }
  if (!reviewValid(saved, scope))
    throw new Error(
      '저장 응답을 확인하지 못했습니다. 입력을 보존합니다. 평가를 자동으로 다시 저장하지 않습니다.'
    );
  const r = saved as ShortsHumanReview;
  if (
    r.version !== before.version + 1 ||
    r.planHash !== before.planHash ||
    r.sourceHash !== scope.sourceHash ||
    !sameShortsCandidate(scope.candidate, r.candidate) ||
    ['sentence', 'context', 'goal', 'note'].some(
      k => r[k as keyof ShortsHumanFields] !== action.fields[k as keyof ShortsHumanFields]
    )
  )
    throw new Error('저장 응답이 입력과 다릅니다. 입력을 보존합니다.');
  const after = await context();
  if (!after || !(await session())) return null;
  if (
    !after.sourceCurrent ||
    after.planHash !== before.planHash ||
    !after.reviews.some(
      x =>
        x.id === r.id &&
        JSON.stringify({ ...x, current: undefined }) ===
          JSON.stringify({ ...r, current: undefined })
    )
  )
    throw new Error('저장 뒤 추천 원본이나 평가를 확인하지 못했습니다. 입력을 보존합니다.');
  return valid() ? after : null;
}
