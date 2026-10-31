import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from './store';
import { strategyNext, type NextTask } from './strategy-next';
import {
  emptyStrategy,
  type StrategyDraft,
  type StrategyBrief,
  type Proposal,
} from './strategy-model';
/**
 * RF058: explicit owner hold/reopen of an optional "next task" recommendation, bound to the exact saved basis.
 * Completion is never recorded: a task that leaves the list is not certified as done or approved. No score,
 * AI, external call, generation or publishing. Reads never run DDL (not even the strategy tables): they check
 * table existence and read raw rows inside the authorised client transaction. Only an explicit decision writes,
 * keeping one latest row per owner/client/task.
 */
export type HeldNextTask = NextTask & {
  basisHash: string;
  version: number;
  state: 'active' | 'held';
  changedAt: string | null;
};
type HoldRow = {
  task_id: string;
  basis_hash: string;
  state: 'held' | 'reopened';
  version: number;
  updated: string;
};
// Ids strategyNext can emit. Required-ness is taken from the computed task; these sets only classify absent ids.
const REQUIRED_IDS = new Set(['recovery', 'unsaved', 'direction', 'facts', 'brief']),
  OPTIONAL_IDS = new Set(['prepare', 'series', 'metrics', 'excerpt']);
const sha = (v: string) => createHash('sha256').update(v).digest('hex');
const exists = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const database = (s: CoraStore) => s.module('strategy-next-holds', db => db);
const clientId = (v: unknown) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(v)) throw new Error('NOT_FOUND');
  return v;
};
const fresh = (actor: string, currentActor: () => string | null) => {
  if (currentActor() !== actor) throw new Error('UNAUTHORIZED');
};
/** Re-read the full saved basis after the session callback (and after a write); any change in the same transaction is stale. */
function unchanged(
  db: DatabaseSync,
  owner: string,
  client: string,
  contextHash: string,
  task?: { id: string; basisHash: string }
) {
  const now = context(db, owner, client);
  if (
    now.contextHash !== contextHash ||
    (task && now.tasks.find(t => t.task.id === task.id)?.basisHash !== task.basisHash)
  )
    throw new Error('STALE_NEXT_TASK');
}
/** Full saved basis read with raw SELECTs (no lazy DDL). Absent tables mean the empty initial state. */
function context(db: DatabaseSync, owner: string, client: string) {
  const clientRow = db
    .prepare(
      'SELECT id,user_id,workspace_id,body,version,created,updated FROM clients WHERE id=? AND user_id=?'
    )
    .get(client, owner) as { body: string; version: number } | undefined;
  if (!clientRow) throw new Error('NOT_FOUND');
  const profileRow = exists(db, 'strategy_profiles')
    ? (db
        .prepare(
          'SELECT version,body,updated FROM strategy_profiles WHERE user_id=? AND client_id=?'
        )
        .get(owner, client) as { version: number; body: string; updated: string } | undefined)
    : undefined;
  const briefRow = exists(db, 'strategy_briefs')
    ? (db
        .prepare(
          'SELECT id,version,body,created FROM strategy_briefs WHERE user_id=? AND client_id=? ORDER BY version DESC LIMIT 1'
        )
        .get(owner, client) as { body: string } | undefined)
    : undefined;
  const profileVersion = profileRow ? Number(profileRow.version) : 0;
  const proposalRow = exists(db, 'strategy_proposals')
    ? (db
        .prepare(
          'SELECT id,profile_version,body,created FROM strategy_proposals WHERE user_id=? AND client_id=? AND profile_version=? ORDER BY rowid DESC LIMIT 1'
        )
        .get(owner, client, profileVersion) as { body: string } | undefined)
    : undefined;
  // Fixed top-level key order; inner rows have explicit column order. Same-version text edits change the hash.
  const contextHash = sha(
    JSON.stringify({
      format: 'cora-next-task-basis-v1',
      ownerId: owner,
      clientId: client,
      client: { ...clientRow },
      profile: profileRow ? { ...profileRow } : null,
      brief: briefRow ? { ...briefRow } : null,
      proposal: proposalRow ? { ...proposalRow } : null,
    })
  );
  const draft: StrategyDraft = profileRow ? JSON.parse(profileRow.body) : emptyStrategy();
  const brief: StrategyBrief | undefined = briefRow ? JSON.parse(briefRow.body) : undefined,
    proposal: Proposal | null = proposalRow ? JSON.parse(proposalRow.body) : null;
  const brandVersion = Number(clientRow.version);
  const tasks = strategyNext({
    draft,
    profileVersion,
    brandVersion,
    proposal,
    brief,
    unsaved: false,
    recovery: false,
  });
  return {
    contextHash,
    profileVersion,
    brandVersion,
    tasks: tasks.map(task => ({ task, basisHash: sha(JSON.stringify({ contextHash, task })) })),
  };
}
function holds(db: DatabaseSync, owner: string, client: string) {
  const map = new Map<string, HoldRow>();
  if (exists(db, 'strategy_next_holds'))
    for (const r of db
      .prepare(
        'SELECT task_id,basis_hash,state,version,updated FROM strategy_next_holds WHERE user_id=? AND client_id=?'
      )
      .all(owner, client) as HoldRow[])
      map.set(r.task_id, r);
  return map;
}
/** Owner and accepted editors read; only the owner may decide (canDecide). No writes or DDL. */
export function nextTaskHolds(
  s: CoraStore,
  actor: string,
  clientIdInput: unknown,
  currentActor: () => string | null
) {
  const client = clientId(clientIdInput);
  fresh(actor, currentActor);
  return s.withClientAccess(actor, client, owner => {
    fresh(actor, currentActor);
    const db = database(s);
    const c = context(db, owner, client),
      rows = holds(db, owner, client);
    const items: HeldNextTask[] = c.tasks.map(({ task, basisHash }) => {
      const row = rows.get(task.id),
        same = !!row && row.basis_hash === basisHash;
      return {
        ...task,
        basisHash,
        version: row ? Number(row.version) : 0,
        state: !task.required && same && row!.state === 'held' ? 'held' : 'active',
        changedAt: same ? row!.updated : null,
      };
    });
    fresh(actor, currentActor);
    unchanged(db, owner, client, c.contextHash);
    return {
      format: 'cora-next-task-holds-v1' as const,
      actorId: actor,
      clientId: client,
      canDecide: owner === actor,
      contextHash: c.contextHash,
      profileVersion: c.profileVersion,
      brandVersion: c.brandVersion,
      active: items.filter(t => t.state === 'active'),
      held: items.filter(t => t.state === 'held'),
    };
  });
}
const KEYS = ['action', 'confirm', 'actorId', 'clientId', 'taskId', 'basisHash', 'version'];
/** Explicit owner decision on one optional task with its exact current basis and the row version it last read.
 * INVALID_INPUT = malformed body or unknown task id; REQUIRED_TASK = a required (or unsaved/recovery) task. */
