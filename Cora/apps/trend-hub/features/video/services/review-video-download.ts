export type ReviewVideoScope = {
  actorId: string;
  clientId: string;
  reviewId: string;
  version: number;
};
type VideoFile = {
  id: string;
  filename: string;
  bytes: number;
  sha256: string;
  videoBytes: number;
  videoSha256: string;
};
type Check = {
  format: 'cora-review-video-check-v1';
  reviewId: string;
  clientId: string;
  projectId: string;
  projectVersion: number;
  currentProjectVersion: number;
  snapshotHash: string;
  file: VideoFile | null;
};
const hash = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
function checkOf(v: unknown, s: ReviewVideoScope) {
  const c = v as Check;
  if (
    !c ||
    c.format !== 'cora-review-video-check-v1' ||
    c.reviewId !== s.reviewId ||
    c.clientId !== s.clientId ||
    c.projectVersion !== s.version ||
    typeof c.projectId !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(c.projectId) ||
    !hash(c.snapshotHash) ||
    !Number.isSafeInteger(c.currentProjectVersion) ||
    c.currentProjectVersion < 1
  )
    throw new Error('검토 영상의 브랜드와 저장 버전을 확인하지 못했습니다.');
  const f = c.file;
  if (f === null) return c;
  if (
    !f ||
    typeof f.id !== 'string' ||
    !/^[a-zA-Z0-9-]{1,80}$/.test(f.id) ||
    f.filename !== `cora-${c.projectId}-v${s.version}-video.zip` ||
    !hash(f.sha256) ||
    !hash(f.videoSha256) ||
    ![f.bytes, f.videoBytes].every(n => Number.isSafeInteger(n) && n >= 4 && n <= 20_000_000) ||
    f.videoBytes > f.bytes
  )
    throw new Error('보관 영상 파일 정보를 확인하지 못했습니다.');
  return c;
}
/** Explicit private read only. No render retry; cached bytes are discarded after scope/session/file changes. */
export async function downloadReviewVideo(
  s: ReviewVideoScope,
  format: 'mp4' | 'zip',
  {
    current,
    signal,
    receive,
    fetcher = fetch,
  }: {
    current: () => boolean;
    signal: AbortSignal;
    receive: (bytes: ArrayBuffer, filename: string) => void;
    fetcher?: typeof fetch;
  }
) {
  const valid = () => current() && !signal.aborted;
  if (!valid()) return false;
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal });
    if (!valid()) return false;
    const v = await r.json();
    if (!valid()) return false;
    if (!r.ok || v.user?.id !== s.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. 영상을 전달하지 않았습니다.');
    return true;
  }
  if (!(await session()) || !valid()) return false;
  const url =
    '/api/cora/review-video?' +
    new URLSearchParams({ ...s, version: String(s.version), format: 'check' });
  async function check() {
    const r = await fetcher(url, { cache: 'no-store', signal });
    if (!valid()) return null;
    const v = await r.json();
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(typeof v?.error === 'string' ? v.error : '검토 영상을 확인하지 못했습니다.');
    if (r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new Error('검토 영상 응답이 아닙니다.');
    return checkOf(v, s);
  }
  const c = await check();
  if (!c || !valid()) return false;
  if (!c.file) throw new Error('이 검토 버전으로 보관한 영상이 없습니다. 새로 만들지 않았습니다.');
  const file = c.file,
    query = new URLSearchParams({
      ...s,
      version: String(s.version),
      format,
      fileId: file.id,
      sha256: file.sha256,
      snapshotHash: c.snapshotHash,
    });
  const r = await fetcher('/api/cora/review-video?' + query, { cache: 'no-store', signal });
  if (!valid()) return false;
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    if (!valid()) return false;
    throw new Error(
      typeof v?.error === 'string'
        ? v.error
        : '검토 영상을 읽지 못했습니다. 자동으로 다시 요청하지 않습니다.'
    );
  }
  const filename =
      format === 'mp4' ? `cora-${c.projectId}-v${s.version}-review.mp4` : file.filename,
    sha256 = format === 'mp4' ? file.videoSha256 : file.sha256,
    size = format === 'mp4' ? file.videoBytes : file.bytes;
  if (
    r.headers.get('content-type')?.split(';')[0].trim() !==
      (format === 'mp4' ? 'video/mp4' : 'application/zip') ||
    r.headers.get('content-disposition') !==
      `${format === 'mp4' ? 'inline' : 'attachment'}; filename="${filename}"` ||
    r.headers.get('x-cora-file-sha256') !== sha256
  )
    throw new Error('검토 영상 파일의 응답 정보가 다릅니다.');
  const bytes = await r.arrayBuffer();
  if (!valid()) return false;
  if (bytes.byteLength !== size || bytes.byteLength > 20_000_000)
    throw new Error('검토 영상 바이트 수가 다릅니다.');
  if (!globalThis.crypto?.subtle)
    throw new Error(
      '이 접속 환경에서 파일 바이트를 확인할 수 없습니다. 영상을 전달하지 않았습니다.'
    );
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  if (!valid()) return false;
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') !== sha256)
    throw new Error('검토 영상의 바이트 검사가 실패했습니다.');
  const latest = await check();
  if (!latest || !valid()) return false;
  if (
    latest.projectId !== c.projectId ||
    latest.snapshotHash !== c.snapshotHash ||
    latest.file?.id !== file.id ||
    latest.file.sha256 !== file.sha256 ||
    latest.file.videoSha256 !== file.videoSha256
  )
    throw new Error('검토 공유 또는 보관 파일이 바뀌었습니다. 다시 조회해 주세요.');
  if (!(await session()) || !valid()) return false;
  receive(bytes, filename);
  return true;
}
