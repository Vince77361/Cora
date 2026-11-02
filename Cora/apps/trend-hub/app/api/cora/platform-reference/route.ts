import { store } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { dailyGenerationLimit } from '@/lib/ai/generation-limit';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { created, defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { makeReferenceIdeas } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** POST {url | text, brand?, audience?} -> five ideas saved as a material work item with source URL and fetched-at. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: legacyErrors(),
  handler: async ({ input: b, user }) => {
    if (store().generationCount(user.id) >= dailyGenerationLimit())
      throw new ApiError('RATE_LIMITED', `하루 ${dailyGenerationLimit()}회 생성 한도입니다.`, 429);
    const r = await makeReferenceIdeas(user.id, b as never, async p => {
      store().addItem(user.id, 'run', 'AI 참고 콘텐츠 아이디어 요청', {});
      return (await generateText(user.id, p, 'text', { fresh: true })).text;
    });
    return created(r);
  },
});
