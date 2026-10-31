import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
export type FeedbackContext = {
  actorId: string;
  recordedVersion: number;
  resultVersion: number | null;
  source: 'feedback' | 'revision';
};
const has = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
/** Created only by an explicit feedback write, inside its project/access transaction. */
export function recordFeedbackContext(db: DatabaseSync, id: string, context: FeedbackContext) {
  if (
    !Number.isSafeInteger(context.recordedVersion) ||
    context.recordedVersion < 1 ||
    (context.resultVersion !== null &&
      (!Number.isSafeInteger(context.resultVersion) ||
        context.resultVersion <= context.recordedVersion)) ||
    typeof context.actorId !== 'string' ||
    !context.actorId ||
    context.actorId.length > 80 ||
    !['feedback', 'revision'].includes(context.source) ||
    (context.source === 'feedback' && context.resultVersion !== null) ||
    (context.source === 'revision' && context.resultVersion === null)
  )
    throw new Error('CONFLICT');
  db.exec(
    `CREATE TABLE IF NOT EXISTS preparation_feedback_context(memory_id TEXT PRIMARY KEY REFERENCES preparation_memory(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,actor_id TEXT,recorded_version INTEGER,result_version INTEGER,source TEXT,removed_by TEXT,removed_at TEXT)`
  );
  db.prepare(
    'INSERT INTO preparation_feedback_context(memory_id,user_id,client_id,actor_id,recorded_version,result_version,source) SELECT id,user_id,client_id,?,?,?,? FROM preparation_memory WHERE id=?'
  ).run(context.actorId, context.recordedVersion, context.resultVersion, context.source, id);
}
export function feedbackContext(db: DatabaseSync, id: string) {
  if (!has(db, 'preparation_feedback_context')) return null;
  const r = db
    .prepare(
      'SELECT actor_id actorId,recorded_version recordedVersion,result_version resultVersion,source,removed_at removedAt FROM preparation_feedback_context WHERE memory_id=?'
    )
    .get(id) as (FeedbackContext & { removedAt: string | null }) | undefined;
  if (!r) return null;
  if (
    r.recordedVersion !== null &&
    (!Number.isSafeInteger(r.recordedVersion) ||
      r.recordedVersion < 1 ||
      !['feedback', 'revision'].includes(r.source) ||
      (r.source === 'feedback' && r.resultVersion !== null) ||
      (r.source === 'revision' &&
        (!Number.isSafeInteger(r.resultVersion) || Number(r.resultVersion) <= r.recordedVersion)))
  )
    throw new Error('CONFLICT');
  return r;
}
class History {
  constructor(private db: DatabaseSync) {}
  private project(owner: string, client: string, id: string) {
    const p = this.db
      .prepare(
        "SELECT version FROM projects_live WHERE user_id=? AND id=? AND json_extract(body,'$.clientId')=?"
      )
      .get(owner, id, client) as { version: number } | undefined;
    if (!p) throw new Error('NOT_FOUND');
    return p;
  }
  private row(owner: string, client: string, id: string) {
    return this.db
      .prepare(
        "SELECT id,project_id projectId,target,note,active,created createdAt FROM preparation_memory WHERE user_id=? AND client_id=? AND id=? AND scope='content'"
      )
      .get(owner, client, id) as
      | {
          id: string;
          projectId: string;
          target: string;
          note: string;
          active: number;
          createdAt: string;
        }
      | undefined;
  }
  private item(
    row: NonNullable<ReturnType<History['row']>>,
    version: number,
    actor: string,
    owner: string
  ) {
    if (
      !['headline', 'first', 'body', 'caption'].includes(row.target) ||
      typeof row.note !== 'string' ||
      !row.note.trim() ||
      row.note.length > 1000 ||
      ![0, 1].includes(row.active)
    )
      throw new Error('CONFLICT');
    const ctx = feedbackContext(this.db, row.id),
      data = {
        ...row,
        active: row.active === 1,
        currentVersion: version,
        recordedVersion: ctx?.recordedVersion ?? null,
        resultVersion: ctx?.resultVersion ?? null,
        source: ctx?.source ?? null,
        removedAt: ctx?.removedAt ?? null,
      };
    return {
      ...data,
      hash: hash(data),
      canDeactivate: data.active && (actor === owner || ctx?.actorId === actor),
    };
  }
  list(owner: string, client: string, projectId: string, actor: string) {
    const p = this.project(owner, client, projectId);
    if (!has(this.db, 'preparation_memory'))
      return {
        projectId,
        currentVersion: p.version,
        total: null,
        active: null,
        entries: [],
        limit: 30,
      };
    const count = this.db
      .prepare(
        "SELECT count(*) total,coalesce(sum(active=1),0) active FROM preparation_memory WHERE user_id=? AND client_id=? AND project_id=? AND scope='content'"
      )
      .get(owner, client, projectId) as { total: number; active: number };
    const rows = this.db
      .prepare(
        "SELECT id,project_id projectId,target,note,active,created createdAt FROM preparation_memory WHERE user_id=? AND client_id=? AND project_id=? AND scope='content' ORDER BY created DESC,id DESC LIMIT 30"
      )
      .all(owner, client, projectId) as NonNullable<ReturnType<History['row']>>[];
    return {
      projectId,
      currentVersion: p.version,
      ...count,
      entries: rows.map(r => this.item(r, p.version, actor, owner)),
      limit: 30,
    };
  }
  deactivate(
    owner: string,
    client: string,
    projectId: string,
    actor: string,
    ref: { id: string; hash: string },
    now: number
  ) {
    const p = this.project(owner, client, projectId);
    if (!has(this.db, 'preparation_memory')) throw new Error('NOT_FOUND');
    const row = this.row(owner, client, ref.id);
    if (!row || row.projectId !== projectId) throw new Error('NOT_FOUND');
    const item = this.item(row, p.version, actor, owner);
    if (!item.canDeactivate) throw new Error(item.active ? 'OWNER_REQUIRED' : 'CONFLICT');
    if (item.hash !== ref.hash) throw new Error('CONFLICT');
    if (
      !this.db
        .prepare(
          "UPDATE preparation_memory SET active=0 WHERE id=? AND user_id=? AND client_id=? AND project_id=? AND scope='content' AND active=1"
        )
        .run(ref.id, owner, client, projectId).changes
    )
      throw new Error('CONFLICT');
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS preparation_feedback_context(memory_id TEXT PRIMARY KEY REFERENCES preparation_memory(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,actor_id TEXT,recorded_version INTEGER,result_version INTEGER,source TEXT,removed_by TEXT,removed_at TEXT)`
    );
    this.db
      .prepare(
        'INSERT INTO preparation_feedback_context(memory_id,user_id,client_id,removed_by,removed_at) VALUES(?,?,?,?,?) ON CONFLICT(memory_id) DO UPDATE SET removed_by=excluded.removed_by,removed_at=excluded.removed_at'
      )
      .run(ref.id, owner, client, actor, new Date(now).toISOString());
    return { id: ref.id, active: false };
  }
}
const history = (s: CoraStore) => s.module('content-feedback-history', db => new History(db));
function id(v: unknown) {
  if (typeof v !== 'string' || !v || v.length > 80)
    throw new Error('콘텐츠와 피드백을 확인해 주세요.');
  return v;
}
export function contentFeedbackHistory(
  s: CoraStore,
  actor: string,
  client: string,
  projectId: string
) {
  return s.withClientAccess(actor, client, owner =>
    history(s).list(owner, client, id(projectId), actor)
  );
}
export function deactivateContentFeedback(
  s: CoraStore,
  actor: string,
  input: Record<string, unknown>,
  now = Date.now()
) {
  if (
    input.action !== 'deactivate' ||
    typeof input.hash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(input.hash)
  )
    throw new Error('해제할 피드백을 다시 확인해 주세요.');
  const client = id(input.clientId),
    project = id(input.projectId),
    ref = { id: id(input.memoryId), hash: input.hash };
  return s.withClientAccess(actor, client, owner =>
    history(s).deactivate(owner, client, project, actor, ref, now)
  );
}
export type ContentFeedbackHistory = ReturnType<typeof contentFeedbackHistory>;
