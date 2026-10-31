// D121 카드 편집기 사진 고르기: 이 브랜드의 저장 콘텐츠에 들어 있는 사진을 서로 다른 것만 모은다.
// 목록에는 사진 자체 대신 위치(콘텐츠·카드)와 해시만 주고, 사진은 하나씩 따로 받는다.
import { createHash } from 'node:crypto';
import type { Draft } from '@/features/card-editor/server';

export const photoHash = (dataUri: string) => createHash('sha256').update(dataUri).digest('hex');
export interface BrandPhoto {
  hash: string;
  projectId: string;
  slide: number;
  title: string;
}
export const BRAND_PHOTO_LIMIT = 30;
export function brandPhotos(
  projects: (Pick<Draft, 'slides' | 'idea' | 'clientId'> & { id: string })[],
  clientId: string
): BrandPhoto[] {
  const out: BrandPhoto[] = [],
    seen = new Set<string>();
  for (const p of projects) {
    if ((p.clientId ?? '') !== clientId) continue;
    for (const [i, s] of p.slides.entries()) {
      if (!s.image) continue;
      const hash = photoHash(s.image);
      if (seen.has(hash)) continue;
      seen.add(hash);
      out.push({ hash, projectId: p.id, slide: i, title: p.idea || '제목 없는 콘텐츠' });
      if (out.length >= BRAND_PHOTO_LIMIT) return out;
    }
  }
  return out;
}
/** data:image/...;base64 를 파일 바이트로. */
export function imageBytes(dataUri: string) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUri);
  if (!m) return null;
  return { type: m[1], bytes: Buffer.from(m[2], 'base64') };
}
