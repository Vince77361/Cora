import type { AccessibleClient } from './clients';
import type { StrategyProfile, StrategyBrief, Proposal } from './strategy-model';
import { strategyNext, type NextTask } from './strategy-next';

export type NextSavedContext = {
  client: AccessibleClient;
  profile: StrategyProfile;
  briefs: StrategyBrief[];
  proposal: Proposal | null;
};
export type NextScope = { actorId: string; clientId: string; saved: NextSavedContext };
export type NextItem = NextTask & {
  basisHash: string;
  version: number;
  state: 'active' | 'held';
  changedAt: string | null;
};
export type NextList = {
  format: 'cora-next-task-holds-v1';
  actorId: string;
  clientId: string;
  canDecide: boolean;
  contextHash: string;
  profileVersion: number;
  brandVersion: number;
  active: NextItem[];
  held: NextItem[];
};
export type NextSelection = { contextHash: string; task: NextItem };
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const changed =
  '저장된 방향이나 추천 상태가 바뀌었습니다. 저장본을 새로고침한 뒤 보류 상태를 다시 조회해 주세요.';
const invalid = '추천 응답을 확인하지 못했습니다. 보류 상태를 다시 조회해 주세요.';
const hash = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{1,80}$/.test(v);
const stamp = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
const taskShape = (v: NextTask) =>
  JSON.stringify([v.id, v.title, v.reason, v.target, v.required, v.question ?? null]);
const selectedShape = (v: NextItem) =>
  JSON.stringify([taskShape(v), v.basisHash, v.version, v.state, v.changedAt]);
export const nextSavedKey = (v: NextSavedContext) =>
  JSON.stringify({ client: v.client, profile: v.profile, briefs: v.briefs, proposal: v.proposal });
