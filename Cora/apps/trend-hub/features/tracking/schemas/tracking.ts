import { z } from 'zod';

/** 추적 묶음 만들기. */
export const trackingGroupSchema = z.object({
  name: z
    .string({ error: '묶음 이름을 입력해 주세요.' })
    .max(40, '묶음 이름은 40자 이내로 적어 주세요.')
    .trim()
    .min(1, '묶음 이름을 입력해 주세요.'),
});

/** 추적할 게시물·릴스 링크 넣기. */
export const trackingPostSchema = z.object({
  url: z
    .string({ error: '게시물 링크를 붙여 넣어 주세요.' })
    .trim()
    .min(1, '게시물 링크를 붙여 넣어 주세요.')
    .regex(/^https?:\/\//i, 'https://로 시작하는 링크를 붙여 넣어 주세요.'),
});
export type TrackingGroupValues = z.input<typeof trackingGroupSchema>;
export type TrackingPostValues = z.input<typeof trackingPostSchema>;
