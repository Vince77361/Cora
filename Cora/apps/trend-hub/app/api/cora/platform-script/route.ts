import { legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { scriptToDraft } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** POST {script, brand, audience?, goal?, title?} -> {draft, scenes}. Pure text split, no AI, nothing saved. */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody,
  mapError: legacyErrors(),
  handler: async ({ input: b }) =>
    scriptToDraft({
      script: b.script,
      brand: String(b.brand ?? '').trim(),
      audience: typeof b.audience === 'string' ? b.audience : undefined,
      goal: typeof b.goal === 'string' && b.goal.trim() ? b.goal : undefined,
      title: typeof b.title === 'string' ? b.title : undefined,
    } as never),
});
