import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import {
  productionVideoSource,
  savedVideoSourceData,
  productionSvgFileSource,
  savedSvgExportData,
  productionPngSource,
  savedPngSourceData,
} from '@/features/library/server';
import { savedVideoInput, renderSavedVideo, assertSavedVideoCurrent } from './production-video';
import { renderSavedPng } from '@/features/library/server';
import { organizationLabel, validateOrganization } from '@/features/library/server';

type Source = ReturnType<typeof productionVideoSource>;
type Output = Awaited<ReturnType<typeof renderSavedVideo>>;
type FileKind = 'video' | 'svg' | 'png';
type Row = {
  file_kind?: FileKind;
  id: string;
  user_id: string;
  client_id: string;
  project_id: string;
  project_version: number;
  actor_id: string;
  request_id: string;
  snapshot_hash: string;
  sha256: string;
  byte_length: number;
  filename: string;
  created: string;
  bytes?: Uint8Array;
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v))
    throw new Error('INVALID_FILE_REQUEST');
  return v;
};
const columns =
  'id,user_id,client_id,project_id,project_version,actor_id,request_id,snapshot_hash,sha256,byte_length,filename,created';
const rowKind = (r: Row): FileKind => {
  if (r.file_kind !== undefined && !['video', 'svg', 'png'].includes(r.file_kind))
    throw new Error('FILE_CORRUPT');
  return r.file_kind ?? 'video';
};
const receipt = (r: Row, currentVersion: number) => ({
  id: r.id,
  clientId: r.client_id,
  projectId: r.project_id,
  projectVersion: r.project_version,
  currentProjectVersion: currentVersion,
  actorId: r.actor_id,
  createdAt: r.created,
  filename: r.filename,
  bytes: r.byte_length,
  sha256: r.sha256,
  snapshotHash: r.snapshot_hash,
  format:
    rowKind(r) === 'png'
      ? ('cora-saved-png-file-v1' as const)
      : rowKind(r) === 'svg'
        ? ('cora-saved-svg-file-v1' as const)
        : ('cora-saved-video-file-v1' as const),
  policy: {
    stored: true,
    osDownloadVerified: false,
    publishing: false,
    approvalCopied: false,
    pixelQualityVerified: false,
  },
});
/** Blob and receipt share SQLite durability/backup. Reads never create this optional table. */
class VideoFiles {
  constructor(readonly db: DatabaseSync) {}
  exists() {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='saved_video_files'")
      .get();
  }
  kindColumn() {
    return (
      this.exists() &&
      (this.db.prepare('PRAGMA table_info(saved_video_files)').all() as { name: string }[]).some(
        c => c.name === 'file_kind'
      )
    );
  }
  selectColumns(alias = '') {
    return (
      columns
        .split(',')
        .map(c => alias + c)
        .join(',') + (this.kindColumn() ? ',' + alias + 'file_kind' : ",'video' AS file_kind")
    );
  }
  ensure(kind: FileKind = 'video') {
    // Caller holds withClientAccess's write transaction: DDL, marker and first file commit together.
    this.db.exec(`CREATE TABLE IF NOT EXISTS saved_video_files(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,project_id TEXT NOT NULL,
   project_version INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id),request_id TEXT NOT NULL,
   snapshot_hash TEXT NOT NULL,sha256 TEXT NOT NULL,byte_length INTEGER NOT NULL,filename TEXT NOT NULL,created TEXT NOT NULL,bytes BLOB NOT NULL,
   UNIQUE(actor_id,request_id));`);
    this.db
      .prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)')
      .run('saved-video-files-v1', new Date().toISOString());
    if (kind !== 'video' && !this.kindColumn()) {
      this.db.exec(
        "ALTER TABLE saved_video_files ADD COLUMN file_kind TEXT NOT NULL DEFAULT 'video'"
      );
      this.db
        .prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)')
        .run('saved-file-kinds-v1', new Date().toISOString());
    }
  }
  deletionsExist() {
    return !!this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='saved_video_file_deletions'"
      )
      .get();
  }
  deleted(file: string) {
    return this.deletionsExist()
      ? (this.db
          .prepare('SELECT actor_id,deleted_at FROM saved_video_file_deletions WHERE file_id=?')
          .get(file) as { actor_id: string; deleted_at: string } | undefined)
      : undefined;
  }
  active(alias = '') {
    return this.deletionsExist()
      ? ` AND NOT EXISTS(SELECT 1 FROM saved_video_file_deletions d WHERE d.file_id=${alias}id)`
      : '';
  }
  row(actor: string, request: string) {
    return this.exists()
      ? (this.db
          .prepare(
            'SELECT ' +
              this.selectColumns() +
              ' FROM saved_video_files WHERE actor_id=? AND request_id=?'
          )
          .get(actor, request) as Row | undefined)
      : undefined;
  }
  organizationsExist() {
    return !!this.db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='saved_video_file_organizations'"
      )
      .get();
  }
  organization(file: string) {
    const r = this.organizationsExist()
      ? (this.db
          .prepare(
            'SELECT o.*,f.user_id file_owner FROM saved_video_file_organizations o JOIN saved_video_files f ON f.id=o.file_id WHERE o.file_id=?'
          )
          .get(file) as
          | {
              version: number;
              folder: string;
              tags: string;
              updated_at: string;
              actor_id: string;
              user_id: string;
              file_owner: string;
            }
          | undefined)
      : undefined;
    if (!r)
      return { version: 0, folder: '', tags: [] as string[], updatedAt: null, updatedBy: null };
    try {
      const tags = JSON.parse(r.tags),
        valid = validateOrganization({ folder: r.folder, tags });
      if (
        !Number.isSafeInteger(r.version) ||
        r.version < 1 ||
        valid.folder !== r.folder ||
        JSON.stringify(valid.tags) !== r.tags ||
        !Number.isFinite(Date.parse(r.updated_at)) ||
        !r.actor_id ||
        r.user_id !== r.file_owner
      )
        throw new Error();
      return { ...valid, version: r.version, updatedAt: r.updated_at, updatedBy: r.actor_id };
    } catch {
      throw new Error('FILE_CLASSIFICATION_CORRUPT');
    }
  }
}
const module = (s: CoraStore) => s.module('saved-video-files', db => new VideoFiles(db));
/** Exact retries return the existing receipt without rendering or restoring a deleted/moved project. */
export function savedVideoFileReuse(s: CoraStore, actor: string, b: Record<string, unknown>) {
  const request = id(b.requestId),
    client = id(b.clientId),
    project = id(b.projectId),
    files = module(s),
    kind = b.fileKind ?? 'video';
  if (!['video', 'svg', 'png'].includes(String(kind))) throw new Error('INVALID_FILE_REQUEST');
  return s.withClientAccess(actor, client, owner => {
    const r = files.row(actor, request);
    if (!r) return null;
    const p = s.get(owner, project);
    if (
      r.user_id !== owner ||
      r.client_id !== client ||
      r.project_id !== project ||
      r.project_version !== b.version ||
      r.snapshot_hash !== b.snapshotHash ||
      rowKind(r) !== kind
    )
      throw new Error('CONFLICT');
    if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    if (files.deleted(r.id)) throw new Error('FILE_DELETED');
    return receipt(r, p.version);
  });
}
/** Called only with server-rendered output, never with client uploaded files/metadata. */
export function saveRenderedVideoFile(
  s: CoraStore,
  actor: string,
  source: Source,
  out: Output,
  requestId: string,
  currentActor: () => string | undefined
) {
  return saveProducedFile(s, actor, source, out, requestId, currentActor, 'video');
}
function saveProducedFile(
  s: CoraStore,
  actor: string,
  source: { clientId: string; projectId: string; projectVersion: number; snapshotHash: string },
  out: { bytes: Uint8Array; filename: string; manifest: { snapshotHash: string } },
  requestId: string,
  currentActor: () => string | undefined,
  kind: FileKind
) {
  id(requestId);
  if (
    out.filename !== `cora-${source.projectId}-v${source.projectVersion}-${kind}.zip` ||
    out.manifest.snapshotHash !== source.snapshotHash ||
    out.bytes.byteLength < 4 ||
    out.bytes.byteLength > 20_000_000 ||
    Buffer.from(out.bytes.subarray(0, 4)).readUInt32LE() !== 0x04034b50
  )
    throw new Error('INVALID_FILE_OUTPUT');
  const files = module(s),
    digest = sha(out.bytes);
  return s.withClientAccess(actor, source.clientId, owner => {
    if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
    const prior = files.row(actor, requestId);
    if (prior) {
      if (
        prior.user_id !== owner ||
        prior.client_id !== source.clientId ||
        prior.project_id !== source.projectId ||
        prior.project_version !== source.projectVersion ||
        prior.snapshot_hash !== source.snapshotHash ||
        rowKind(prior) !== kind
      )
        throw new Error('CONFLICT');
      const p = s.get(owner, source.projectId);
      if (!p || p.clientId !== source.clientId) throw new Error('NOT_FOUND');
      if (files.deleted(prior.id)) throw new Error('FILE_DELETED');
      return { receipt: receipt(prior, p.version), reused: true };
    }
    // Do not nest withClientAccess: compare the same server source under this transaction.
    const p = s.get(owner, source.projectId);
    if (!p || p.clientId !== source.clientId) throw new Error('NOT_FOUND');
    if (p.version !== source.projectVersion) throw new Error('CONFLICT');
    const currentHash =
      kind === 'video'
        ? savedVideoSourceData(p, source.clientId, source.projectId, source.projectVersion)
            .snapshotHash
        : kind === 'png'
          ? savedPngSourceData(p, source.clientId, source.projectId, source.projectVersion)
              .snapshotHash
          : sha(
              savedSvgExportData(p, source.clientId, source.projectId, source.projectVersion).bytes
            );
    if (currentHash !== source.snapshotHash) throw new Error('CONFLICT');
    const used = files.exists()
      ? (files.db
          .prepare(
            'SELECT count(*) n,COALESCE(sum(byte_length),0) bytes FROM saved_video_files WHERE user_id=?' +
              files.active()
          )
          .get(owner) as { n: number; bytes: number })
      : { n: 0, bytes: 0 };
    if (used.n >= 100 || used.bytes + out.bytes.byteLength > 200_000_000)
      throw new Error('FILE_STORAGE_LIMIT');
    files.ensure(kind);
    const fileId = randomUUID(),
      created = new Date().toISOString();
    files.db
      .prepare(
        'INSERT INTO saved_video_files(id,user_id,client_id,project_id,project_version,actor_id,request_id,snapshot_hash,sha256,byte_length,filename,created,bytes) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)'
      )
      .run(
        fileId,
        owner,
        source.clientId,
        source.projectId,
        source.projectVersion,
        actor,
        requestId,
        source.snapshotHash,
        digest,
        out.bytes.byteLength,
        out.filename,
        created,
        out.bytes
      );
    if (files.kindColumn())
      files.db.prepare('UPDATE saved_video_files SET file_kind=? WHERE id=?').run(kind, fileId);
    const r = files.row(actor, requestId)!;
    return { receipt: receipt(r, p.version), reused: false };
  });
}
export async function retainSavedVideoFile(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined,
  render = renderSavedVideo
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
          'version',
          'snapshotHash',
          'requestId',
        ].includes(k)
    ) ||
    b.action !== 'render-and-save' ||
    b.confirm !== true ||
    b.actorId !== actor
  )
    throw new Error('INVALID_FILE_REQUEST');
  id(b.requestId);
  if (
    !Number.isSafeInteger(b.version) ||
    Number(b.version) < 1 ||
    typeof b.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.snapshotHash)
  )
    throw new Error('INVALID_FILE_REQUEST');
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const previous = savedVideoFileReuse(s, actor, b);
  if (previous) return { receipt: previous, reused: true };
  const { requestId, ...input } = b,
    source = savedVideoInput(s, actor, { ...input, action: 'render-saved-scenes' });
  assertSavedVideoCurrent(s, actor, source, currentActor);
  const out = await render(source, actor);
  return saveRenderedVideoFile(s, actor, source, out, String(requestId), currentActor);
}
/** Explicit saved SVG retention. No caller bytes/URLs/settings; no renderer retry or video timing defaults. */
export async function retainSavedSvgFile(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined,
  prepare = productionSvgFileSource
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
          'version',
          'snapshotHash',
          'requestId',
        ].includes(k)
    ) ||
    b.action !== 'save-saved-svg' ||
    b.confirm !== true ||
    b.actorId !== actor
  )
    throw new Error('INVALID_FILE_REQUEST');
  id(b.requestId);
  if (
    !Number.isSafeInteger(b.version) ||
    Number(b.version) < 1 ||
    typeof b.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.snapshotHash)
  )
    throw new Error('INVALID_FILE_REQUEST');
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const previous = savedVideoFileReuse(s, actor, { ...b, fileKind: 'svg' });
  if (previous) return { receipt: previous, reused: true };
  const source = await prepare(s, actor, b.clientId, b.projectId, b.version);
  if (source.snapshotHash !== b.snapshotHash) throw new Error('CONFLICT');
  return saveProducedFile(
    s,
    actor,
    source,
    {
      bytes: source.bytes,
      filename: source.filename,
      manifest: { snapshotHash: source.snapshotHash },
    },
    String(b.requestId),
    currentActor,
    'svg'
  );
}
/** Explicit server PNG retention. Browser/caller PNG bytes are never accepted. */
export async function retainSavedPngFile(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined,
  render = renderSavedPng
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
          'version',
          'snapshotHash',
          'requestId',
        ].includes(k)
    ) ||
    b.action !== 'render-and-save-png' ||
    b.confirm !== true ||
    b.actorId !== actor
  )
    throw new Error('INVALID_FILE_REQUEST');
  id(b.requestId);
  if (
    !Number.isSafeInteger(b.version) ||
    Number(b.version) < 1 ||
    typeof b.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.snapshotHash)
  )
    throw new Error('INVALID_FILE_REQUEST');
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const previous = savedVideoFileReuse(s, actor, { ...b, fileKind: 'png' });
  if (previous) return { receipt: previous, reused: true };
  const source = productionPngSource(s, actor, b.clientId, b.projectId, b.version);
  if (source.snapshotHash !== b.snapshotHash) throw new Error('CONFLICT');
  const out = await render(source, actor);
  return saveProducedFile(s, actor, source, out, String(b.requestId), currentActor, 'png');
}
/** Current permissions and project identity gate old files. Later edits do not rewrite the receipt or render again. */
export function savedVideoFiles(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  fileId?: unknown,
  options: {
    metadata?: boolean;
    projectId?: unknown;
    folder?: unknown;
    tag?: unknown;
    fileKind?: unknown;
    search?: unknown;
  } = {}
) {
  const client = id(clientId),
    file = fileId === undefined ? undefined : id(fileId),
    project = options.projectId === undefined ? undefined : id(options.projectId),
    files = module(s);
  const kind = options.fileKind ?? 'video';
  if (!['video', 'svg', 'png', 'all'].includes(String(kind)) || (kind === 'all' && file))
    throw new Error('INVALID_FILE_REQUEST');
  const search = options.search === undefined ? undefined : organizationLabel(options.search, 80);
  if (search === '' || (file && search !== undefined)) throw new Error('INVALID_FILE_REQUEST');
  const folder = options.folder === undefined ? undefined : organizationLabel(options.folder, 80),
    tag = options.tag === undefined ? undefined : organizationLabel(options.tag, 32);
  if (tag === '' || (file && (folder !== undefined || tag !== undefined)))
    throw new Error('INVALID_FILE_REQUEST');
  return s.withClientAccess(actor, client, owner => {
    if (project) {
      const p = s.get(owner, project);
      if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    }
    if (!files.exists()) {
      if (file) throw new Error('NOT_FOUND');
      return { total: 0, items: [] };
    }
    let where =
      "f.user_id=? AND f.client_id=? AND p.user_id=f.user_id AND CASE WHEN json_valid(p.body) THEN json_extract(p.body,'$.clientId') END=f.client_id" +
      files.active('f.');
    if (kind !== 'all')
      where += files.kindColumn()
        ? " AND f.file_kind='" + kind + "'"
        : kind !== 'video'
          ? ' AND 0'
          : '';
    if (file) {
      const selected = options.metadata ? files.selectColumns('f.') : 'f.*';
      const r = files.db
        .prepare(
          'SELECT ' +
            selected +
            ',p.version current_version FROM saved_video_files f JOIN projects_live p ON p.id=f.project_id WHERE ' +
            where +
            ' AND f.id=?'
        )
        .get(owner, client, file) as (Row & { current_version: number }) | undefined;
      if (!r) throw new Error('NOT_FOUND');
      if (project && r.project_id !== project) throw new Error('NOT_FOUND');
      if (options.metadata)
        return {
          receipt: {
            ...receipt(r, r.current_version),
            organization: files.organization(r.id),
            canManage: actor === owner || actor === r.actor_id,
          },
        };
      if (!r.bytes || r.bytes.byteLength !== r.byte_length || sha(r.bytes) !== r.sha256)
        throw new Error('FILE_CORRUPT');
      return { receipt: receipt(r, r.current_version), bytes: r.bytes };
    }
    let filter = where + (project ? ' AND f.project_id=?' : '');
    const args: string[] = project ? [owner, client, project] : [owner, client];
    // A mixed total must not count an unsupported kind hidden beyond the latest page/search.
    if (kind === 'all' && files.kindColumn())
      for (const r of files.db
        .prepare(
          'SELECT DISTINCT f.file_kind FROM saved_video_files f JOIN projects_live p ON p.id=f.project_id WHERE ' +
            filter
        )
        .all(...args) as Row[])
        rowKind(r);
    // Validate scoped classification before filtering: damaged tags must not silently disappear from results.
    if (files.organizationsExist())
      for (const r of files.db
        .prepare(
          'SELECT f.id FROM saved_video_files f JOIN projects_live p ON p.id=f.project_id JOIN saved_video_file_organizations o ON o.file_id=f.id WHERE ' +
            filter
        )
        .all(...args) as { id: string }[])
        files.organization(r.id);
    if (folder !== undefined) {
      if (files.organizationsExist()) {
        filter +=
          " AND COALESCE((SELECT o.folder FROM saved_video_file_organizations o WHERE o.file_id=f.id),'')=?";
        args.push(folder);
      } else if (folder !== '') filter += ' AND 0';
    }
    if (tag !== undefined) {
      if (files.organizationsExist()) {
        filter +=
          " AND EXISTS(SELECT 1 FROM saved_video_file_organizations o,json_each(CASE WHEN json_valid(o.tags) THEN o.tags ELSE '[]' END) t WHERE o.file_id=f.id AND t.value=?)";
        args.push(tag);
      } else filter += ' AND 0';
    }
    if (search !== undefined) {
      filter +=
        " AND (instr(f.filename,?)>0 OR instr(CASE WHEN json_valid(p.body) THEN COALESCE(json_extract(p.body,'$.idea'),'') ELSE '' END,?)>0)";
      args.push(search, search);
    }
    const total = Number(
      (
        files.db
          .prepare(
            'SELECT count(*) n FROM saved_video_files f JOIN projects_live p ON p.id=f.project_id WHERE ' +
              filter
          )
          .get(...args) as { n: number }
      ).n
    );
    const rows = files.db
      .prepare(
        'SELECT ' +
          files.selectColumns('f.') +
          ',p.version current_version FROM saved_video_files f JOIN projects_live p ON p.id=f.project_id WHERE ' +
          filter +
          ' ORDER BY f.created DESC,f.id DESC LIMIT 30'
      )
      .all(...args) as (Row & { current_version: number })[];
    return {
      total,
      items: rows.map(r => ({
        ...receipt(r, r.current_version),
        organization: files.organization(r.id),
        canManage: actor === owner || actor === r.actor_id,
      })),
    };
  });
}

