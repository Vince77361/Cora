import { createHash } from 'node:crypto';
import sharp from 'sharp';
import type { productionPngSource } from './production-export';
import { zip } from '@/features/card-editor/server';
import { withUserLock } from '@/features/video/server';
import { assertRenderImages } from '@/features/card-editor/server';
import { useBundledFontconfig } from '@/features/card-editor/server';
// Bundled Korean fonts for server PNGs (D04): set before sharp rasterizes any text.
useBundledFontconfig();
type Source = ReturnType<typeof productionPngSource>;
const enc = new TextEncoder(),
  sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
/** Server rasterization is distinct from the existing browser PNG download and can use different fonts. */
export async function renderSavedPng(source: Source, actor: string) {
  return withUserLock(actor, async () => {
    await assertRenderImages(source.cards);
    const entries: { name: string; bytes: Uint8Array }[] = [],
      cards: { name: string; svgSha256: string; width: number; height: number }[] = [];
    let total = 0;
    for (const [i, svg] of source.cards.entries()) {
      const { data, info } = await sharp(Buffer.from(svg, 'utf8'), {
        density: 72,
        limitInputPixels: 1080 * 1920,
        failOn: 'error',
      })
        .png()
        .toBuffer({ resolveWithObject: true });
      if (info.width !== source.width || info.height !== source.height)
        throw new Error('PNG_GEOMETRY');
      total += data.byteLength;
      if (data.byteLength > 5_000_000 || total > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
      const name = 'cards/card-' + String(i + 1).padStart(2, '0') + '.png';
      entries.push({ name, bytes: data });
      cards.push({ name, svgSha256: sha(enc.encode(svg)), width: info.width, height: info.height });
    }
    entries.push({ name: 'caption.txt', bytes: enc.encode(source.caption) });
    const manifest = {
      format: 'cora-saved-server-png-export-v1' as const,
      clientId: source.clientId,
      projectId: source.projectId,
      projectVersion: source.projectVersion,
      snapshotHash: source.snapshotHash,
      rasterizer: 'sharp-server-svg',
      width: source.width,
      height: source.height,
      cards,
      files: entries.map(e => ({
        name: e.name,
        bytes: e.bytes.byteLength,
        sha256: sha(e.bytes),
      })),
      policy: {
        publishing: false,
        approvalCopied: false,
        hosted: false,
        fontPixelQualityVerified: false,
        browserPNGBytesEquivalentVerified: false,
      },
    };
    entries.push(
      { name: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
      {
        name: 'README.txt',
        bytes: enc.encode(
          '저장 카드 SVG를 서버 글꼴로 변환한 PNG·캡션입니다. 기존 브라우저 PNG 다운로드와 모양이 다를 수 있으므로 모든 카드의 글꼴·사진·배치를 확인하세요.\n게시 승인·전체 픽셀 품질 검증이 아닙니다. 추가 자료 원문 필드·프로젝트 JSON·이메일은 넣지 않습니다. 이미 받은 파일은 회수되지 않습니다.\n'
        ),
      }
    );
    const bytes = zip(entries);
    if (bytes.byteLength > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
    return {
      bytes,
      manifest,
      filename: `cora-${source.projectId}-v${source.projectVersion}-png.zip`,
    };
  });
}
