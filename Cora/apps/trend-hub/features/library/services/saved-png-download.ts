import { png } from '@/features/card-editor';
import { zip } from '@/features/card-editor';
import { savedExportUrl, type SavedExportScope } from './saved-export-download';
import { assertBrowserRenderImages } from '@/features/card-editor';
import { toErrorMessage } from '@/lib/http/errors';

interface PngSource {
  format: 'cora-saved-png-source-v1';
  clientId: string;
  projectId: string;
  projectVersion: number;
  width: number;
  height: number;
  cards: string[];
  caption: string;
  snapshotHash: string;
}
const enc = new TextEncoder();
function sourceOf(v: unknown, s: SavedExportScope): PngSource {
  const p = v as PngSource;
  if (
    !p ||
    p.format !== 'cora-saved-png-source-v1' ||
    p.clientId !== s.clientId ||
    p.projectId !== s.projectId ||
    p.projectVersion !== s.version ||
    p.width !== 1080 ||
    ![1080, 1350, 1920].includes(p.height) ||
    !Array.isArray(p.cards) ||
    p.cards.length < 2 ||
    p.cards.length > 12 ||
    typeof p.caption !== 'string' ||
    p.caption.length > 5000 ||
    typeof p.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(p.snapshotHash)
  )
    throw new Error('저장 버전의 PNG 자료를 확인하지 못했습니다.');
  for (const svg of p.cards) {
    if (
      typeof svg !== 'string' ||
      !svg.startsWith('<svg ') ||
      !svg.includes(`width="1080" height="${p.height}"`) ||
      /<(?:script|foreignObject)\b|<[^>]*\son\w+\s*=|\bhref="(?!data:image\/(?:png|jpeg|webp);base64,)/i.test(
        svg
      )
    )
      throw new Error('PNG 카드의 형식을 확인하지 못했습니다.');
  }
  if (enc.encode(JSON.stringify(p)).byteLength > 20_001_000)
    throw new Error('PNG 자료가 너무 큽니다. 사진을 줄여 주세요.');
  return p;
}
const hash = async (bytes: Uint8Array) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer as ArrayBuffer)
    )
  )
    .map(n => n.toString(16).padStart(2, '0'))
    .join('');
