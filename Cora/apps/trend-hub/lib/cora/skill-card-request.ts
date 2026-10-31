import { validateDraft, type Draft } from './model';
import type { ClientSkillUse } from './client-skills';
import { requestClientSkill, SkillIdentityError } from './client-skill-request';
export type SkillCardResult = { draft: Draft; model: string; brandRulesChanged: boolean };
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const refKeys = [
  'id',
  'clientId',
  'projectId',
  'projectVersion',
  'skillId',
  'skillVersion',
  'requestedBy',
  'createdAt',
] as const;
/** A distinct explicit action. A prepared snapshot never selects itself or schedules a generation. */
export async function requestSkillCards(
  actorId: string,
  use: ClientSkillUse,
  draft: Draft,
  instructions: string,
  {
    current,
    signal,
    fetcher = fetch,
  }: { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch }
): Promise<SkillCardResult | null> {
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
    const v: unknown = await r.json();
    if (!valid()) return null;
    if (!record(v)) throw new Error('생성 응답 형식을 확인해 주세요.');
    return { ok: r.ok, value: v };
  }
  async function session() {
    const r = await read('/api/cora/session');
    if (!r) return false;
    if (!r.ok || !record(r.value.user) || r.value.user.id !== actorId)
      throw new SkillIdentityError();
    return true;
  }
  async function binding() {
    const r = await requestClientSkill(
      actorId,
      use.clientId,
      { kind: 'read-use', id: use.id },
      { current: valid, signal, fetcher }
    );
    if (!r) return false;
    if (
      r.kind !== 'read-use' ||
      !r.skillCurrent ||
      !r.projectCurrent ||
      JSON.stringify(r.use) !== JSON.stringify(use) ||
      r.use.requestedBy !== actorId ||
      !r.use.skill.enabled
    )
      throw new Error(
        '호출 사본의 스킬·작업이 바뀌었습니다. 현재 저장본에서 사본을 다시 준비해 주세요.'
      );
    const latest = await requestClientSkill(
      actorId,
      use.clientId,
      { kind: 'read', id: use.skillId },
      { current: valid, signal, fetcher }
    );
    if (!latest) return false;
    if (
      latest.kind !== 'read' ||
      !latest.current ||
      JSON.stringify(latest.skill) !== JSON.stringify(use.skill)
    )
      throw new Error('저장 스킬 내용이 바뀌었습니다. 현재 버전을 다시 읽어 주세요.');
    return true;
  }
  async function project() {
    const r = await read('/api/cora/projects/' + encodeURIComponent(use.projectId));
    if (!r) return null;
    const p = r.value.project;
    if (
      !r.ok ||
      !record(p) ||
      p.id !== use.projectId ||
      p.version !== use.projectVersion ||
      p.clientId !== use.clientId ||
      JSON.stringify(validateDraft(p)) !== JSON.stringify(base)
    )
      throw new Error(
        '현재 입력과 저장 작업이 다릅니다. 편집 내용을 먼저 저장하고 사본을 다시 준비해 주세요.'
      );
    return JSON.stringify(p);
  }
  let base: Draft;
  try {
    if (!valid()) return null;
    base = validateDraft(draft);
    if (
      base.clientId !== use.clientId ||
      use.requestedBy !== actorId ||
      !use.skill.enabled ||
      typeof instructions !== 'string' ||
      instructions.length > 2000
    )
      throw new Error('현재 계정·고객사·스킬 입력을 확인해 주세요.');
    if (!(await binding())) return null;
    const before = await project();
    if (before === null || !(await session())) return null;
    let response: Awaited<ReturnType<typeof read>> = null,
      generationError: unknown;
    try {
      response = await read('/api/cora/generate', {
        draft: base,
        instructions,
        skillUseId: use.id,
      });
    } catch (e) {
      generationError = e;
    }
    if (!valid() || (!response && !generationError)) return null;
    if (!(await binding())) return null;
    const after = await project();
    if (after === null) return null;
    if (before !== after)
      throw new Error('생성 중 저장 작업이 바뀌었습니다. 늦은 결과를 적용하지 않습니다.');
    if (!(await session()) || !valid()) return null;
    if (generationError) throw generationError;
    if (!response) return null;
    const v = response.value;
    if (!response.ok)
      throw new Error(
        typeof v.error === 'string'
          ? v.error
          : '생성을 완료하지 못했습니다. 자동 재요청 없이 현재 문안을 유지합니다.'
      );
    if (
      !record(v.skillUse) ||
      Object.keys(v.skillUse).length !== refKeys.length ||
      refKeys.some(k => (v.skillUse as Record<string, unknown>)[k] !== use[k]) ||
      typeof v.model !== 'string' ||
      typeof v.brandRulesChanged !== 'boolean'
    )
      throw new Error('생성 결과의 호출 사본 참조를 확인해 주세요.');
    const result = validateDraft(v.draft);
    if (
      result.clientId !== use.clientId ||
      result.origin !== 'llmgw' ||
      result.workStatus !== 'draft'
    )
      throw new Error('현재 고객사의 생성 초안을 확인해 주세요.');
    return valid()
      ? { draft: result, model: v.model, brandRulesChanged: v.brandRulesChanged }
      : null;
  } catch (e) {
    if (!valid()) return null;
    throw e;
  }
}
