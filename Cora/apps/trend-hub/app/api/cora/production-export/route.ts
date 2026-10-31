import { z } from 'zod';
import { store } from '@/lib/db/store';
import { assertSameActor, defineRoute } from '@/lib/http/route';
import { productionExportErrors, productionExportRead } from '@/features/library/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 형식별 허용 쿼리와 검사는 productionExportRead가 한다. 여기서는 로그인 사용자만 맞춘다.
export const GET = defineRoute({
  auth: 'required',
  input: z.object({ actorId: z.string({ error: '로그인 사용자가 바뀌었습니다.' }) }).loose(),
  mapError: productionExportErrors,
  handler: async ({ input, user, req }) => {
    assertSameActor(input.actorId, user);
    return productionExportRead(store(), user.id, req.nextUrl.searchParams);
  },
});
