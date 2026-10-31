import { z } from 'zod';

export const idQuery = z.object({ id: z.string().optional() });
/** 예약·게시 작업 요청. action별 세부 검사는 각 *-api가 한다. */
export const schedulerInput = z.looseObject({
  action: z.string({ error: '지원하지 않는 예약 작업입니다.' }),
});
export const publicationsInput = z.looseObject({
  action: z.string({ error: '현재는 준비·취소만 지원하며 실제 전송은 연결 전입니다.' }),
});
export const simulationInput = z.looseObject({
  id: z
    .string({ error: '작업 식별자가 필요합니다.' })
    .min(1, '작업 식별자가 필요합니다.')
    .max(80, '작업 식별자가 필요합니다.'),
  action: z.string({ error: '지원하지 않는 모의 작업입니다.' }),
});
