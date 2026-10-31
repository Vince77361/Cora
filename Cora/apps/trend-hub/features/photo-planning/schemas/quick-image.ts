import { z } from 'zod';

/** 사진 1장 만들기 요청. */
export const quickImageInput = z.object({
  target: z.enum(['card', 'video'], { error: '사진을 넣을 곳을 확인해 주세요.' }),
  clientId: z.string().nullish(),
  description: z.string({ error: '만들 사진을 설명해 주세요.' }),
  headline: z.string().optional(),
  body: z.string().optional(),
  ratio: z.string().optional(),
  style: z.string().optional(),
  confirm: z.boolean().optional(),
});
