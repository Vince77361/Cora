import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { json } from '@/lib/cora/http';
import { BUNDLED_FONTS } from '@/lib/cora/video/text-outline';
export const runtime = 'nodejs';
/** D04: the two bundled Korean font files for browser preview and browser PNG export. Public, read-only, cacheable. */
export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  const m = /^(pretendard|noto-sans-kr)-(400|700)$/.exec((await ctx.params).name);
  const font = m && BUNDLED_FONTS.find(f => f.id === m[1]);
  if (!m || !font) return json({ error: '글꼴을 찾을 수 없습니다.' }, 404);
  const file = path.join(process.env.CORA_BUNDLED_FONT_DIR || path.join(process.cwd(), 'assets', 'fonts'), font.files[Number(m[2]) as 400 | 700]);
  return new Response(new Uint8Array(await readFile(file)), { headers: { 'Content-Type': 'font/otf', 'Cache-Control': 'public, max-age=31536000, immutable' } });
}
