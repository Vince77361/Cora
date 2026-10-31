// 결과 3열 카드의 그림: 저장본 첫 장을 서버에서 작은 JPEG로 그린다(번들 한글 글꼴, SVG를 그대로 내보내지 않는다).
import sharp from 'sharp';
import { artwork } from './artwork';
import type { Draft } from '@/features/card-editor/utils/model';
import { useBundledFontconfig } from './bundled-fontconfig';
useBundledFontconfig();
export const THUMB_WIDTH = 480;
const cache = new Map<string, Buffer>();
/** key는 콘텐츠 id와 저장본 번호: 저장하면 새 그림이 된다. */
export async function cardThumbnail(key: string, draft: Draft) {
  const hit = cache.get(key);
  if (hit) return hit;
  const svg = artwork(draft.slides[0], draft, 0).svg;
  const out = await sharp(Buffer.from(svg, 'utf8'), {
    density: 72,
    limitInputPixels: 1080 * 1920,
    failOn: 'error',
  })
    .resize({ width: THUMB_WIDTH })
    .flatten({ background: '#ffffff' })
    .jpeg({ quality: 78 })
    .toBuffer();
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
