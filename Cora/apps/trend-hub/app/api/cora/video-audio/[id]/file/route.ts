import { NextRequest } from 'next/server';
import { json } from '@/lib/http/http';
import { auth } from '@/lib/cora/video/http';
import { videoStore } from '@/lib/cora/video/db';
import { audioPath } from '@/lib/cora/video/audio';
import { mediaResponse } from '@/lib/cora/video/media-file';
export const runtime = 'nodejs';
/** The user's own uploaded music, for background music playback in the editor viewer (Range supported). */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const a = auth(req, false);
  if ('res' in a) return a.res;
  const row = videoStore().getAudio(a.u.id, (await ctx.params).id);
  if (!row) return json({ error: '배경음악을 찾을 수 없습니다.' }, 404);
  return mediaResponse(audioPath(a.u.id, row), row.ext, req.headers.get('range')).catch(() =>
    json({ error: '배경음악을 찾을 수 없습니다.' }, 404)
  );
}
