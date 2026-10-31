import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';

export const preparationQuery = z.object({
  actorId,
  clientId: z.string().optional(),
  preview: z.string().optional(),
  campaignId: z.string().optional(),
  campaignVersion: z.string().optional(),
  itemId: z.string().optional(),
});
export const preparationInput = z.looseObject({
  actorId: z.unknown().optional(),
  clientId: z.string({ error: '고객사를 선택해 주세요.' }),
  action: z.string().optional(),
  requestKey: z.unknown().optional(),
  campaign: z.unknown().optional(),
});