function checkPng(bytes: Uint8Array, p: PngSource) {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 33 ||
    bytes.byteLength > 20_000_000 ||
    signature.some((v, i) => bytes[i] !== v) ||
    String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR'
  )
    throw new Error('PNG 변환 결과를 확인하지 못했습니다.');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint32(16) !== p.width || v.getUint32(20) !== p.height)
    throw new Error('PNG 크기가 저장 카드와 다릅니다.');
}
/** Explicit browser rasterization only; existing PNG renderer, no AI/provider/file record writes. */
export async function downloadSavedPng(
  s: SavedExportScope,
  {
    current,
    save,
    signal,
    fetcher = fetch,
    rasterize = png,
    fontsReady = () => document.fonts.ready,
    preview,
    output = 'cards',
  }: {
    output?: 'cards' | 'first-card';
    current: () => boolean;
    save: (bytes: ArrayBuffer, filename: string) => void;
    signal: AbortSignal;
    fetcher?: typeof fetch;
    rasterize?: (svg: string) => Promise<Uint8Array>;
    fontsReady?: () => Promise<unknown>;
    preview?: (cards: Uint8Array[]) => void;
  }
) {
  const valid = () => current() && !signal.aborted;
  if (!valid()) return false;
  if (output !== 'cards' && output !== 'first-card')
    throw new Error('PNG 출력 범위를 확인하지 못했습니다.');
  const base = savedExportUrl(s);
  async function read(format: string) {
    const r = await fetcher(base + '&format=' + format, { cache: 'no-store', signal });
    if (!valid()) return null;
    const data = await r.json();
    if (!valid()) return null;
    if (!r.ok) throw new Error(toErrorMessage(data, '저장 콘텐츠를 다시 확인해 주세요.'));
    if (r.headers.get('content-type')?.split(';')[0].trim() !== 'application/json')
      throw new Error('저장 파일 응답이 아닙니다.');
    return data;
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
  const data = await read('png-source');
  if (!valid()) return false;
  const source = sourceOf(data, s);
  // Recheck the browser actor before decoding photos, waiting for fonts or converting cards.
  if (!(await session()) || !valid()) return false;
  try {
    await assertBrowserRenderImages(source.cards);
  } catch (e) {
    if (!valid()) return false;
    throw e;
  }
  if (!valid()) return false;
  await fontsReady();
  if (!valid()) return false;
  const cards: Uint8Array[] = [],
    entries: { name: string; bytes: Uint8Array }[] = [];
  for (const [i, svg] of (output === 'first-card'
    ? source.cards.slice(0, 1)
    : source.cards
  ).entries()) {
    const bytes = await rasterize(svg);
    if (!valid()) return false;
    checkPng(bytes, source);
    cards.push(bytes);
    entries.push({ name: `cards/card-${String(i + 1).padStart(2, '0')}.png`, bytes });
    if (entries.reduce((n, e) => n + e.bytes.byteLength, 0) > 20_000_000)
      throw new Error('PNG 파일이 너무 큽니다. 사진이나 장수를 줄여 주세요.');
  }
  let packed: Uint8Array;
  if (output === 'first-card') {
    // Only the first stored card is converted; copy exactly its view, never its backing buffer.
    packed = Uint8Array.from(cards[0]);
  } else {
    entries.push({ name: 'caption.txt', bytes: enc.encode(source.caption) });
    const manifest = {
      format: 'cora-browser-png-export-v1',
      clientId: s.clientId,
      projectId: s.projectId,
      projectVersion: s.version,
      width: source.width,
      height: source.height,
      cardCount: cards.length,
      sourceSnapshotHash: source.snapshotHash,
      renderer: 'existing browser SVG canvas renderer',
      fontPolicy: 'installed browser fonts; substitution may change appearance',
      policy: { publishing: false, approvalCopied: false, hosted: false, videoVerified: false },
      files: await Promise.all(
        entries.map(async e => ({
          name: e.name,
          bytes: e.bytes.byteLength,
          sha256: await hash(e.bytes),
        }))
      ),
    };
    if (!valid()) return false;
    entries.push(
      { name: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
      {
        name: 'README.txt',
        bytes: enc.encode(
          'Cora 저장본 PNG·캡션\n\n이 브라우저에서 저장 버전의 SVG를 PNG로 변환했습니다. 설치 글꼴과 대체 글꼴에 따라 모양이 달라질 수 있습니다. manifest.json의 ID·버전·파일 바이트·SHA256을 확인하세요.\n게시·고객승인·영상 완료를 뜻하지 않습니다. 카드 문안과 사진은 포함되며 별도 원문 자료·프로젝트JSON·이메일은 추가하지 않습니다.\n'
        ),
      }
    );
    packed = zip(entries);
    if (packed.byteLength > 21_000_000) throw new Error('PNG ZIP 파일이 너무 큽니다.');
  }
  // Rendering is asynchronous: recheck current rights, exact version and source after rasterization.
  const check = await read('png-check');
  if (!valid()) return false;
  if (
    check?.format !== 'cora-saved-png-check-v1' ||
    check.clientId !== s.clientId ||
    check.projectId !== s.projectId ||
    check.projectVersion !== s.version ||
    check.snapshotHash !== source.snapshotHash
  )
    throw new Error('저장 콘텐츠가 바뀌었습니다. 파일을 전달하지 않았습니다.');
  if (!(await session()) || !valid()) return false;
  preview?.(cards);
  save(
    packed.buffer as ArrayBuffer,
    output === 'first-card'
      ? `cora-${s.projectId}-v${s.version}-first-card.png`
      : `cora-${s.projectId}-v${s.version}-png.zip`
  );
  return true;
}