/** Human file classification is separate from immutable bytes, source, receipt and project revisions. */
export function classifySavedVideoFile(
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
          'sha256',
          'expectedVersion',
          'organization',
        ].includes(k)
    ) ||
    b.action !== 'classify-stored-file' ||
    b.confirm !== true ||
    b.actorId !== actor ||
    typeof b.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.sha256) ||
    !Number.isSafeInteger(b.expectedVersion) ||
    Number(b.expectedVersion) < 0
  )
    throw new Error('INVALID_FILE_REQUEST');
  const client = id(b.clientId),
    project = id(b.projectId),
    file = id(b.fileId),
    value = validateOrganization(b.organization),
    files = module(s);
  return s.withClientAccess(actor, client, owner => {
    if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
    const p = s.get(owner, project);
    if (!p || p.clientId !== client || !files.exists()) throw new Error('NOT_FOUND');
    const r = files.db
      .prepare('SELECT ' + files.selectColumns() + ' FROM saved_video_files WHERE id=?')
      .get(file) as Row | undefined;
    if (
      !r ||
      r.user_id !== owner ||
      r.client_id !== client ||
      r.project_id !== project ||
      (actor !== owner && actor !== r.actor_id) ||
      files.deleted(file)
    )
      throw new Error('NOT_FOUND');
    if (r.sha256 !== b.sha256) throw new Error('CONFLICT');
    const prior = files.organization(file);
    if (prior.version !== b.expectedVersion) throw new Error('CONFLICT');
    if (prior.folder === value.folder && JSON.stringify(prior.tags) === JSON.stringify(value.tags))
      return { fileId: file, organization: prior, changed: false };
    files.db.exec(`CREATE TABLE IF NOT EXISTS saved_video_file_organizations(
   file_id TEXT PRIMARY KEY REFERENCES saved_video_files(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,actor_id TEXT NOT NULL REFERENCES users(id),
   version INTEGER NOT NULL,folder TEXT NOT NULL,tags TEXT NOT NULL,updated_at TEXT NOT NULL);`);
    const at = new Date().toISOString(),
      version = prior.version + 1;
    files.db
      .prepare(
        'INSERT INTO saved_video_file_organizations(file_id,user_id,actor_id,version,folder,tags,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(file_id) DO UPDATE SET actor_id=excluded.actor_id,version=excluded.version,folder=excluded.folder,tags=excluded.tags,updated_at=excluded.updated_at'
      )
      .run(file, owner, actor, version, value.folder, JSON.stringify(value.tags), at);
    files.db
      .prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)')
      .run('saved-video-file-organizations-v1', at);
    return {
      fileId: file,
      organization: { ...value, version, updatedAt: at, updatedBy: actor },
      changed: true,
    };
  });
}

