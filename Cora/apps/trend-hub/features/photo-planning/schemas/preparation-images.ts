import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';

export const photoQuery = z.object({ actorId, clientId: z.string().optional() });
export const photoInput = z.looseObject({ actorId: z.unknown().optional() });
