import { store } from '@/lib/db/store';
import { user as sessionUser } from '@/lib/http/http';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { productionDocument, productionDocumentErrors } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  maxBytes: 32768,
  tooLarge: '요청이 너무 큽니다.',
  mapError: productionDocumentErrors,
  handler: async ({ input, user, req }) =>
    productionDocument(store(), user.id, input, () => sessionUser(req)?.id),
});
