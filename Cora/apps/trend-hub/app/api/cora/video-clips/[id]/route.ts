import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { clipPath, removeClip, videoStore } from '@/features/video/server';
export const runtime = 'nodejs';
const notFound = () => new ApiError('NOT_FOUND', '클립을 찾을 수 없습니다.', 404);
export const GET = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    if (!videoStore().getClip(user.id, params.id)) throw notFound();
    try {
      return new NextResponse(new Uint8Array(await readFile(clipPath(user.id, params.id))), {
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Disposition': 'attachment; filename="cora-clip.mp4"',
          'Cache-Control': 'private, no-store',
        },
      });
    } catch {
      throw new ApiError('NOT_FOUND', '클립 파일이 없습니다.', 404);
    }
  },
});
export const DELETE = defineRoute({
  auth: 'required',
  handler: async ({ user, params }) => {
    if (!(await removeClip(user.id, params.id).catch(() => false))) throw notFound();
    return { deleted: true };
  },
});
