import { z } from 'zod';

const hex = z.string().regex(/^#[\da-f]{6}$/i, '색상은 #205b4a처럼 적어 주세요.');
const nameField = z
  .string({ error: '브랜드 이름을 입력해 주세요.' })
  .max(80, '브랜드 이름은 80자 이내로 적어 주세요.')
  .trim()
  .min(1, '브랜드 이름을 입력해 주세요.');
const text = (max: number, label: string) =>
  z.string().max(max, `${label}은(는) ${max}자 이내로 적어 주세요.`);

/** 저장해 두고 다시 쓰는 브랜드 설정(카드 만들기 화면의 브랜드 보관). */
export const brandSchema = z.object({
  name: nameField,
  audience: text(160, '대상'),
  goal: text(200, '목표'),
  accent: hex,
  notes: text(2000, '메모').optional(),
});

/** 브랜드 등록·수정(관리 중인 브랜드). 빈 칸은 서버가 기본값으로 채운다. */
export const clientSchema = z.object({
  name: nameField,
  audience: text(160, '대상').optional(),
  goal: text(200, '목표').optional(),
  voice: text(2000, '말투').optional(),
  visualRules: text(2000, '시각 규칙').optional(),
  pillars: text(2000, '주제').optional(),
  avoid: text(2000, '피할 표현').optional(),
  accent: z.union([z.literal(''), hex]).optional(),
  ruleEvidence: text(1000, '근거').optional(),
  changeNote: text(500, '수정 메모').optional(),
  font: z.string().optional(),
  background: z.union([z.literal(''), hex]).optional(),
  textColor: z.union([z.literal(''), hex]).optional(),
});
export type BrandValues = z.input<typeof brandSchema>;
export type ClientValues = z.input<typeof clientSchema>;
