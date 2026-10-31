import { z } from 'zod';

export const resultsQuery = z.object({
  actorId: z.string({ error: '로그인 사용자가 바뀌었습니다.' }),
  clientId: z.string().optional(),
  q: z.string().optional(),
  status: z.string().optional(),
  availability: z.string().optional(),
  folder: z.string().optional(),
  tag: z.string().optional(),
  before: z.string().optional(),
  download: z.string().optional(),
});
