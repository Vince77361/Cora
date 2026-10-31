import { savedExportUrl, type SavedExportScope } from './saved-export-download';
interface Check {
  format: 'cora-saved-document-check-v1';
  clientId: string;
  projectId: string;
  projectVersion: number;
  snapshotHash: string;
  cardCount: number;
}
const sha = async (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map(n => n.toString(16).padStart(2, '0'))
    .join('');
/** One explicit saved text document export. No retry, retention, rasterization or media upload. */
export async function downloadSavedDocument(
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
  const url = savedExportUrl(s) + '&format=document-check';
  async function session() {
    const r = await fetcher('/api/cora/session', { cache: 'no-store', signal });
    if (!valid()) return false;
    const auth = await r.json();
    if (!valid()) return false;
    if (!r.ok || auth.user?.id !== s.actorId)
      throw new Error('로그인 사용자가 바뀌었습니다. DOCX를 전달하지 않았습니다.');
    return true;
  }
  async function check() {
    const r = await fetcher(url, { cache: 'no-store', signal });
    if (!valid()) return null;
    const p = (await r.json()) as Check & { error?: string };
    if (!valid()) return null;
    if (!r.ok)
      throw new Error(typeof p?.error === 'string' ? p.error : '현재 저장 문안을 확인해 주세요.');
    if (
      r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json' ||
      !p ||
      p.format !== 'cora-saved-document-check-v1' ||
      p.clientId !== s.clientId ||
      p.projectId !== s.projectId ||
      p.projectVersion !== s.version ||
      !Number.isInteger(p.cardCount) ||
      p.cardCount < 2 ||
      p.cardCount > 12 ||
      typeof p.snapshotHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(p.snapshotHash)
    )
      throw new Error('저장 문안의 버전과 내용을 확인하지 못했습니다.');
    return p;
  }
  const source = await check();
  if (!source || !valid() || !(await session())) return false;
  const r = await fetcher('/api/cora/production-document', {
    method: 'POST',
    cache: 'no-store',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...s,
      action: 'export-saved-document',
      confirm: true,
      snapshotHash: source.snapshotHash,
    }),
  });
  if (!valid()) return false;
  if (!r.ok) {
    const v = await r.json().catch(() => null);
    if (!valid()) return false;
    throw new Error(
      typeof v?.error === 'string'
        ? v.error
        : 'DOCX 만들기에 실패했습니다. 자동으로 다시 실행하지 않습니다.'
    );
  }
  const filename = `cora-${s.projectId}-v${s.version}.docx`,
    declared = r.headers.get('x-cora-package-sha256'),
    cards = r.headers.get('x-cora-document-cards');
  if (
    r.headers.get('content-type')?.split(';')[0].trim() !==
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    r.headers.get('content-disposition') !== `attachment; filename="${filename}"` ||
    r.headers.get('x-cora-document-source') !== source.snapshotHash ||
    !declared ||
    !/^[a-f0-9]{64}$/.test(declared) ||
    !cards ||
    !/^(?:[2-9]|1[0-2])$/.test(cards) ||
    Number(cards) !== source.cardCount
  )
    throw new Error('저장 버전의 DOCX 응답이 아닙니다.');
  const bytes = await r.arrayBuffer();
  if (!valid()) return false;
  const view = new DataView(bytes);
  if (
    bytes.byteLength < 100 ||
    bytes.byteLength > 1_000_000 ||
    view.getUint32(0, true) !== 0x04034b50 ||
    view.getUint32(bytes.byteLength - 22, true) !== 0x06054b50 ||
    view.getUint16(bytes.byteLength - 12, true) !== 3
  )
    throw new Error('DOCX 파일을 확인하지 못했습니다.');
  const actual = await sha(bytes);
  if (!valid()) return false;
  if (actual !== declared)
    throw new Error('DOCX 바이트가 응답 정보와 다릅니다. 파일을 전달하지 않았습니다.');
  const latest = await check();
  if (!latest || !valid()) return false;
  if (latest.snapshotHash !== source.snapshotHash || latest.cardCount !== source.cardCount)
    throw new Error('저장 문안이 바뀌었습니다. DOCX를 전달하지 않았습니다.');
  if (!(await session()) || !valid()) return false;
  save(bytes, filename);
  return true;
}
