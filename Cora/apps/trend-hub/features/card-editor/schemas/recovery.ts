import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';

export const recoveryQuery = z.object({ actorId, id: z.string().optional() });
const unsupported = '지원하지 않는 복구 작업입니다.';
/** actorId는 필수: 이전 로그인에서 대기 중이던 요청이 새 계정에 쓰이지 않게 한다. */
export const recoveryInput = z.discriminatedUnion(
  'action',
  [
    z.object({
      actorId: z.string(),
      action: z.literal('put'),
      id: z.unknown().optional(),
      version: z.unknown().optional(),
      payload: z.unknown().optional(),
    }),
    z.object({
      actorId: z.string(),
      action: z.literal('clear'),
      id: z.unknown().optional(),
      version: z.unknown().optional(),
    }),
  ],
  { error: unsupported }
);
