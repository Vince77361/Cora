import type { AdAccount, AdBrief, AdResult, AdStrategyBrief } from './ad-creative';
import { productionChannelSelection, type StrategyBrief, type Knowledge } from './strategy-model';
import { validateDraft } from './model';
import { adDraftReference } from './ad-draft-reference';
import { SkillIdentityError } from './client-skill-request';
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
export type AdBriefView = {
  briefs: StrategyBrief[];
  brief: StrategyBrief | null;
  current: boolean;
  source: string;
};
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const positive = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
const keys = [
  'id',
  'version',
  'profileVersion',
  'brandVersion',
  'answers',
  'knowledge',
  'proposal',
] as const;
export const adBriefSnapshot = (b: StrategyBrief): AdStrategyBrief =>
  ({
    ...Object.fromEntries(keys.map(k => [k, b[k]])),
    ...productionChannelSelection(b),
  }) as AdStrategyBrief;
function parseState(v: Record<string, unknown>, clientId: string, id?: string): AdBriefView {
  if (
    !record(v.client) ||
    v.client.id !== clientId ||
    !positive(v.client.version) ||
    !Array.isArray(v.briefs) ||
    !record(v.profile) ||
    !record(v.profile.draft) ||
    !Array.isArray(v.profile.draft.knowledge)
  )
    throw new Error('현재 고객사의 브리프 응답을 확인해 주세요.');
  const briefs = v.briefs as StrategyBrief[];
  if (
    briefs.some(
      b =>
        !record(b) ||
        typeof b.id !== 'string' ||
        !positive(b.version) ||
        !positive(b.profileVersion) ||
        !positive(b.brandVersion) ||
        !record(b.answers) ||
        !Array.isArray(b.knowledge) ||
        typeof b.createdAt !== 'string'
    ) ||
    new Set(briefs.map(b => b.id)).size !== briefs.length
  )
    throw new Error('확정 방향 버전을 확인해 주세요.');
  const b = id ? briefs.find(b => b.id === id) : null;
  if (id && !b) throw new Error('선택한 확정 방향을 찾을 수 없습니다.');
  const facts = v.profile.draft.knowledge as Knowledge[];
  const current =
    !!b &&
    briefs[0]?.id === b.id &&
    b.brandVersion === v.client.version &&
    b.knowledge.every(
      k =>
        k.enabled &&
        facts.some(f => f.id === k.id && f.enabled && JSON.stringify(f) === JSON.stringify(k))
    );
  // Only selected source facts affect this snapshot. Unconfirmed answer edits do not replace the frozen brief.
  return {
    briefs,
    brief: b ?? null,
    current,
    source: JSON.stringify({
      client: v.client,
      brief: b ?? null,
      facts: b?.knowledge.map(k => facts.find(f => f.id === k.id) ?? null) ?? [],
    }),
  };
}
function transport(actorId: string, { current, signal, fetcher = fetch }: Options) {
  const valid = () => current() && !signal.aborted;
  async function read(url: string, body?: unknown) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!valid()) return null;
    const value: unknown = await r.json();
    if (!valid()) return null;
    if (!record(value)) throw new Error('광고 응답 형식을 확인해 주세요.');
    return { ok: r.ok, value };
  }
  async function session() {
    const r = await read('/api/cora/session');
    if (!r) return false;
    if (!r.ok || !record(r.value.user) || r.value.user.id !== actorId)
      throw new SkillIdentityError();
    return true;
  }
  return { valid, read, session };
}
/** Read only and explicit. Listing or inspecting a version never initiates generation. */
export async function requestAdBrief(
  actorId: string,
  clientId: string,
  id: string | undefined,
  options: Options
): Promise<AdBriefView | null> {
  const t = transport(actorId, options);
  try {
    if (!t.valid()) return null;
    if (!actorId || !clientId) throw new Error('현재 계정과 고객사를 선택해 주세요.');
    if (!(await t.session())) return null;
    const r = await t.read('/api/cora/strategy?' + new URLSearchParams({ actorId, clientId }));
    if (!r) return null;
    if (!r.ok)
      throw new Error(
        typeof r.value.error === 'string' ? r.value.error : '확정 방향을 읽지 못했습니다.'
      );
    const view = parseState(r.value, clientId, id);
    if (!(await t.session()) || !t.valid()) return null;
    return view;
  } catch (e) {
    if (!t.valid()) return null;
    throw e;
  }
}
export async function requestBriefAd(
  actorId: string,
  clientId: string,
  selected: AdBriefView,
  account: Omit<AdAccount, 'updatedAt'>,
  brief: AdBrief,
  options: Options
): Promise<AdResult | null> {
  const t = transport(actorId, options);
  try {
    if (!t.valid()) return null;
    if (!selected.current || !selected.brief)
      throw new Error('현재 확정 방향을 직접 읽고 선택해 주세요.');
    const before = await requestAdBrief(actorId, clientId, selected.brief.id, options);
    if (!before) return null;
    if (!before.current || before.source !== selected.source)
      throw new Error('확정 방향나 브랜드·선택 자료가 바뀌었습니다. 현재 버전을 다시 읽어 주세요.');
    if (!(await t.session())) return null;
    let response: Awaited<ReturnType<typeof t.read>> = null,
      failure: unknown;
    try {
      response = await t.read('/api/cora/ad-creative?' + new URLSearchParams({ clientId }), {
        action: 'generate',
        clientId,
        actorId,
        briefId: selected.brief.id,
        briefVersion: selected.brief.version,
        account,
        brief,
      });
    } catch (e) {
      failure = e;
    }
    if (!t.valid() || (!response && !failure)) return null;
    const after = await requestAdBrief(actorId, clientId, selected.brief.id, options);
    if (!after) return null;
    if (!after.current || after.source !== before.source)
      throw new Error('생성 중 브리프·브랜드·자료가 바뀌어 결과를 적용하지 않았습니다.');
    if (!(await t.session()) || !t.valid()) return null;
    if (failure) throw failure;
    if (!response) return null;
    if (!response.ok)
      throw new Error(
        typeof response.value.error === 'string'
          ? response.value.error
          : '광고 생성 실패. 입력을 유지합니다.'
      );
    const r = response.value.result;
    if (
      !record(r) ||
      r.clientId !== clientId ||
      typeof r.id !== 'string' ||
      typeof r.createdAt !== 'string' ||
      !record(r.strategyBrief) ||
      Object.keys(r.strategyBrief).length !== Object.keys(adBriefSnapshot(selected.brief)).length ||
      JSON.stringify(r.strategyBrief) !== JSON.stringify(adBriefSnapshot(selected.brief)) ||
      !record(r.account) ||
      !record(r.brief) ||
      !Array.isArray(r.concepts) ||
      r.concepts.length !== 3
    )
      throw new Error('선택한 확정 방향과 광고 결과가 다릅니다.');
    for (const item of r.concepts) {
      if (!record(item) || !record(item.concept) || !Array.isArray(item.checks))
        throw new Error('광고안 응답을 확인해 주세요.');
      const d = validateDraft(item.draft);
      if (
        d.clientId !== clientId ||
        d.origin !== 'llmgw' ||
        d.workStatus !== 'draft' ||
        d.brandRules?.version !== selected.brief.brandVersion
      )
        throw new Error('현재 고객사의 광고 초안을 확인해 주세요.');
    }
    return t.valid() ? (r as AdResult) : null;
  } catch (e) {
    if (!t.valid()) return null;
    throw e;
  }
}

