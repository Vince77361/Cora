import { toErrorMessage } from '@/lib/http/errors';
export interface ShortsPlanInput {
  theme: string;
  custom?: string;
  count: number;
  minSec: number;
  maxSec: number;
  audience?: string;
  rangeStart?: number;
  rangeEnd?: number;
}
export interface ShortsCandidate {
  startIndex: number;
  endIndex: number;
  start: number;
  end: number;
  duration: number;
  title: string;
  hook: string;
  reason: string;
  keyword: string;
  score: number;
}
export interface BrowserShortsPlan {
  id: string;
  sourceId: string;
  mode: string;
  theme: string;
  input: ShortsPlanInput;
  candidates: ShortsCandidate[];
  rejected: string[];
  provider: string | null;
  createdAt: string;
  sourceHash?: string | null;
  sourceCurrent?: boolean;
}
export function shortsRange(start: string, end: string, duration: number) {
  if (start === '' && end === '') return {};
  const a = Number(start),
    b = Number(end);
  if (
    !start.trim() ||
    !end.trim() ||
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    a < 0 ||
    b <= a ||
    b > duration
  )
    throw new Error('추출 구간의 시작·끝을 원본 길이 안에서 함께 입력해 주세요.');
  return { rangeStart: a, rangeEnd: b };
}
export function assertShortsCandidates(
  input: ShortsPlanInput,
  candidates: Pick<ShortsCandidate, 'start' | 'end'>[],
  duration: number
) {
  if (!candidates.length) throw new Error('조건에 맞는 추천 구간이 없습니다.');
  const lo = input.rangeStart ?? 0,
    hi = input.rangeEnd ?? duration;
  for (const c of candidates) {
    const n = c.end - c.start;
    if (
      !Number.isFinite(c.start) ||
      !Number.isFinite(c.end) ||
      c.start < lo ||
      c.end > hi ||
      n < input.minSec ||
      n > input.maxSec
    )
      throw new Error('수정한 구간이 추천 범위 또는 최소·최대 길이를 벗어났습니다.');
  }
}
/** One explicit plan request, or a read of a selected saved plan. No automatic generation/retry. */
export async function requestShortsPlan(
  actorId: string,
  sourceId: string,
  input: ShortsPlanInput,
  mode: 'ai' | 'rules' | { savedId: string },
  {
    current,
    signal,
    fetcher = fetch,
  }: { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch }
): Promise<BrowserShortsPlan | null> {
  const valid = () => current() && !signal.aborted;
  async function read(url: string, body?: Record<string, unknown>) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok) throw new Error(toErrorMessage(v, '현재 숏츠 자료를 확인하지 못했습니다.'));
    return v;
  }
  async function session() {
    const v = await read('/api/cora/session');
    if (!v) return false;
    if (v.user?.id !== actorId)
      throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
    return true;
  }
  if (!valid() || !(await session())) return null;
  const url = '/api/cora/video-sources/' + encodeURIComponent(sourceId),
    source = await read(url);
  if (!source) return null;
  if (
    source.source?.id !== sourceId ||
    source.source.status !== 'ready' ||
    !Array.isArray(source.segments) ||
    !source.segments.length
  )
    throw new Error('현재 원본 영상·자막을 확인해 주세요.');
  const before = JSON.stringify(source);
  if (!(await session())) return null;
  const result =
    typeof mode === 'string'
      ? await read('/api/cora/video-shorts', { action: 'plan', mode, sourceId, ...input })
      : await read('/api/cora/video-shorts?sourceId=' + encodeURIComponent(sourceId));
  if (!result) return null;
  const plan = (
    typeof mode === 'string'
      ? result.plan
      : result.plans?.find((p: BrowserShortsPlan) => p.id === mode.savedId)
  ) as BrowserShortsPlan | undefined;
  if (
    !plan ||
    plan.sourceId !== sourceId ||
    !plan.input ||
    !Array.isArray(plan.candidates) ||
    !Array.isArray(plan.rejected)
  )
    throw new Error('현재 원본의 저장 추천을 찾을 수 없습니다.');
  if (plan.sourceCurrent !== true)
    throw new Error(
      '추천 당시의 원본 영상·자막을 확인할 수 없거나 바뀌었습니다. 현재 자료로 새 추천을 요청해 주세요.'
    );
  if (typeof mode === 'string') {
    const expected = {
      ...input,
      count: Math.round(input.count),
      minSec: Math.round(input.minSec),
      maxSec: Math.round(input.maxSec),
      custom: (input.custom ?? '').trim().slice(0, 200),
      audience: (input.audience ?? '').slice(0, 100),
    };
    if (
      plan.mode !== mode ||
      ['theme', 'custom', 'audience', 'count', 'minSec', 'maxSec', 'rangeStart', 'rangeEnd'].some(
        k => plan.input[k as keyof ShortsPlanInput] !== expected[k as keyof ShortsPlanInput]
      )
    )
      throw new Error('추천 입력이 현재 요청과 다릅니다.');
  }
  assertShortsCandidates(plan.input, plan.candidates, source.source.duration);
  const latest = await read(url);
  if (!latest) return null;
  if (JSON.stringify(latest) !== before)
    throw new Error('원본 영상·자막이 바뀌었습니다. 추천을 적용하지 않았습니다.');
  if (!(await session()) || !valid()) return null;
  return plan;
}
