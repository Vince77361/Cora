import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { LIMITS, saveAudio, videoErrors, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user }) => ({ audio: videoStore().listAudio(user.id) }),
});
/** F043: POST {name, data (base64 mp3/m4a/wav, <=10MB), license (required), source?} */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: 14_500_000,
  tooLarge: '요청이 너무 큽니다. 13MB 이내로 보내 주세요.',
  mapError: videoErrors(),
  handler: async ({ input, user }) => {
    if (videoStore().listAudio(user.id).length >= LIMITS.audio)
      throw new Error(
        `오디오(배경음악·내 목소리 녹음)는 ${LIMITS.audio}개까지 보관합니다. 안 쓰는 것을 지워 주세요.`
      );
    return { audio: await saveAudio(user.id, input) };
  },
});