/** Explicit import is read-only; provenance is attached only to the selected stored concept. */
export async function requestAdDraft(
  actorId: string,
  clientId: string,
  result: AdResult,
  conceptIndex: number,
  options: Options
) {
  const t = transport(actorId, options);
  try {
    if (!t.valid()) return null;
    if (
      (result.clientId ?? '') !== clientId ||
      !Number.isInteger(conceptIndex) ||
      conceptIndex < 0 ||
      conceptIndex >= result.concepts.length
    )
      throw new Error('선택한 고객사의 광고안을 확인해 주세요.');
    const b = result.strategyBrief;
    const before = b ? await requestAdBrief(actorId, clientId, b.id, options) : null;
    if (b && !before) return null;
    const matches = (v: AdBriefView | null) =>
      !!v?.current && !!v.brief && JSON.stringify(adBriefSnapshot(v.brief)) === JSON.stringify(b);
    if (b && !matches(before))
      throw new Error(
        '현재 확정 방향과 광고 결과가 다릅니다. 현재 버전으로 만든 광고안을 선택해 주세요.'
      );
    async function stored() {
      const r = await t.read('/api/cora/ad-creative?' + new URLSearchParams({ clientId }));
      if (!r) return false;
      if (
        !r.ok ||
        !Array.isArray(r.value.results) ||
        !r.value.results.some(
          x => record(x) && x.id === result.id && JSON.stringify(x) === JSON.stringify(result)
        )
      )
        throw new Error('저장된 광고 결과가 바뀌었습니다. 목록을 다시 읽어 주세요.');
      return true;
    }
    if (!(await t.session()) || !(await stored())) return null;
    if (b) {
      const after = await requestAdBrief(actorId, clientId, b.id, options);
      if (!after) return null;
      if (!matches(after) || after.source !== before!.source)
        throw new Error('가져오는 중 브리프·브랜드·자료가 바뀌어 초안을 적용하지 않았습니다.');
      if (!(await stored())) return null;
    }
    if (!(await t.session()) || !t.valid()) return null;
    const draft = validateDraft(result.concepts[conceptIndex].draft);
    if ((draft.clientId ?? '') !== clientId) throw new Error('광고 초안의 고객사가 다릅니다.');
    return b
      ? validateDraft({ ...draft, adBriefReference: adDraftReference(result, conceptIndex) })
      : draft;
  } catch (e) {
    if (!t.valid()) return null;
    throw e;
  }
}
