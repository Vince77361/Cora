import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { importMaterial } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 5MB PDF를 base64로 보내면 약 6.7MB라서 이 라우트만 7.5MB까지 받는다.
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: 7_500_000,
  tooLarge: 'PDF는 5MB 이내여야 합니다.',
  mapError: legacyErrors(),
  handler: async ({ input, user }) => importMaterial(user.id, input),
});
