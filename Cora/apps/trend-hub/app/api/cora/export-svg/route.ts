import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { figmaZip } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** GET /api/cora/export-svg?projectId= returns a ZIP: cards/card-NN.svg, frames.svg (80px gaps), README.txt. Text stays <text>. */
export const GET = defineRoute({
  auth: 'required',
  input: z.object({ projectId: z.string().optional() }),
  handler: async ({ input, user }) => {
    const p = store().getAccessible(user.id, input.projectId ?? '');
    if (!p) throw new ApiError('NOT_FOUND', '작업을 찾을 수 없습니다.', 404);
    const bytes = figmaZip(p);
    return new Response(bytes.buffer as ArrayBuffer, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="cora-figma.zip"',
        'Cache-Control': 'no-store',
      },
    });
  },
});
