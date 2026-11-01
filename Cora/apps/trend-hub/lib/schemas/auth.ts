import { z } from 'zod';

const passwordMessage = '비밀번호는 10~128자로 적어 주세요.';

/** 로그인·가입 화면과 서버 라우트가 함께 쓰는 입력 검사. */
export const loginSchema = z.object({
  email: z
    .string({ error: '이메일을 입력해 주세요.' })
    .max(254, '이메일 형식을 확인해 주세요.')
    .trim()
    .toLowerCase()
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, '이메일 형식을 확인해 주세요.'),
  password: z.string({ error: passwordMessage }).min(10, passwordMessage).max(128, passwordMessage),
});
export const signupSchema = loginSchema.extend({
  /** 가입 화면에서 약관에 동의했는지. 안 해도 가입은 되고, 로그인 뒤 동의 띠가 뜬다. */
  consent: z.boolean().optional(),
  /** 만 14세 미만은 가입할 수 없다(개인정보 보호법 제22조의2). 서버도 같은 확인을 요구한다. */
  ageConfirmed: z
    .boolean({ error: '만 14세 이상만 가입할 수 있어요. 나이 확인에 체크해 주세요.' })
    .refine(v => v, '만 14세 이상만 가입할 수 있어요. 나이 확인에 체크해 주세요.'),
});
/** 로그인 화면용: 가입 화면과 같은 폼을 쓰므로 모양은 같고, 동의·나이 확인은 검사하지 않는다. */
export const loginFormSchema = loginSchema.extend({
  consent: z.boolean().optional(),
  ageConfirmed: z.boolean(),
});
export type LoginValues = z.input<typeof loginSchema>;
export type SignupValues = z.input<typeof signupSchema>;
