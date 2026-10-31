import { z } from 'zod';

const credentialsMessage = '이메일과 10~128자 비밀번호를 입력해 주세요.';

/** 가입·로그인 요청. */
export const sessionInput = z.object({
  mode: z.enum(['signup', 'login'], { error: credentialsMessage }),
  email: z
    .string({ error: credentialsMessage })
    .trim()
    .toLowerCase()
    .max(254, credentialsMessage)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, credentialsMessage),
  password: z
    .string({ error: credentialsMessage })
    .min(10, credentialsMessage)
    .max(128, credentialsMessage),
  /** 가입하면서 체크한 약관 판. 없거나 틀려도 가입은 막지 않는다. */
  consent: z.string().optional().catch(undefined),
});

export const consentInput = z.object({
  agree: z.literal(true, { error: '이용약관과 개인정보처리방침에 모두 동의해 주세요.' }),
  version: z.string({ error: '이용약관과 개인정보처리방침에 모두 동의해 주세요.' }),
});

export const accountDeleteInput = z.object({
  action: z.literal('delete', { error: '지원하지 않는 작업입니다.' }),
  confirm: z.literal('탈퇴', { error: '확인 문구로 “탈퇴”를 입력해 주세요.' }),
  password: z.string().optional(),
});

const settingsMessage = '지원하지 않는 설정 작업입니다.';
export const settingsInput = z.discriminatedUnion(
  'action',
  [
    z.object({ action: z.literal('set-language'), language: z.string() }),
    z.object({
      action: z.literal('set-pref'),
      kind: z.string(),
      inapp: z.unknown().optional(),
      email: z.unknown().optional(),
    }),
    z.object({
      action: z.literal('mark-read'),
      id: z.string({ error: '알림을 찾을 수 없습니다.' }),
    }),
    z.object({ action: z.literal('mark-all-read') }),
  ],
  { error: settingsMessage }
);
