import { z } from 'zod';

/** 자동 게시 설정 화면의 입력. */
export const autopostSettingsSchema = z.object({
  enabled: z.boolean(),
  igUserId: z.string().nullable(),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '게시 시각을 시:분(예: 19:00)으로 적어 주세요.'),
  allowLive: z.boolean(),
});
export type AutopostSettingsValues = z.input<typeof autopostSettingsSchema>;
