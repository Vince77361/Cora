import { NextRequest } from 'next/server';
import { json } from '@/lib/http/http';
import { auth, bigJson, fail } from '@/features/video/server';
import { saveAudio } from '@/features/video/server';
import { videoStore } from '@/features/video/server';
import { LIMITS } from '@/features/video/server';
export const runtime = 'nodejs';
export async function GET(req: NextRequest) {
  const a = auth(req, false);
  if ('res' in a) return a.res;
  return json({ audio: videoStore().listAudio(a.u.id) });
}
/** F043: POST {name, data (base64 mp3/m4a/wav, <=10MB), license (required), source?} */
export async function POST(req: NextRequest) {
  const a = auth(req, true);
  if ('res' in a) return a.res;
  try {
    if (videoStore().listAudio(a.u.id).length >= LIMITS.audio)
      throw new Error(
        `오디오(배경음악·내 목소리 녹음)는 ${LIMITS.audio}개까지 보관합니다. 안 쓰는 것을 지워 주세요.`
      );
    return json({ audio: await saveAudio(a.u.id, await bigJson(req, 14_500_000)) });
  } catch (e) {
    return fail(e);
  }
}
