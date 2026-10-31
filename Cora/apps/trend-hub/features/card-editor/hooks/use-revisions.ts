'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type Revision = {
  version: number;
  created: string;
  slideCount: number;
  captionPreview: string;
  current: boolean;
  kind?: string;
};

export const revisionKeys = {
  list: (userId: string, projectId: string, currentVersion: number) =>
    ['revisions', userId, projectId, currentVersion] as const,
};

/** 저장본 한 건의 저장 이력. 새 판이 저장되면(currentVersion이 바뀌면) 다시 읽는다. */
export function useRevisions(
  userId: string | undefined,
  projectId: string,
  currentVersion: number
) {
  return useQuery({
    queryKey: revisionKeys.list(userId ?? '', projectId, currentVersion),
    queryFn: () =>
      apiFetch<{ revisions: Revision[] }>(
        `/api/cora/revisions?projectId=${encodeURIComponent(projectId)}`
      ),
    enabled: !!userId && !!projectId,
    select: d => d.revisions,
  });
}
