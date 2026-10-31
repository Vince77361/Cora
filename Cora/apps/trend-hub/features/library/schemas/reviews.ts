import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';

export const reviewsQuery = z.object({
  actorId,
  clientId: z.string().optional(),
  id: z.string().optional(),
});
/** 검토 요청·결정·취소. action별 세부 검사는 review-api가 한다. */
export const reviewsInput = z.looseObject({
  actorId: z.unknown().optional(),
  clientId: z.unknown().optional(),
  action: z.string({ error: '지원하지 않는 작업입니다.' }),
});
