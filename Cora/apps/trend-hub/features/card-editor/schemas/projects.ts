import { z } from 'zod';
import { actorId } from '@/lib/schemas/common';

export const projectsQuery = z.object({
  photos: z.string().optional(),
  clientId: z.string().optional(),
});
export const revisionsQuery = z.object({ actorId, projectId: z.string().optional() });
export const revisionsInput = z.object({
  actorId: z.string().optional(),
  action: z.literal('restore', { error: '지원하지 않는 요청입니다.' }),
  projectId: z.unknown().optional(),
  version: z.unknown().optional(),
  currentVersion: z.unknown().optional(),
});

/** 저장본 한 건 읽기: 그림·사진 파일·로고 배치 같은 보기 방식을 쿼리로 고른다. */
export const projectQuery = z.object({
  thumb: z.string().optional(),
  image: z.string().optional(),
  format: z.string().optional(),
  actorId: z.string().optional(),
  clientId: z.string().optional(),
  version: z.string().optional(),
  snapshotHash: z.string().optional(),
});