export function decideNextTask(
  s: CoraStore,
  actor: string,
  input: Record<string, unknown>,
  currentActor: () => string | null
) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(k => !KEYS.includes(k)) ||
    !['hold', 'reopen'].includes(String(input.action)) ||
    input.confirm !== true ||
    typeof input.taskId !== 'string' ||
    !/^[a-z-]{1,40}$/.test(input.taskId) ||
    typeof input.basisHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.basisHash) ||
    !Number.isSafeInteger(input.version) ||
    Number(input.version) < 0
  )
    throw new Error('INVALID_INPUT');
  if (!REQUIRED_IDS.has(input.taskId) && !OPTIONAL_IDS.has(input.taskId))
    throw new Error('INVALID_INPUT');
  if (input.actorId !== actor) throw new Error('UNAUTHORIZED');
  const client = clientId(input.clientId),
    action = input.action as 'hold' | 'reopen',
    taskId = input.taskId,
    basisHash = input.basisHash,
    expected = Number(input.version);
  fresh(actor, currentActor);
  return s.withClientAccess(actor, client, owner => {
    fresh(actor, currentActor);
    if (owner !== actor) throw new Error('NOT_FOUND');
    const db = database(s),
      c = context(db, owner, client),
      current = c.tasks.find(t => t.task.id === taskId);
    if (!current) {
      if (OPTIONAL_IDS.has(taskId)) throw new Error('STALE_NEXT_TASK');
      throw new Error('REQUIRED_TASK');
    }
    const basis = { id: taskId, basisHash: current.basisHash };
    if (current.task.required || REQUIRED_IDS.has(taskId)) throw new Error('REQUIRED_TASK');
    if (current.basisHash !== basisHash) throw new Error('STALE_NEXT_TASK');
    const row = holds(db, owner, client).get(taskId),
      version = row ? Number(row.version) : 0;
    if (expected !== version) throw new Error('CONFLICT');
    const same = !!row && row.basis_hash === basisHash,
      target = action === 'hold' ? 'held' : 'reopened';
    if (action === 'reopen' && !same) throw new Error('STALE_NEXT_TASK');
    if (same && row!.state === target) {
      fresh(actor, currentActor);
      unchanged(db, owner, client, c.contextHash, basis);
      return {
        format: 'cora-next-task-decision-v1' as const,
        actorId: actor,
        clientId: client,
        taskId,
        basisHash,
        state: target,
        version,
        changedAt: row!.updated,
        reused: true,
      };
    }
    if (version >= Number.MAX_SAFE_INTEGER) throw new Error('CONFLICT');
    const at = new Date().toISOString();
    db.exec(`CREATE TABLE IF NOT EXISTS strategy_next_holds(
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
   task_id TEXT NOT NULL,basis_hash TEXT NOT NULL CHECK(length(basis_hash)=64),
   state TEXT NOT NULL CHECK(state IN ('held','reopened')),version INTEGER NOT NULL CHECK(version>=1),
   actor_id TEXT NOT NULL REFERENCES users(id),created TEXT NOT NULL,updated TEXT NOT NULL,
   PRIMARY KEY(user_id,client_id,task_id));`);
    db.prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)').run(
      'strategy-next-holds-v1',
      at
    );
    if (row) {
      if (
        db
          .prepare(
            'UPDATE strategy_next_holds SET basis_hash=?,state=?,version=version+1,actor_id=?,updated=? WHERE user_id=? AND client_id=? AND task_id=? AND version=?'
          )
          .run(basisHash, target, actor, at, owner, client, taskId, version).changes !== 1
      )
        throw new Error('CONFLICT');
    } else
      db.prepare(
        'INSERT INTO strategy_next_holds(user_id,client_id,task_id,basis_hash,state,version,actor_id,created,updated) VALUES(?,?,?,?,?,?,?,?,?)'
      ).run(owner, client, taskId, basisHash, target, 1, actor, at, at);
    // A trigger or same-transaction write may have changed the saved source; the throw rolls back row, DDL and that change.
    fresh(actor, currentActor);
    unchanged(db, owner, client, c.contextHash, basis);
    return {
      format: 'cora-next-task-decision-v1' as const,
      actorId: actor,
      clientId: client,
      taskId,
      basisHash,
      state: target,
      version: version + 1,
      changedAt: at,
      reused: false,
    };
  });
}
