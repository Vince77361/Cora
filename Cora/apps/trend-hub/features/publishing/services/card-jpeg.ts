import sharp from 'sharp';
import type { Project } from '@/features/card-editor/server';
import { savedPngSourceData } from '@/features/library/server';
import { assertRenderImages } from '@/features/card-editor/server';
import { useBundledFontconfig } from '@/features/card-editor/server';
// 서버 PNG와 같은 번들 한글 글꼴로 그린다.
useBundledFontconfig();

/** 승인 버전 카드를 Instagram 게시용 JPEG로(장당 8MB 이하, 최대 10장 — Instagram 캐러셀 한도). */
export async function renderCardJpegs(project: Project) {
  const source = savedPngSourceData(project, project.clientId ?? '', project.id, project.version);
  if (source.cards.length > 10)
    throw new Error('Instagram은 한 게시물에 카드 10장까지 올릴 수 있습니다.');
  await assertRenderImages(source.cards);
  const out: Buffer[] = [];
  for (const svg of source.cards) {
    const jpeg = await sharp(Buffer.from(svg, 'utf8'), {
      density: 72,
      limitInputPixels: 1080 * 1920,
      failOn: 'error',
    })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer();
    if (jpeg.byteLength > 8_000_000) throw new Error('카드 이미지가 8MB를 넘습니다.');
    out.push(jpeg);
  }
  return out;
}
