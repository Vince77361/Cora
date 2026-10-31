import { NextResponse } from 'next/server';
import { z } from 'zod';
import { store } from '@/lib/db/store';
import { ApiError } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { looseBody } from '@/lib/schemas/common';
import { igOf, instagramReadiness, requireInstagramRequest } from '@/features/publishing/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** GET → redirect to Instagram's consent page (?json=1 returns {url, status} instead). Needs CORA_IG_APP_ID, CORA_IG_APP_SECRET, CORA_IG_REDIRECT_URI, CORA_SECRET_KEY. */
export const GET = defineRoute({
  auth: 'required',
  input: z.object({
    setup: z.string().optional(),
    status: z.string().optional(),
    clientId: z.string().optional(),
    access: z.string().optional(),
    json: z.string().optional(),
  }),
  mapError: e =>
    new ApiError('BAD_REQUEST', (e as Error).message, (e as { status?: number }).status ?? 400),
  handler: async ({ input: q, user, req }) => {
    const ig = igOf(store());
    const address = {
      url: req.url,
      host: req.headers.get('host'),
      origin: req.headers.get('origin'),
      referer: req.headers.get('referer'),
    };
    if (q.setup === '1') return instagramReadiness(process.env, address);
    if (q.status === '1') return ig.status(user.id);
    requireInstagramRequest(process.env, address);
    const clientId = q.clientId ?? '';
    if (clientId && !store().clients.get(user.id, clientId))
      throw new ApiError('NOT_FOUND', '소유한 고객사를 확인해 주세요.', 404);
    const access = q.access === 'manage' ? 'manage' : 'read';
    const url = ig.start(user.id, access, clientId);
    return q.json === '1' ? { url, access } : NextResponse.redirect(url);
  },
});
/** POST {action:'disconnect', igUserId?} removes one connected account (or all when no id). */
export const POST = defineRoute({
  auth: 'required',
  input: looseBody.refine(b => b.action === 'disconnect', { error: '지원하지 않는 요청입니다.' }),
  handler: async ({ input: b, user }) => ({
    disconnected: igOf(store()).disconnect(
      user.id,
      typeof b.igUserId === 'string' && b.igUserId ? b.igUserId : undefined
    ),
  }),
});
