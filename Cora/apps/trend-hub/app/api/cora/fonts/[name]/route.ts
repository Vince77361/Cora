import { fontFileResponse } from '@/features/card-editor/server';
export const runtime = 'nodejs';
export async function GET(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  return fontFileResponse((await ctx.params).name);
}
