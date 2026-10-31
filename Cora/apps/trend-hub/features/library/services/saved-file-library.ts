import {
  validateOrganization,
  organizationLabel,
  type ResultOrganization,
} from './result-organization';
import { savedExportUrl, type SavedExportScope } from './saved-export-download';
export type StoredFileKind = 'video' | 'svg' | 'png';
export interface FileScope extends SavedExportScope {
  fileKind?: StoredFileKind;
}
export interface FileReceipt {
  id: string;
  clientId: string;
  projectId: string;
  projectVersion: number;
  currentProjectVersion: number;
  actorId: string;
  createdAt: string;
  filename: string;
  bytes: number;
  sha256: string;
  snapshotHash: string;
  format: 'cora-saved-video-file-v1' | 'cora-saved-svg-file-v1' | 'cora-saved-png-file-v1';
  organization?: FileOrganization;
  canManage?: boolean;
}
export interface FileOrganization extends ResultOrganization {
  version: number;
  updatedAt: string | null;
  updatedBy: string | null;
}
export interface BrandFileScope {
  actorId: string;
  clientId: string;
  fileKind?: StoredFileKind;
}
export interface FileClassificationRequest extends FileDeletionRequest {
  expectedVersion: number;
  organization: ResultOrganization;
}
export interface FileRequest extends FileScope {
  requestId: string;
  snapshotHash: string;
}
export interface FileDeletionRequest {
  actorId: string;
  clientId: string;
  projectId: string;
  fileId: string;
  sha256: string;
  projectVersion: number;
  filename: string;
  fileKind?: StoredFileKind;
}
export class FileStorageRejected extends Error {}
type Options = { current: () => boolean; signal: AbortSignal; fetcher?: typeof fetch };
const identifier = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(v);
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const version = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
const kindOf = (s: { fileKind?: StoredFileKind }) => {
  const k = s.fileKind ?? 'video';
  if (!['video', 'svg', 'png'].includes(k))
    throw new Error('보관 파일 종류를 확인하지 못했습니다.');
  return k;
};
const exportUrl = (s: FileScope) =>
  savedExportUrl({
    actorId: s.actorId,
    clientId: s.clientId,
    projectId: s.projectId,
    version: s.version,
  });
