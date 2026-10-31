import { z } from 'zod';

const token = z
  .string()
  .optional()
  .transform(v => (typeof v === 'string' ? v.slice(0, 80) : ''));
export const creatorInviteQuery = z.object({ invite: token });
export const creatorConnectInput = z.object({
  invite: token,
  action: z.enum(['start', 'disconnect'], { error: '지원하지 않는 작업입니다.' }),
});