function listOf(value: unknown, s: NextScope): NextList {
  const v = value as NextList;
  if (
    !v ||
    v.format !== 'cora-next-task-holds-v1' ||
    v.actorId !== s.actorId ||
    v.clientId !== s.clientId ||
    v.canDecide !== (s.saved.client.access === 'owner') ||
    !hash(v.contextHash) ||
    v.profileVersion !== s.saved.profile.version ||
    v.brandVersion !== s.saved.client.version ||
    !Array.isArray(v.active) ||
    !Array.isArray(v.held)
  )
    throw new Error(invalid);
  const expected = strategyNext({
      draft: s.saved.profile.draft,
      profileVersion: s.saved.profile.version,
      brandVersion: s.saved.client.version,
      proposal: s.saved.proposal,
      brief: s.saved.briefs[0],
      unsaved: false,
      recovery: false,
    }),
    all = [...v.active, ...v.held];
  if (all.length !== expected.length || new Set(all.map(t => t?.id)).size !== all.length)
    throw new Error(invalid);
  for (const [items, state] of [
    [v.active, 'active'],
    [v.held, 'held'],
  ] as const) {
    let previous = -1;
    for (const t of items) {
      const index = expected.findIndex(x => x.id === t?.id),
        base = expected[index];
      if (
        !base ||
        index <= previous ||
        taskShape(t) !== taskShape(base) ||
        t.state !== state ||
        !hash(t.basisHash) ||
        !Number.isSafeInteger(t.version) ||
        t.version < 0 ||
        (t.changedAt !== null && !stamp(t.changedAt)) ||
        (state === 'held' && (t.required || t.version < 1 || t.changedAt === null))
      )
        throw new Error(invalid);
      previous = index;
    }
  }
  return v;
}
/** One explicit read or one confirmed decision. A cancelled browser request cannot undo a committed decision. */
export async function requestNextTasks(
  scope: NextScope,
  selection: NextSelection | null,
  o: Options
) {
  const valid = () => !o.signal.aborted && o.current(),
    fetcher = o.fetcher ?? fetch;
  if (!valid()) return null;
  // Freeze the displayed saved source and selected task before the first await.
  const s: NextScope = JSON.parse(JSON.stringify(scope)),
    chosen: NextSelection | null = selection ? JSON.parse(JSON.stringify(selection)) : null;
  if (
    !id(s.actorId) ||
    !id(s.clientId) ||
    s.saved?.client?.id !== s.clientId ||
    !['owner', 'editor'].includes(s.saved.client.access)
  )
    throw new Error(invalid);
  if (
    chosen &&
    (!hash(chosen.contextHash) ||
      !chosen.task ||
      chosen.task.required ||
      !hash(chosen.task.basisHash) ||
      !Number.isSafeInteger(chosen.task.version) ||
      chosen.task.version < 0 ||
      !['active', 'held'].includes(chosen.task.state) ||
      s.saved.client.access !== 'owner')
  )
    throw new Error(invalid);
  const savedKey = nextSavedKey(s.saved);
  async function read(url: string, body?: unknown) {
    if (!valid()) return null;
    const r = await fetcher(url, {
      method: body ? 'POST' : 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal: o.signal,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(
        typeof v?.error === 'string'
          ? v.error
          : '추천 상태를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다.'
      );
    return v;
  }
  async function session() {
    const v = await read('/api/cora/session');
    if (!valid()) return false;
    if (v?.user?.id !== s.actorId) throw new Error('현재 로그인을 다시 확인해 주세요.');
    return true;
  }
  async function source() {
    const v = await read(
      '/api/cora/strategy?' + new URLSearchParams({ actorId: s.actorId, clientId: s.clientId })
    );
    if (!valid()) return false;
    if (!v || nextSavedKey(v) !== savedKey) throw new Error(changed);
    return true;
  }
  try {
    if (!(await session()) || !(await source())) return null;
    const raw = await read(
      '/api/cora/strategy-next?' + new URLSearchParams({ actorId: s.actorId, clientId: s.clientId })
    );
    if (!valid() || !(await source()) || !(await session())) return null;
    const list = listOf(raw, s);
    if (!chosen) return { kind: 'list' as const, list };
    const task = [...list.active, ...list.held].find(t => t.id === chosen.task.id);
    if (
      !task ||
      task.required ||
      !list.canDecide ||
      list.contextHash !== chosen.contextHash ||
      selectedShape(task) !== selectedShape(chosen.task)
    )
      throw new Error(changed);
    const action = task.state === 'held' ? 'reopen' : 'hold';
    const result = await read('/api/cora/strategy-next', {
      action,
      confirm: true,
      actorId: s.actorId,
      clientId: s.clientId,
      taskId: task.id,
      basisHash: task.basisHash,
      version: task.version,
    });
    if (!valid() || !(await source()) || !(await session())) return null;
    if (
      !result ||
      result.format !== 'cora-next-task-decision-v1' ||
      result.actorId !== s.actorId ||
      result.clientId !== s.clientId ||
      result.taskId !== task.id ||
      result.basisHash !== task.basisHash ||
      result.state !== (action === 'hold' ? 'held' : 'reopened') ||
      result.version !== task.version + 1 ||
      result.reused !== false ||
      !stamp(result.changedAt)
    )
      throw new Error(
        '결정 응답을 확인하지 못했습니다. 같은 요청을 반복하지 말고 보류 상태를 조회해 주세요.'
      );
    const updated: NextItem = {
      ...task,
      state: action === 'hold' ? 'held' : 'active',
      version: result.version,
      changedAt: result.changedAt,
    };
    const order = strategyNext({
      draft: s.saved.profile.draft,
      profileVersion: s.saved.profile.version,
      brandVersion: s.saved.client.version,
      proposal: s.saved.proposal,
      brief: s.saved.briefs[0],
      unsaved: false,
      recovery: false,
    }).map(t => t.id);
    const items = [...list.active, ...list.held]
      .map(t => (t.id === task.id ? updated : t))
      .sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    return {
      kind: 'decided' as const,
      action,
      task: updated,
      list: {
        ...list,
        active: items.filter(t => t.state === 'active'),
        held: items.filter(t => t.state === 'held'),
      },
    };
  } catch (error) {
    if (!valid()) return null;
    try {
      if (!(await session())) return null;
    } catch {
      if (!valid()) return null;
      throw new Error('현재 로그인을 다시 확인해 주세요.');
    }
    if (!valid()) return null;
    throw error;
  }
}
