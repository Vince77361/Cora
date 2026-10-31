export interface SavedExportScope {
  actorId: string;
  clientId: string;
  projectId: string;
  version: number;
}
export const savedExportKey = (s: SavedExportScope) =>
  [s.actorId, s.clientId, s.projectId, s.version].join(':');
export function savedExportUrl(s: SavedExportScope) {
  if (
    ![s.actorId, s.clientId, s.projectId].every(v => /^[a-zA-Z0-9-]{1,80}$/.test(v)) ||
    !Number.isSafeInteger(s.version) ||
    s.version < 1
  )
    throw new Error('저장한 콘텐츠와 버전을 먼저 확인해 주세요.');
  return '/api/cora/production-export?' + new URLSearchParams({ ...s, version: String(s.version) });
}
interface SvgCheck {
  format: 'cora-saved-svg-check-v1';
  clientId: string;
  projectId: string;
  projectVersion: number;
  snapshotHash: string;
}
const sha = async (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map(n => n.toString(16).padStart(2, '0'))
    .join('');
/** Only an explicit click calls this. Verify the exact saved SVG ZIP and current permission before delivery. */
export async function downloadSavedExport(
  s: SavedExportScope,
  {
    current,
    save,
    signal,
    fetcher = fetch,
  }: {
    current: () => boolean;
    save: (bytes: ArrayBuffer, filename: string) => void;
    signal: AbortSignal;
    fetcher?: typeof fetch;
  }
) {
  const valid = () => current() && !signal.aborted;
  if (!valid()) return false;
  const url = savedExportUrl(s);
  async function check() {
    const r = await fetcher(url + '&format=svg-check', { cache: 'no-store', signal });
    if (!valid()) return null;
    const p = (await r.json()) as SvgCheck & { error?: string };
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(
        typeof p?.error === 'string' ? p.error : '저장본의 현재 버전을 확인하지 못했습니다.'
      );
    if (
      r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
      !p ||
      p.format !== 'cora-saved-svg-check-v1' ||
      p.clientId !== s.clientId ||
      p.projectId !== s.projectId ||
      p.projectVersion !== s.version ||
      typeof p.snapshotHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(p.snapshotHash)
    )
      throw new Error('저장 SVG의 버전과 파일을 확인하지 못했습니다.');
    return p;
  }
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal });
    if (!valid()) return false;
    const auth = await r.json();
    if (!valid()) return false;
    if (!r.ok || auth.user?.id !== s.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. 파일을 전달하지 않았습니다.');
    return true;
  }
  const source = await check();
  if (!source || !valid() || !(await session()) || !valid()) return false;
  const r = await fetcher(url, { cache: 'no-store', signal });
  if (!valid()) return false;
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    if (!valid()) return false;
    throw new Error(
      typeof v?.error === 'string'
        ? v.error
        : '저장 파일을 받지 못했습니다. 현재 콘텐츠를 새로 확인해 주세요.'
    );
  }
  const filename = `cora-${s.projectId}-v${s.version}-svg.zip`;
  const declared = r.headers.get('x-cora-package-sha256'),
    length = r.headers.get('x-cora-package-bytes');
  if (
    r.headers.get('content-type')?.split(';')[0].trim() !== 'application/zip' ||
    r.headers.get('content-disposition') !== `attachment; filename="${filename}"` ||
    r.headers.get('x-cora-svg-source') !== source.snapshotHash ||
    declared !== source.snapshotHash ||
    !length ||
    !/^[1-9][0-9]{0,7}$/.test(length) ||
    Number(length) > 21_000_000
  )
    throw new Error('저장 버전의 ZIP 응답이 아닙니다. 파일을 전달하지 않았습니다.');
  const bytes = await r.arrayBuffer();
  if (!valid()) return false;
  const magic = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
  if (
    bytes.byteLength !== Number(length) ||
    bytes.byteLength > 21_000_000 ||
    magic.length !== 4 ||
    magic[0] !== 80 ||
    magic[1] !== 75 ||
    magic[2] !== 3 ||
    magic[3] !== 4
  )
    throw new Error('ZIP 파일 응답을 확인하지 못했습니다. 파일을 전달하지 않았습니다.');
  const actual = await sha(bytes);
  if (!valid()) return false;
  if (actual !== declared)
    throw new Error('SVG ZIP 바이트가 저장본과 다릅니다. 파일을 전달하지 않았습니다.');
  const latest = await check();
  if (!latest || !valid()) return false;
  if (latest.snapshotHash !== source.snapshotHash)
    throw new Error('저장 SVG가 바뀌었습니다. 파일을 전달하지 않았습니다.');
  if (!(await session()) || !valid()) return false;
  save(bytes, filename);
  return true;
}