/** Explicit deletion clears the live ZIP BLOB but retains the original request/receipt identity.
 * Current client access, file creator or owner, hash and session are checked in the same transaction.
 * Already downloaded copies and SQLite free pages/backups cannot be recalled or securely erased here.
 */
/** Read-only positive deletion status; absence/denied access is never evidence of deletion. */
export function savedVideoFileDeletionStatus(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  fileId: unknown,
  hash: unknown
) {
  const client = id(clientId),
    project = id(projectId),
    file = id(fileId),
    files = module(s);
  if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))
    throw new Error('INVALID_FILE_REQUEST');
  return s.withClientAccess(actor, client, owner => {
    const p = s.get(owner, project);
    if (!p || p.clientId !== client || !files.exists()) throw new Error('NOT_FOUND');
    const r = files.db
      .prepare('SELECT ' + files.selectColumns() + ' FROM saved_video_files WHERE id=?')
      .get(file) as Row | undefined;
    if (
      !r ||
      r.user_id !== owner ||
      r.client_id !== client ||
      r.project_id !== project ||
      (actor !== owner && actor !== r.actor_id)
    )
      throw new Error('NOT_FOUND');
    if (r.sha256 !== hash) throw new Error('CONFLICT');
    const deleted = files.deleted(file);
    return {
      format: 'cora-file-deletion-status-v1' as const,
      clientId: client,
      projectId: project,
      fileId: file,
      sha256: r.sha256,
      deleted: !!deleted,
      deletedAt: deleted?.deleted_at ?? null,
      deletedBy: deleted?.actor_id ?? null,
    };
  });
}
export function deleteSavedVideoFile(
  s: CoraStore,
  actor: string,
  b: Record<string, unknown>,
  currentActor: () => string | undefined
) {
  if (
    Object.keys(b).some(
      k =>
        !['action', 'confirm', 'actorId', 'clientId', 'projectId', 'fileId', 'sha256'].includes(k)
    ) ||
    b.action !== 'delete-stored-file' ||
    b.confirm !== true ||
    b.actorId !== actor ||
    typeof b.sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.sha256)
  )
    throw new Error('INVALID_FILE_REQUEST');
  const client = id(b.clientId),
    project = id(b.projectId),
    file = id(b.fileId),
    files = module(s);
  return s.withClientAccess(actor, client, owner => {
    if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
    const p = s.get(owner, project);
    if (!p || p.clientId !== client || !files.exists()) throw new Error('NOT_FOUND');
    const r = files.db
      .prepare('SELECT ' + files.selectColumns() + ' FROM saved_video_files WHERE id=?')
      .get(file) as Row | undefined;
    if (
      !r ||
      r.user_id !== owner ||
      r.client_id !== client ||
      r.project_id !== project ||
      (actor !== owner && actor !== r.actor_id)
    )
      throw new Error('NOT_FOUND');
    if (r.sha256 !== b.sha256) throw new Error('CONFLICT');
    const prior = files.deleted(file);
    if (prior)
      return {
        deleted: true as const,
        fileId: file,
        deletedAt: prior.deleted_at,
        deletedBy: prior.actor_id,
        reused: true,
      };
    files.db.exec(`CREATE TABLE IF NOT EXISTS saved_video_file_deletions(
   file_id TEXT PRIMARY KEY REFERENCES saved_video_files(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   actor_id TEXT NOT NULL REFERENCES users(id),deleted_at TEXT NOT NULL);`);
    const at = new Date().toISOString();
    files.db
      .prepare(
        'INSERT INTO saved_video_file_deletions(file_id,user_id,actor_id,deleted_at) VALUES(?,?,?,?)'
      )
      .run(file, owner, actor, at);
    files.db.prepare('UPDATE saved_video_files SET bytes=zeroblob(0) WHERE id=?').run(file);
    files.db
      .prepare('INSERT OR IGNORE INTO cora_schema_steps(id,applied_at) VALUES(?,?)')
      .run('saved-video-file-deletions-v1', at);
    return { deleted: true as const, fileId: file, deletedAt: at, deletedBy: actor, reused: false };
  });
}