function receiptOf(v: unknown, s: FileScope): FileReceipt {
  const kind = kindOf(s);
  const r = v as FileReceipt;
  if (
    !r ||
    r.format !== 'cora-saved-' + kind + '-file-v1' ||
    !identifier(r.id) ||
    !identifier(r.actorId) ||
    r.clientId !== s.clientId ||
    r.projectId !== s.projectId ||
    !version(r.projectVersion) ||
    !version(r.currentProjectVersion) ||
    r.filename !== `cora-${s.projectId}-v${r.projectVersion}-${kind}.zip` ||
    !Number.isSafeInteger(r.bytes) ||
    r.bytes < 4 ||
    r.bytes > 20_000_000 ||
    !hash(r.sha256) ||
    !hash(r.snapshotHash) ||
    typeof r.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(r.createdAt))
  )
    throw new Error('보관 파일의 정보와 버전을 확인하지 못했습니다.');
  if (r.organization !== undefined) fileOrganization(r.organization);
  if (r.canManage !== undefined && typeof r.canManage !== 'boolean')
    throw new Error('파일 관리 권한을 확인하지 못했습니다.');
  return r;
}
function context(s: FileScope | BrandFileScope, o: Options) {
  const kind = kindOf(s);
  if ('projectId' in s) exportUrl(s);
  else if (!identifier(s.actorId) || !identifier(s.clientId))
    throw new Error('자료함을 조회할 브랜드를 먼저 선택해 주세요.');
  const fetcher = o.fetcher ?? fetch,
    valid = () => o.current() && !o.signal.aborted;
  const url = (extra: Record<string, string> = {}) =>
    '/api/cora/production-files?' +
    new URLSearchParams({
      actorId: s.actorId,
      clientId: s.clientId,
      ...('projectId' in s ? { projectId: s.projectId } : {}),
      ...(kind !== 'video' && !extra.deletionStatus ? { fileKind: kind } : {}),
      ...extra,
    });
  async function json(url: string, init: RequestInit = {}) {
    if (!valid()) return null;
    const response = await fetcher(url, { ...init, cache: 'no-store', signal: o.signal });
    if (!valid()) return null;
    const value = await response.json();
    if (!valid()) return null;
    if (!response.ok) {
      const message =
        typeof value?.error === 'string'
          ? value.error
          : '파일 자료함을 확인하지 못했습니다. 자동으로 다시 실행하지 않습니다.';
      throw init.method === 'POST' && response.status >= 400 && response.status < 500
        ? new FileStorageRejected(message)
        : new Error(message);
    }
    if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new Error('파일 자료함 응답이 아닙니다.');
    return value;
  }
  async function session() {
    const auth = await json('/api/cora/session');
    if (!auth) return false;
    if (auth.user?.id !== s.actorId)
      throw new Error(
        '로그인 사용자가 바뀌었습니다. 파일을 전달하거나 이전 자료함을 표시하지 않았습니다.'
      );
    return valid();
  }
  return { fetcher, valid, url, json, session };
}
/** Explicit read only. No render, schema creation or storage retry. */
export async function listSavedFiles(
  s: FileScope,
  o: Options,
  filter: { folder?: string; tag?: string } = {}
) {
  const extra: Record<string, string> = {};
  if (filter.folder !== undefined) extra.folder = organizationLabel(filter.folder, 80);
  if (filter.tag !== undefined) {
    extra.tag = organizationLabel(filter.tag, 32);
    if (!extra.tag) throw new Error('조회할 태그를 입력해 주세요.');
  }
  const c = context(s, o),
    v = await c.json(c.url(extra));
  if (!v) return null;
  if (
    !Number.isSafeInteger(v.total) ||
    v.total < 0 ||
    !Array.isArray(v.items) ||
    v.items.length > 30 ||
    v.items.length > v.total
  )
    throw new Error('보관 파일 목록을 확인하지 못했습니다.');
  const items = v.items.map((r: unknown) => receiptOf(r, s));
  if (!(await c.session())) return null;
  return { total: v.total as number, items: items as FileReceipt[] };
}
/** A brand list contains multiple projects. Validate each identity before reusing scoped delivery. */
export function storedFileScope(s: BrandFileScope, value: unknown): FileScope {
  if (!identifier(s.actorId) || !identifier(s.clientId))
    throw new Error('자료함 브랜드를 확인하지 못했습니다.');
  const r = value as FileReceipt;
  if (!r || !identifier(r.projectId) || !version(r.currentProjectVersion))
    throw new Error('보관 콘텐츠 정보를 확인하지 못했습니다.');
  const scope = { ...s, projectId: r.projectId, version: r.currentProjectVersion };
  receiptOf(value, scope);
  return scope;
}
export async function listBrandSavedFiles(
  s: BrandFileScope,
  o: Options,
  filter: { folder?: string; tag?: string } = {}
) {
  const extra: Record<string, string> = {};
  if (filter.folder !== undefined) extra.folder = organizationLabel(filter.folder, 80);
  if (filter.tag !== undefined) {
    extra.tag = organizationLabel(filter.tag, 32);
    if (!extra.tag) throw new Error('조회할 태그를 입력해 주세요.');
  }
  const c = context(s, o),
    v = await c.json(c.url(extra));
  if (!v) return null;
  if (
    !Number.isSafeInteger(v.total) ||
    v.total < 0 ||
    !Array.isArray(v.items) ||
    v.items.length > 30 ||
    v.items.length > v.total
  )
    throw new Error('브랜드 보관 파일 목록을 확인하지 못했습니다.');
  const seen = new Set<string>(),
    items = v.items.map((r: unknown) => {
      const scope = storedFileScope(s, r),
        file = receiptOf(r, scope);
      if (seen.has(file.id)) throw new Error('보관 파일 목록이 중복되었습니다.');
      seen.add(file.id);
      return file;
    });
  if (!(await c.session())) return null;
  return { total: v.total as number, items: items as FileReceipt[] };
}
/** Mixed retained-file list is one explicit server snapshot, never three independently fetched lists. */
export function storedFileKind(value: unknown): StoredFileKind {
  const f = (value as FileReceipt)?.format;
  if (f === 'cora-saved-video-file-v1') return 'video';
  if (f === 'cora-saved-svg-file-v1') return 'svg';
  if (f === 'cora-saved-png-file-v1') return 'png';
  throw new Error('보관 파일 종류를 확인하지 못했습니다.');
}
export async function listBrandRetainedFiles(
  s: Pick<BrandFileScope, 'actorId' | 'clientId'>,
  o: Options,
  filter: {
    fileKind?: StoredFileKind | 'all';
    folder?: string;
    tag?: string;
    search?: string;
  } = {}
) {
  const kind = filter.fileKind ?? 'all';
  if (!['all', 'video', 'svg', 'png'].includes(kind))
    throw new Error('보관 파일 종류를 확인하지 못했습니다.');
  const extra: Record<string, string> = { fileKind: kind };
  if (filter.folder !== undefined) extra.folder = organizationLabel(filter.folder, 80);
  if (filter.tag !== undefined) {
    extra.tag = organizationLabel(filter.tag, 32);
    if (!extra.tag) throw new Error('조회할 태그를 입력해 주세요.');
  }
  if (filter.search !== undefined) {
    extra.search = organizationLabel(filter.search, 80);
    if (!extra.search) throw new Error('검색어를 입력해 주세요.');
  }
  const c = context(s, o),
    v = await c.json(c.url(extra));
  if (!v) return null;
  if (
    !Number.isSafeInteger(v.total) ||
    v.total < 0 ||
    !Array.isArray(v.items) ||
    v.items.length > 30 ||
    v.items.length > v.total
  )
    throw new Error('보관 파일 목록을 확인하지 못했습니다.');
  const seen = new Set<string>(),
    items = v.items.map((r: unknown) => {
      const actual = storedFileKind(r);
      if (kind !== 'all' && actual !== kind) throw new Error('조회한 파일 종류가 다릅니다.');
      const scope = storedFileScope({ ...s, fileKind: actual }, r),
        file = receiptOf(r, scope);
      if (seen.has(file.id)) throw new Error('보관 파일 목록이 중복되었습니다.');
      seen.add(file.id);
      return file;
    });
  if (!(await c.session())) return null;
  return { total: v.total as number, items: items as FileReceipt[] };
}
/** Persist this request identity before POST; an ambiguous response is checked with GET, never replayed. */
export async function prepareFileRequest(s: FileScope, o: Options): Promise<FileRequest | null> {
  const c = context(s, o),
    v = await c.json(exportUrl(s) + '&format=' + kindOf(s) + '-check');
  if (!v) return null;
  if (
    v.format !== 'cora-saved-' + kindOf(s) + '-check-v1' ||
    v.clientId !== s.clientId ||
    v.projectId !== s.projectId ||
    v.projectVersion !== s.version ||
    !hash(v.snapshotHash)
  )
    throw new Error('현재 저장 장면을 다시 확인해 주세요.');
  if (!(await c.session())) return null;
  return { ...s, requestId: crypto.randomUUID(), snapshotHash: v.snapshotHash };
}
export function validFileRequest(v: unknown, s: FileScope): v is FileRequest {
  const r = v as FileRequest;
  return (
    !!r &&
    r.actorId === s.actorId &&
    r.clientId === s.clientId &&
    r.projectId === s.projectId &&
    r.version === s.version &&
    (r.fileKind ?? 'video') === (s.fileKind ?? 'video') &&
    ['video', 'svg', 'png'].includes(r.fileKind ?? 'video') &&
    identifier(r.requestId) &&
    hash(r.snapshotHash)
  );
}
export async function retainFileRequest(r: FileRequest, o: Options) {
  const c = context(r, o);
  if (!validFileRequest(r, r)) throw new Error('보관 요청을 확인하지 못했습니다.');
  const { fileKind, ...body } = r;
  const v = await c.json('/api/cora/production-files', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...body,
      action:
        kindOf(r) === 'png'
          ? 'render-and-save-png'
          : kindOf(r) === 'svg'
            ? 'save-saved-svg'
            : 'render-and-save',
      confirm: true,
    }),
  });
  if (!v) return null;
  const receipt = receiptOf(v.receipt, r);
  if (
    receipt.projectVersion !== r.version ||
    receipt.snapshotHash !== r.snapshotHash ||
    receipt.actorId !== r.actorId
  )
    throw new Error('보관 요청의 결과가 다릅니다.');
  if (!(await c.session())) return null;
  return receipt;
}
export async function checkFileRequest(r: FileRequest, o: Options) {
  const c = context(r, o);
  if (!validFileRequest(r, r)) throw new Error('보관 요청을 확인하지 못했습니다.');
  const v = await c.json(
    c.url({ requestId: r.requestId, version: String(r.version), snapshotHash: r.snapshotHash })
  );
  if (!v) return null;
  const receipt = v.receipt === null ? null : receiptOf(v.receipt, r);
  if (
    receipt &&
    (receipt.projectVersion !== r.version ||
      receipt.snapshotHash !== r.snapshotHash ||
      receipt.actorId !== r.actorId)
  )
    throw new Error('보관 요청의 결과가 다릅니다.');
  if (!(await c.session())) return null;
  return { receipt };
}
export function validFileDeletionRequest(v: unknown, s: FileScope): v is FileDeletionRequest {
  const r = v as FileDeletionRequest;
  return (
    !!r &&
    r.actorId === s.actorId &&
    r.clientId === s.clientId &&
    r.projectId === s.projectId &&
    identifier(r.fileId) &&
    hash(r.sha256) &&
    version(r.projectVersion) &&
    ['video', 'svg', 'png'].includes(r.fileKind ?? 'video') &&
    (r.fileKind ?? 'video') === (s.fileKind ?? 'video') &&
    r.filename === `cora-${s.projectId}-v${r.projectVersion}-${r.fileKind ?? 'video'}.zip`
  );
}
export function fileDeletionRequest(s: FileScope, file: FileReceipt): FileDeletionRequest {
  const r = receiptOf(file, s);
  return {
    actorId: s.actorId,
    clientId: s.clientId,
    projectId: s.projectId,
    fileId: r.id,
    sha256: r.sha256,
    projectVersion: r.projectVersion,
    filename: r.filename,
    ...(kindOf(s) !== 'video' ? { fileKind: kindOf(s) } : {}),
  };
}
/** An uncertain POST is resolved only by this explicit GET, never by a missing list item/404. */
export async function checkFileDeletion(s: FileScope, r: FileDeletionRequest, o: Options) {
  if (!validFileDeletionRequest(r, s))
    throw new Error('삭제할 보관 파일 정보를 확인하지 못했습니다.');
  const c = context(s, o),
    v = await c.json(c.url({ fileId: r.fileId, sha256: r.sha256, deletionStatus: '1' }));
  if (!v) return null;
  if (
    v.format !== 'cora-file-deletion-status-v1' ||
    v.clientId !== r.clientId ||
    v.projectId !== r.projectId ||
    v.fileId !== r.fileId ||
    v.sha256 !== r.sha256 ||
    typeof v.deleted !== 'boolean' ||
    (v.deleted
      ? !identifier(v.deletedBy) ||
        typeof v.deletedAt !== 'string' ||
        !Number.isFinite(Date.parse(v.deletedAt))
      : v.deletedAt !== null || v.deletedBy !== null)
  )
    throw new Error('삭제 상태의 파일 정보가 다릅니다.');
  if (!(await c.session())) return null;
  return { deleted: v.deleted as boolean, deletedAt: v.deletedAt as string | null };
}
/** Human confirmation invokes exactly one POST, after current deletion rights and browser actor. */
export async function deleteStoredFile(s: FileScope, r: FileDeletionRequest, o: Options) {
  const before = await checkFileDeletion(s, r, o);
  if (!before) return null;
  if (before.deleted) return before;
  const c = context(s, o),
    v = await c.json('/api/cora/production-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'delete-stored-file',
        confirm: true,
        actorId: r.actorId,
        clientId: r.clientId,
        projectId: r.projectId,
        fileId: r.fileId,
        sha256: r.sha256,
      }),
    });
  if (!v) return null;
  if (
    v.deleted !== true ||
    v.fileId !== r.fileId ||
    typeof v.deletedAt !== 'string' ||
    !Number.isFinite(Date.parse(v.deletedAt)) ||
    !identifier(v.deletedBy) ||
    typeof v.reused !== 'boolean'
  )
    throw new Error('삭제 응답을 확인하지 못했습니다. 삭제 결과 확인으로 조회해 주세요.');
  if (!(await c.session())) return null;
  return { deleted: true, deletedAt: v.deletedAt as string };
}
/** Deliver immutable old-version bytes only after current access and a fresh browser session. */
export async function downloadStoredFile(
  s: FileScope,
  input: FileReceipt,
  o: Options & { save: (bytes: ArrayBuffer, filename: string) => void }
) {
  const c = context(s, o),
    file = receiptOf(input, s);
  if (!c.valid()) return false;
  const fetcher = c.fetcher;
  const response = await fetcher(c.url({ fileId: file.id }), {
    cache: 'no-store',
    signal: o.signal,
  });
  if (!c.valid()) return false;
  if (!response.ok) {
    const v = await response.json().catch(() => null);
    if (!c.valid()) return false;
    throw new Error(typeof v?.error === 'string' ? v.error : '보관 파일을 받지 못했습니다.');
  }
  if (
    response.headers.get('content-type')?.split(';')[0].trim() !== 'application/zip' ||
    response.headers.get('content-disposition') !== `attachment; filename="${file.filename}"` ||
    response.headers.get('X-Cora-File-SHA256') !== file.sha256
  )
    throw new Error('보관 파일의 응답이 다릅니다.');
  const bytes = await response.arrayBuffer();
  if (!c.valid()) return false;
  const magic = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (
    bytes.byteLength !== file.bytes ||
    magic.length !== 4 ||
    magic[0] !== 80 ||
    magic[1] !== 75 ||
    magic[2] !== 3 ||
    magic[3] !== 4
  )
    throw new Error('보관 ZIP 바이트를 확인하지 못했습니다.');
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b =>
    b.toString(16).padStart(2, '0')
  ).join('');
  if (!c.valid()) return false;
  if (digest !== file.sha256)
    throw new Error('보관 ZIP 해시가 다릅니다. 파일을 전달하지 않았습니다.');
  const v = await c.json(c.url({ fileId: file.id, metadata: '1' }));
  if (!v) return false;
  const latest = receiptOf(v.receipt, s);
  if (
    latest.id !== file.id ||
    latest.projectVersion !== file.projectVersion ||
    latest.sha256 !== file.sha256 ||
    latest.bytes !== file.bytes ||
    latest.snapshotHash !== file.snapshotHash
  )
    throw new Error('보관 파일 정보가 바뀌었습니다. 파일을 전달하지 않았습니다.');
  if (!(await c.session()) || !c.valid()) return false;
  o.save(bytes, file.filename);
  return true;
}

