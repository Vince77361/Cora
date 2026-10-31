import { z } from 'zod';

export const contentFeedbackQuery = z.object({
  actorId: z.string(),
  clientId: z.string().optional(),
  projectId: z.string().optional(),
});
export const contentFeedbackDeactivateInput = z.looseObject({ actorId: z.string() });
