import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import type { CoraStore } from '@/lib/db/store';
import { productionPngSource } from './production-export';
import { assertRenderImages } from '@/features/card-editor/server';
import { withUserLock } from '@/features/video/server';

type Source = ReturnType<typeof productionPngSource>;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
/** A bounded PDF 1.4 image document. Each RGB card is lossless; text is rasterized, not editable. */
export function cardImagesPdf(images: Uint8Array[], width: number, height: number) {
  if (
    ![1080].includes(width) ||
    ![1080, 1350, 1920, 1440, 608].includes(height) ||
    images.length < 2 ||
    images.length > 12 ||
    images.some(b => b.byteLength !== width * height * 3)
  )
    throw new Error('PDF_GEOMETRY');
  const objects: Buffer[] = [];
  const object = (text: string) => objects.push(Buffer.from(text, 'ascii'));
  const stream = (dictionary: string, bytes: Buffer) =>
    objects.push(
      Buffer.concat([
        Buffer.from(`<< ${dictionary} /Length ${bytes.byteLength} >>\nstream\n`, 'ascii'),
        bytes,
        Buffer.from('\nendstream', 'ascii'),
      ])
    );
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(
    `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`
  );
  for (const [i, rgb] of images.entries()) {
    const page = 3 + i * 3;
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Card ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`
    );
    stream('', Buffer.from(`q\n${width} 0 0 ${height} 0 0 cm\n/Card Do\nQ\n`, 'ascii'));
    stream(
      `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`,
      deflateSync(rgb)
    );
  }
  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')],
    offsets = [0];
  let offset = parts[0].length;
  for (const [i, body] of objects.entries()) {
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    offsets.push(offset);
    parts.push(part);
    offset += part.length;
  }
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets
        .slice(1)
        .map(n => String(n).padStart(10, '0') + ' 00000 n \n')
        .join(
          ''
        )}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
      'ascii'
    )
  );
  const bytes = Buffer.concat(parts);
  if (bytes.length > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
  return Uint8Array.from(bytes);
}
/** PDF deliberately shares the stored card source/hash, never client SVG or uploaded render output. */
export function savedPdfInput(s: CoraStore, actor: string, b: Record<string, unknown>) {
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
        ].includes(k)
    ) ||
    b.action !== 'render-saved-pdf' ||
    b.confirm !== true ||
    typeof b.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.snapshotHash)
  )
    throw new Error('INVALID_PDF_REQUEST');
  if (b.actorId !== actor) throw new Error('ACTOR_CHANGED');
  const source = productionPngSource(s, actor, b.clientId, b.projectId, b.version);
  if (source.snapshotHash !== b.snapshotHash) throw new Error('CONFLICT');
  return source;
}
export function assertSavedPdfCurrent(
  s: CoraStore,
  actor: string,
  source: Source,
  currentActor: () => string | undefined
) {
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const current = productionPngSource(
    s,
    actor,
    source.clientId,
    source.projectId,
    source.projectVersion
  );
  if (current.snapshotHash !== source.snapshotHash) throw new Error('CONFLICT');
}
/** Explicit in-memory conversion only. Every embedded photo is decoded before the first card is rasterized. */
export async function renderSavedPdf(source: Source, actor: string, current: () => void) {
  return withUserLock(actor, async () => {
    current();
    await assertRenderImages(source.cards);
    current();
    const images: Uint8Array[] = [];
    for (const svg of source.cards) {
      current();
      const { data, info } = await sharp(Buffer.from(svg), {
        density: 72,
        limitInputPixels: 1080 * 1920,
        failOn: 'error',
      })
        .flatten({ background: '#ffffff' })
        .toColourspace('srgb')
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      current();
      if (info.width !== source.width || info.height !== source.height || info.channels !== 3)
        throw new Error('PDF_GEOMETRY');
      images.push(data);
    }
    const bytes = cardImagesPdf(images, source.width, source.height);
    current();
    return {
      bytes,
      sha256: sha(bytes),
      pageCount: images.length,
      filename: `cora-${source.projectId}-v${source.projectVersion}.pdf`,
    };
  });
}
