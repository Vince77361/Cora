import type { ClientSkill, ClientSkillUse, SkillFields } from './client-skills';
export type SkillRequest =
  | { kind: 'list' }
  | { kind: 'read'; id: string; version?: number }
  | { kind: 'save'; fields: SkillFields; id?: string; expectedVersion?: number }
  | { kind: 'prepare'; skill: ClientSkill; projectId: string; projectVersion: number }
  | { kind: 'read-use'; id: string };
export type SkillResult =
  | { kind: 'list'; skills: ClientSkill[] }
  | { kind: 'read'; skill: ClientSkill; currentVersion: number; current: boolean }
  | { kind: 'save'; skill: ClientSkill }
  | { kind: 'prepare'; use: ClientSkillUse }
  | { kind: 'read-use'; use: ClientSkillUse; skillCurrent: boolean; projectCurrent: boolean };
export class SkillIdentityError extends Error {
  constructor() {
    super('로그인이 바뀌었습니다. 현재 계정에서 작업을 다시 열어 주세요.');
  }
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const ver = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
function fields(value: unknown): SkillFields {
  if (!record(value)) throw new Error('스킬 응답 형식을 확인해 주세요.');
  for (const [key, max, required] of [
    ['name', 80, true],
    ['procedure', 2000, true],
    ['template', 2000, false],
    ['prohibited', 2000, false],
    ['checklist', 2000, true],
  ] as const) {
    const v = value[key];
    if (typeof v !== 'string' || v.length > max || (required && !v.trim()))
      throw new Error('스킬 이름·절차·검수 기준을 확인해 주세요.');
  }
  if (typeof value.enabled !== 'boolean') throw new Error('스킬 사용 설정을 확인해 주세요.');
  return {
    name: String(value.name).trim(),
    procedure: String(value.procedure),
    template: String(value.template),
    prohibited: String(value.prohibited),
    checklist: String(value.checklist),
    enabled: value.enabled,
  };
}
export function browserSkill(value: unknown, clientId: string): ClientSkill {
  const f = fields(value);
  if (
    !record(value) ||
    !uuid(value.id) ||
    value.clientId !== clientId ||
    !ver(value.version) ||
    value.version > 100 ||
    !uuid(value.changedBy) ||
    typeof value.changedAt !== 'string' ||
    value.changedAt.length > 40 ||
    !Number.isFinite(Date.parse(value.changedAt))
  )
    throw new Error('현재 고객사의 스킬 버전을 확인해 주세요.');
  return {
    ...f,
    id: value.id,
    clientId,
    version: value.version,
    changedBy: value.changedBy,
    changedAt: value.changedAt,
  };
}
const sameSkill = (a: ClientSkill, b: ClientSkill) =>
  [
    'id',
    'clientId',
    'version',
    'name',
    'procedure',
    'template',
    'prohibited',
    'checklist',
    'enabled',
    'changedBy',
    'changedAt',
  ].every(k => a[k as keyof ClientSkill] === b[k as keyof ClientSkill]);
function browserUse(value: unknown, clientId: string): ClientSkillUse {
  if (
    !record(value) ||
    !uuid(value.id) ||
    value.clientId !== clientId ||
    !uuid(value.projectId) ||
    !ver(value.projectVersion) ||
    !uuid(value.skillId) ||
    !ver(value.skillVersion) ||
    !uuid(value.requestedBy) ||
    typeof value.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(value.createdAt))
  )
    throw new Error('호출 사본을 확인해 주세요.');
  const skill = browserSkill(value.skill, clientId);
  if (skill.id !== value.skillId || skill.version !== value.skillVersion)
    throw new Error('호출 사본의 스킬 버전이 다릅니다.');
  return {
    id: value.id,
    clientId,
    projectId: value.projectId,
    projectVersion: value.projectVersion,
    skillId: value.skillId,
    skillVersion: value.skillVersion,
    skill,
    requestedBy: value.requestedBy,
    createdAt: value.createdAt,
  };
}
/** Explicit UI operation only. Every await is fenced by the caller's generation/dirty/live state; no automatic retry. */
export async function requestClientSkill(
  actorId: string,
  clientId: string,
  operation: SkillRequest,
  {
    current,
    signal,
    fetcher = fetch,
  }: { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch }
): Promise<SkillResult | null> {
  const valid = () => current() && !signal.aborted;
  async function read(url: string, body?: Record<string, unknown>) {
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
    if (!record(v)) throw new Error('응답 형식을 확인해 주세요.');
    if (!r.ok)
      throw new Error(
        typeof v.error === 'string'
          ? v.error
          : '응답을 확인하지 못했습니다. 자동 재요청 없이 목록을 다시 확인해 주세요.'
      );
    return v;
  }
  async function session() {
    const v = await read('/api/cora/session');
    if (!v) return false;
    if (!record(v.user) || v.user.id !== actorId) throw new SkillIdentityError();
    return true;
  }
  const url = (params: Record<string, string> = {}) =>
    '/api/cora/client-skills?' + new URLSearchParams({ clientId, ...params });
  try {
    if (!valid()) return null;
    if (!uuid(clientId) || !uuid(actorId)) throw new Error('고객사와 계정을 확인해 주세요.');
    if (!(await session())) return null;
    let result: SkillResult;
    if (operation.kind === 'list') {
      const v = await read(url());
      if (!v) return null;
      if (v.clientId !== clientId || !Array.isArray(v.skills) || v.skills.length > 30)
        throw new Error('고객사 스킬 목록을 확인해 주세요.');
      result = { kind: 'list', skills: v.skills.map(x => browserSkill(x, clientId)) };
    } else if (operation.kind === 'read') {
      if (
        !uuid(operation.id) ||
        (operation.version !== undefined && (!ver(operation.version) || operation.version > 100))
      )
        throw new Error('읽을 스킬 버전을 선택해 주세요.');
      const v = await read(
        url({
          id: operation.id,
          ...(operation.version !== undefined ? { version: String(operation.version) } : {}),
        })
      );
      if (!v) return null;
      const skill = browserSkill(v.skill, clientId);
      if (
        skill.id !== operation.id ||
        !ver(v.currentVersion) ||
        v.currentVersion > 100 ||
        v.currentVersion < skill.version ||
        typeof v.current !== 'boolean' ||
        v.current !== (v.currentVersion === skill.version) ||
        (operation.version !== undefined && skill.version !== operation.version)
      )
        throw new Error('선택한 스킬 버전과 응답이 다릅니다.');
      result = { kind: 'read', skill, currentVersion: v.currentVersion, current: v.current };
    } else if (operation.kind === 'save') {
      const f = fields(operation.fields);
      if (operation.id !== undefined && (!uuid(operation.id) || !ver(operation.expectedVersion)))
        throw new Error('저장할 스킬 버전을 확인해 주세요.');
      const v = await read(url(), {
        action: 'save',
        clientId,
        fields: f,
        ...(operation.id ? { id: operation.id, expectedVersion: operation.expectedVersion } : {}),
      });
      if (!v) return null;
      const skill = browserSkill(v.skill, clientId);
      if (
        skill.changedBy !== actorId ||
        (operation.id && skill.id !== operation.id) ||
        skill.version !== (operation.id ? operation.expectedVersion! + 1 : 1) ||
        Object.keys(f).some(k => skill[k as keyof SkillFields] !== f[k as keyof SkillFields])
      )
        throw new Error(
          '저장 응답이 현재 입력과 다릅니다. 자동 재저장 없이 목록을 다시 확인해 주세요.'
        );
      result = { kind: 'save', skill };
    } else if (operation.kind === 'read-use') {
      if (!uuid(operation.id)) throw new Error('읽을 호출 사본 ID를 확인해 주세요.');
      const v = await read(url({ useId: operation.id }));
      if (!v) return null;
      const use = browserUse(v.use, clientId);
      if (
        use.id !== operation.id ||
        typeof v.skillCurrent !== 'boolean' ||
        typeof v.projectCurrent !== 'boolean'
      )
        throw new Error('선택한 호출 사본을 확인해 주세요.');
      result = {
        kind: 'read-use',
        use,
        skillCurrent: v.skillCurrent,
        projectCurrent: v.projectCurrent,
      };
    } else {
      const selected = browserSkill(operation.skill, clientId);
      if (!selected.enabled || !uuid(operation.projectId) || !ver(operation.projectVersion))
        throw new Error('사용 가능한 스킬과 저장한 작업 버전을 확인해 주세요.');
      const v = await read(url({ id: selected.id }));
      if (!v) return null;
      const latest = browserSkill(v.skill, clientId);
      if (
        v.current !== true ||
        v.currentVersion !== selected.version ||
        !sameSkill(latest, selected)
      )
        throw new Error('스킬이 바뀌었거나 사용 중지됐습니다. 현재 버전을 다시 읽어 주세요.');
      const projectUrl = '/api/cora/projects/' + encodeURIComponent(operation.projectId),
        before = await read(projectUrl);
      if (!before) return null;
      if (
        !record(before.project) ||
        before.project.id !== operation.projectId ||
        before.project.clientId !== clientId ||
        before.project.version !== operation.projectVersion
      )
        throw new Error('현재 저장 작업의 고객사·버전이 바뀌었습니다. 작업을 다시 열어 주세요.');
      const source = JSON.stringify(before.project);
      if (!(await session())) return null;
      const saved = await read(url(), {
        action: 'prepare-use',
        clientId,
        id: selected.id,
        expectedVersion: selected.version,
        projectId: operation.projectId,
        projectVersion: operation.projectVersion,
      });
      if (!saved) return null;
      const use = browserUse(saved.use, clientId);
      if (
        use.projectId !== operation.projectId ||
        use.projectVersion !== operation.projectVersion ||
        use.requestedBy !== actorId ||
        !sameSkill(use.skill, selected)
      )
        throw new Error(
          '호출 사본이 현재 선택과 다릅니다. 자동 재요청 없이 저장 기록을 확인해 주세요.'
        );
      const checked = await read(url({ useId: use.id }));
      if (!checked) return null;
      if (
        checked.skillCurrent !== true ||
        checked.projectCurrent !== true ||
        JSON.stringify(browserUse(checked.use, clientId)) !== JSON.stringify(use)
      )
        throw new Error(
          '호출 준비 뒤 스킬 또는 작업이 바뀌었습니다. 사본은 과거 기록으로만 확인해 주세요.'
        );
      const after = await read(projectUrl);
      if (!after) return null;
      if (JSON.stringify(after.project) !== source)
        throw new Error('호출 준비 중 저장 작업이 바뀌었습니다. 현재 작업을 다시 확인해 주세요.');
      result = { kind: 'prepare', use };
    }
    if (!(await session()) || !valid()) return null;
    return result;
  } catch (e) {
    if (!valid()) return null;
    throw e;
  }
}
