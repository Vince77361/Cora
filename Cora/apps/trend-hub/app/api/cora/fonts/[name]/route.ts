import { defineRoute } from '@/lib/http/route';
import { fontFileResponse } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const GET = defineRoute({
  auth: 'none',
  handler: async ({ params }) => fontFileResponse(params.name),
});
