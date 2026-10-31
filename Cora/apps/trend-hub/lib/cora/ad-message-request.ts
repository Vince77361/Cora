import type { AdResult } from './ad-creative';
import { validateDraft } from './model';
import { inspectAdMessages } from './ad-message-comparison';
import { SkillIdentityError } from './client-skill-request';
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export type AdMessageView = ReturnType<typeof inspectAdMessages> & {
  resultId: string;
  createdAt: string;
};
/** Explicit historical inspection only. It does not certify the current brief or authorize generation. */
export async function requestAdMessages(
  actorId: string,
  clientId: string,
  result: AdResult,
  { current, signal, fetcher = fetch }: Options
): Promise<AdMessageView | null> {
  const source = JSON.stringify(result),
    valid = () => current() && !signal.aborted && JSON.stringify(result) === source;
  async function read(url: string) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
    });
    if (!valid()) return null;
    const value: unknown = await r.json();
    if (!valid()) return null;
    if (!record(value)) throw new Error('광고 비교 응답을 확인해 주세요.');
    return { ok: r.ok, value };
  }
  async function session() {
    const r = await read('/api/cora/session');
    if (!r) return false;
    if (!r.ok || !record(r.value.user) || r.value.user.id !== actorId)
      throw new SkillIdentityError();
    return true;
  }
  async function stored() {
    const r = await read('/api/cora/ad-creative?' + new URLSearchParams({ clientId }));
    if (!r) return false;
    if (!r.ok || (r.value.clientId ?? '') !== clientId || !Array.isArray(r.value.results))
      throw new Error('현재 고객사의 저장 광고안을 읽지 못했습니다.');
    const matches = r.value.results.filter(x => record(x) && x.id === result.id);
    if (matches.length !== 1 || JSON.stringify(matches[0]) !== source)
      throw new Error('저장 광고안이 바뀌었습니다. 결과 목록을 다시 읽어 주세요.');
    return true;
  }
  try {
    if (!valid()) return null;
    if (
      !actorId ||
      !result.id ||
      typeof result.createdAt !== 'string' ||
      (result.clientId ?? '') !== clientId ||
      !Array.isArray(result.concepts) ||
      result.concepts.length !== 3
    )
      throw new Error('비교할 저장 광고안을 직접 선택해 주세요.');
    for (const item of result.concepts) {
      if (
        !record(item) ||
        !record(item.concept) ||
        typeof item.concept.name !== 'string' ||
        typeof item.concept.hook !== 'string' ||
        typeof item.concept.caption !== 'string' ||
        !Array.isArray(item.concept.slides) ||
        item.concept.slides.some(
          s => !record(s) || typeof s.headline !== 'string' || typeof s.body !== 'string'
        )
      )
        throw new Error('광고안 문안을 확인해 주세요.');
      const draft = validateDraft(item.draft);
      if ((draft.clientId ?? '') !== clientId) throw new Error('광고 초안의 고객사가 다릅니다.');
    }
    if (!(await session()) || !(await stored())) return null;
    const comparison = inspectAdMessages(result);
    if (!(await session()) || !(await stored()) || !(await session()) || !valid()) return null;
    return { ...comparison, resultId: result.id, createdAt: result.createdAt };
  } catch (e) {
    if (!valid()) return null;
    if (!(e instanceof SkillIdentityError) && !(await session())) return null;
    if (!valid()) return null;
    throw e;
  }
}
