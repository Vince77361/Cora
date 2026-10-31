import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { videoPath } from '@/features/video/server';
export const runtime = 'nodejs';
/** GET ?format=mp4 (default) | srt (file name carries the language tag, e.g. cora-subtitles.kor.srt) | info (settings, settingsVersion, media manifest, warnings). */
export const GET = defineRoute({
  auth: 'required',
  input: z.object({
    format: z
      .enum(['mp4', 'srt', 'info'], { error: '지원하지 않는 파일 형식입니다.' })
      .default('mp4'),
  }),
  handler: async ({ input, user, params }) => {
    const { id } = params;
    const item = store().item(user.id, id);
    if (!item || item.kind !== 'video')
      throw new ApiError('NOT_FOUND', '영상을 찾을 수 없습니다.', 404);
    if (item.data.status !== 'ready')
      throw new ApiError('CONFLICT', '영상이 준비되지 않았습니다.', 409);
    const format = input.format;
    if (format === 'info') {
      const { scenes: _s, ...rest } = item.data;
      return {
        id,
        ...rest,
        sceneCount: Array.isArray(item.data.scenes) ? item.data.scenes.length : 0,
      };
    }
    if (format === 'srt' && !item.data.subtitles)
      throw new ApiError('NOT_FOUND', '이 영상에는 자막이 없습니다.', 404);
    const lang = item.data.lang === 'eng' ? 'eng' : 'kor';
    try {
      const b = await readFile(
        path.join(videoPath(user.id, id), format === 'srt' ? 'subtitles.srt' : 'video.mp4')
      );
      return new NextResponse(new Uint8Array(b), {
        headers: {
          'Content-Type': format === 'srt' ? 'application/x-subrip; charset=utf-8' : 'video/mp4',
          'Content-Disposition':
            format === 'srt'
              ? `attachment; filename="cora-subtitles.${lang}.srt"`
              : 'attachment; filename="cora-reel.mp4"',
          'Cache-Control': 'private, no-store',
        },
      });
    } catch {
      throw new ApiError('NOT_FOUND', '영상 파일이 없습니다.', 404);
    }
  },
});
