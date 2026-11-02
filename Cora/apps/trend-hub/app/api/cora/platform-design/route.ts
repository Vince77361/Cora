import { store } from '@/lib/db/store';
import { generateText } from '@/lib/ai/gateway';
import { dailyGenerationLimit } from '@/lib/ai/generation-limit';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { assistDesign } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** POST {draft, instruction} -> {draft, applied, rejected}. Never saves; the client saves through the normal project routes. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: legacyErrors(),
  handler: async ({ input: b, user }) => {
    if (store().generationCount(user.id) >= dailyGenerationLimit())
      throw new ApiError('RATE_LIMITED', `하루 ${dailyGenerationLimit()}회 생성 한도입니다.`, 429);
    return assistDesign(b.draft, b.instruction, async p => {
      store().addItem(user.id, 'run', 'AI 디자인 수정 요청', {});
      return (await generateText(user.id, p, 'text', { fresh: true })).text;
    });
  },
});
