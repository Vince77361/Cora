import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';

type FileRow = {
  id: string;
  user_id: string;
  client_id: string;
  project_id: string;
  project_version: number;
  sha256: string;
  byte_length: number;
  filename: string;
  created: string;
  file_kind?: string;
};
const identifier = (v: unknown) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(v))
    throw new Error('INVALID_FILE_REQUEST');
  return v;
};
const table = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
const database = (s: CoraStore) => s.module('saved-file-orphans', db => db);
const columns = (db: DatabaseSync) =>
  'id,user_id,client_id,project_id,project_version,sha256,byte_length,filename,created' +
  ((db.prepare('PRAGMA table_info(saved_video_files)').all() as { name: string }[]).some(
    c => c.name === 'file_kind'
  )
    ? ',file_kind'
    : ",'video' AS file_kind");
const deletion = (db: DatabaseSync, file: string) =>
  table(db, 'saved_video_file_deletions')
    ? (db
        .prepare('SELECT actor_id,deleted_at FROM saved_video_file_deletions WHERE file_id=?')
        .get(file) as { actor_id: string; deleted_at: string } | undefined)
    : undefined;
function reason(db: DatabaseSync, owner: string, r: FileRow) {
  const p = db.prepare('SELECT user_id,body FROM projects_live WHERE id=?').get(r.project_id) as
    { user_id: string; body: string } | undefined;
  if (!p) return 'project-deleted' as const;
  if (p.user_id !== owner) throw new Error('FILE_CORRUPT');
  let body: unknown;
  try {
    body = JSON.parse(p.body);
  } catch {
    throw new Error('FILE_CORRUPT');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('FILE_CORRUPT');
  const client = (body as { clientId?: unknown }).clientId;
  if (client !== undefined && client !== null && typeof client !== 'string')
    throw new Error('FILE_CORRUPT');
  return client === r.client_id ? null : ('project-moved' as const);
}
function item(r: FileRow, why: NonNullable<ReturnType<typeof reason>>) {
  const kind = r.file_kind ?? 'video';
  if (
    !['video', 'svg', 'png'].includes(kind) ||
    !Number.isSafeInteger(r.project_version) ||
    r.project_version < 1 ||
    !Number.isSafeInteger(r.byte_length) ||
    r.byte_length < 4 ||
    !/^[a-f0-9]{64}$/.test(r.sha256)
  )
    throw new Error('FILE_CORRUPT');
  return {
    id: r.id,
    clientId: r.client_id,
    projectId: r.project_id,
    projectVersion: r.project_version,
    sha256: r.sha256,
    bytes: r.byte_length,
    filename: r.filename,
    createdAt: r.created,
    fileKind: kind as 'video' | 'svg' | 'png',
    reason: why,
  };
}
function current(actor: string, currentActor: () => string | undefined) {
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
}
/** Owner-only metadata for explicit cleanup; no blob, download, source restoration, or lazy DDL. */
export function orphanSavedFiles(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  currentActor: () => string | undefined
) {
  const client = identifier(clientId);
  current(actor, currentActor);
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('NOT_FOUND');
    current(actor, currentActor);
    const db = database(s);
    const rows = table(db, 'saved_video_files')
      ? (db
          .prepare(
            'SELECT ' +
              columns(db) +
              ' FROM saved_video_files WHERE user_id=? AND client_id=? ORDER BY created DESC,id DESC'
          )
          .all(owner, client) as FileRow[])
      : [];
    const items = rows.flatMap(r => {
      if (deletion(db, r.id)) return [];
      const why = reason(db, owner, r);
      return why ? [item(r, why)] : [];
    });
    current(actor, currentActor);
    return {
      format: 'cora-orphan-files-v1' as const,
      clientId: client,
      total: items.length,
      items,
    };
  });
}
/** Preserve the physical quota until one explicitly selected orphan's blob is cleared.
 * Existing normal deletion/download gates and immutable receipt/request identity stay unchanged.
 */
export function deleteOrphanSavedFile(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined
) {
  if (
    Object.keys(b).some(
      k =>
        ![
          'action',
          'confirm',
          'actorId',
          'clientId',
          'projectId',
          'fileId',
          'projectVersion',
          'sha256',
        ].includes(k)
    ) ||
    b.action !== 'delete-orphan-file' ||
    b.confirm !== true ||
    b.actorId !== actor ||
    typeof b.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.sha256) ||
    !Number.isSafeInteger(b.projectVersion) ||
    Number(b.projectVersion) < 1
  )
    throw new Error('INVALID_FILE_REQUEST');
  const client = identifier(b.clientId),
    project = identifier(b.projectId),
    file = identifier(b.fileId);
  current(actor, currentActor);
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('NOT_FOUND');
    current(actor, currentActor);
    const db = database(s);
    if (!table(db, 'saved_video_files')) throw new Error('NOT_FOUND');
    const r = db
      .prepare(
        'SELECT ' +
          columns(db) +
          ' FROM saved_video_files WHERE id=? AND user_id=? AND client_id=? AND project_id=?'
      )
      .get(file, owner, client, project) as FileRow | undefined;
    if (!r) throw new Error('NOT_FOUND');
    if (r.sha256 !== b.sha256 || r.project_version !== b.projectVersion)
      throw new Error('CONFLICT');
    if (!reason(db, owner, r)) throw new Error('CONFLICT');
    const prior = deletion(db, file);
    if (prior) {
      current(actor, currentActor);
      if (!reason(db, owner, r)) throw new Error('CONFLICT');
      return {
        deleted: true as const,
        fileId: file,
        deletedAt: prior.deleted_at,
        deletedBy: prior.actor_id,
        reused: true,
      };
    }
    item(r, reason(db, owner, r)!);
    db.exec(`CREATE TABLE IF NOT EXISTS saved_video_file_deletions(
   file_id TEXT PRIMARY KEY REFERENCES saved_video_files(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   actor_id TEXT NOT NULL REFERENCES users(id),deleted_at TEXT NOT NULL);`);
    const at = new Date().toISOString();
    db.prepare(
      'INSERT INTO saved_video_file_deletions(file_id,user_id,actor_id,deleted_at) VALUES(?,?,?,?)'
    ).run(file, owner, actor, at);
    db.prepare('UPDATE saved_video_files SET bytes=zeroblob(0) WHERE id=?').run(file);
    db.prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)').run(
      'saved-video-file-deletions-v1',
      at
    );
    current(actor, currentActor);
    if (!reason(db, owner, r)) throw new Error('CONFLICT');
    return { deleted: true as const, fileId: file, deletedAt: at, deletedBy: actor, reused: false };
  });
}
