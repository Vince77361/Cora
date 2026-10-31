import { store } from '@/lib/db/store';
import { aiErrors } from '@/lib/http/ai-errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { generateRun } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const maxDuration = 180;
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: aiErrors({ NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' } }),
  handler: async ({ input, user }) => generateRun(store(), user.id, input),
});
