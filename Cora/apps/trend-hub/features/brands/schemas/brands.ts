import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';
import { clientSchema } from '@/lib/schemas/brand';

export const clientQuery = z.object({ actorId, id: z.string().optional() });
/** 고객사 저장: 화면과 같은 입력 검사(clientSchema)에 열린 작업 구분값을 더한다. 세부 규칙은 clients 서비스가 한 번 더 본다. */
export const clientSaveInput = clientSchema
  .extend({
    actorId: z.unknown().optional(),
    id: z.unknown().optional(),
    version: z.unknown().optional(),
  })
  .loose()
  .refine(b => b.id === undefined || (typeof b.id === 'string' && Number.isInteger(b.version)), {
    error: '고객사 ID와 버전을 확인해 주세요.',
  });

export const clientAccountsQuery = z.object({
  clientId: z.string({ error: '고객사 ID를 확인해 주세요.' }),
});
export const clientAccountsInput = z.looseObject({
  clientId: z.string({ error: '고객사 ID를 확인해 주세요.' }),
  action: z.enum(['bind', 'unbind'], { error: '지원하지 않는 계정 작업입니다.' }),
  igUserId: z.string().optional(),
  expectedBinding: z.unknown().optional(),
});

export const brandChannelsQuery = z.object({ clientId: z.string().optional() });
export const brandChannelsInput = z.looseObject({ clientId: z.string().optional() });
