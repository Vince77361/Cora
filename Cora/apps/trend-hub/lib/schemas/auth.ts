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
});
export type LoginValues = z.input<typeof loginSchema>;
export type SignupValues = z.input<typeof signupSchema>;