/** Stored values are strict; old file lists may omit classification, but editing requires current server metadata. */
export function fileOrganization(value: unknown): FileOrganization {
  const r = value as FileOrganization;
  if (!r || typeof r !== 'object' || Array.isArray(r))
    throw new Error('파일 분류 정보를 확인하지 못했습니다.');
  const valid = validateOrganization({ folder: r.folder, tags: r.tags });
  if (
    !Number.isSafeInteger(r.version) ||
    r.version < 0 ||
    valid.folder !== r.folder ||
    JSON.stringify(valid.tags) !== JSON.stringify(r.tags) ||
    (r.version === 0
      ? r.folder !== '' || r.tags.length !== 0 || r.updatedAt !== null || r.updatedBy !== null
      : !identifier(r.updatedBy) ||
        typeof r.updatedAt !== 'string' ||
        !Number.isFinite(Date.parse(r.updatedAt)))
  )
    throw new Error('파일 분류 정보를 확인하지 못했습니다.');
  return { ...valid, version: r.version, updatedAt: r.updatedAt, updatedBy: r.updatedBy };
}

export function fileClassificationRequest(
  s: FileScope,
  file: FileReceipt,
  organization: unknown
): FileClassificationRequest {
  const r = receiptOf(file, s);
  if (r.canManage !== true) throw new Error('현재 파일 작성자 또는 소유자만 분류할 수 있습니다.');
  const prior = fileOrganization(r.organization);
  return {
    ...fileDeletionRequest(s, r),
    expectedVersion: prior.version,
    organization: validateOrganization(organization),
  };
}
export function validFileClassificationRequest(
  value: unknown,
  s: FileScope
): value is FileClassificationRequest {
  const r = value as FileClassificationRequest;
  try {
    if (
      !validFileDeletionRequest(r, s) ||
      !Number.isSafeInteger(r.expectedVersion) ||
      r.expectedVersion < 0
    )
      return false;
    const valid = validateOrganization(r.organization);
    return (
      valid.folder === r.organization.folder &&
      JSON.stringify(valid.tags) === JSON.stringify(r.organization.tags)
    );
  } catch {
    return false;
  }
}
/** Metadata GET + fresh browser actor only; never resends an uncertain classification POST. */
export async function readFileClassification(s: FileScope, r: FileDeletionRequest, o: Options) {
  if (!validFileDeletionRequest(r, s)) throw new Error('분류할 파일 정보를 확인하지 못했습니다.');
  const c = context(s, o),
    v = await c.json(c.url({ fileId: r.fileId, metadata: '1' }));
  if (!v) return null;
  const file = receiptOf(v.receipt, s);
  if (
    file.id !== r.fileId ||
    file.sha256 !== r.sha256 ||
    file.projectVersion !== r.projectVersion ||
    file.filename !== r.filename
  )
    throw new Error('파일 분류 조회의 대상이 다릅니다.');
  const organization = fileOrganization(file.organization);
  if (!(await c.session())) return null;
  return { file: { ...file, organization }, organization };
}
export async function classifyStoredFile(s: FileScope, r: FileClassificationRequest, o: Options) {
  if (!validFileClassificationRequest(r, s))
    throw new Error('파일 분류 요청을 확인하지 못했습니다.');
  const before = await readFileClassification(s, r, o);
  if (!before) return null;
  if (before.file.canManage !== true)
    throw new FileStorageRejected('현재 파일 작성자 또는 소유자만 분류할 수 있습니다.');
  if (before.organization.version !== r.expectedVersion)
    throw new FileStorageRejected(
      '다른 곳에서 파일 분류가 바뀌었습니다. 입력을 유지하고 현재 분류를 다시 조회해 주세요.'
    );
  const c = context(s, o),
    v = await c.json('/api/cora/production-files', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'classify-stored-file',
        confirm: true,
        actorId: r.actorId,
        clientId: r.clientId,
        projectId: r.projectId,
        fileId: r.fileId,
        sha256: r.sha256,
        expectedVersion: r.expectedVersion,
        organization: r.organization,
      }),
    });
  if (!v) return null;
  const organization = fileOrganization(v.organization);
  if (
    v.fileId !== r.fileId ||
    typeof v.changed !== 'boolean' ||
    organization.version !== r.expectedVersion + Number(v.changed) ||
    organization.folder !== r.organization.folder ||
    JSON.stringify(organization.tags) !== JSON.stringify(r.organization.tags) ||
    (v.changed && organization.updatedBy !== r.actorId)
  )
    throw new Error('파일 분류 저장 응답을 확인하지 못했습니다. 결과 조회로 확인해 주세요.');
  if (!(await c.session())) return null;
  return { organization, changed: v.changed as boolean };
}
