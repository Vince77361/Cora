import { NextRequest } from 'next/server';
import { json } from '@/lib/http/http';
import { auth } from '@/lib/cora/video/http';
import { videoStore } from '@/lib/cora/video/db';
import { sourcePath } from '@/lib/cora/video/clips';
import { mediaResponse } from '@/lib/cora/video/media-file';
export const runtime = 'nodejs';
/** The user's own uploaded scene video, for playback in the editor viewer (Range supported). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = auth(req, false);
  if ('res' in a) return a.res;
  const s = videoStore().getSource(a.u.id, (await ctx.params).id);
  if (!s || s.status !== 'ready') return json({ error: '원본 영상을 찾을 수 없습니다.' }, 404);
  return mediaResponse(sourcePath(a.u.id, s), s.ext, req.headers.get('range')).catch(() =>
    json({ error: '원본 영상을 찾을 수 없습니다.' }, 404)
  );
}
