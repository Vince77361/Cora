// 번들 카드 글꼴 파일을 내려준다. 이름은 정해진 글꼴·굵기만 받아 경로 조작을 막는다.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { json } from '@/lib/http/http';
import { BUNDLED_FONTS } from '@/features/video/server';

/** D04: 브라우저 미리보기와 PNG 내보내기용 번들 한글 글꼴 두 가지. 공개·읽기 전용·캐시 가능. */
export async function fontFileResponse(name: string) {
  const m = /^(pretendard|noto-sans-kr)-(400|700)$/.exec(name);
  const font = m && BUNDLED_FONTS.find(f => f.id === m[1]);
  if (!m || !font) return json({ error: '글꼴을 찾을 수 없습니다.' }, 404);
  const file = path.join(
    process.env.CORA_BUNDLED_FONT_DIR || path.join(process.cwd(), 'assets', 'fonts'),
    font.files[Number(m[2]) as 400 | 700]
  );
  return new Response(new Uint8Array(await readFile(file)), {
    headers: { 'Content-Type': 'font/otf', 'Cache-Control': 'public, max-age=31536000, immutable' },
  });
}
