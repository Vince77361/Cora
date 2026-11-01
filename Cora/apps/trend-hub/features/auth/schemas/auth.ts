import { z } from 'zod';
import { loginSchema } from '@/lib/schemas/auth';

/** 가입·로그인 요청: 화면과 같은 이메일·비밀번호 검사에 mode와 약관 판을 더한다. */
export const sessionInput = loginSchema.extend({
  mode: z.enum(['signup', 'login'], { error: '가입 또는 로그인 중 하나를 골라 주세요.' }),
  /** 가입하면서 체크한 약관 판. 없거나 틀려도 가입은 막지 않는다. */
  consent: z.string().optional().catch(undefined),
  /** 가입할 때 만 14세 이상임을 확인했는지. 가입에만 필요하다. */
  ageConfirmed: z.boolean().optional(),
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
