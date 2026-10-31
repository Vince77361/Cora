'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { WorkStatus } from '../utils/model';

/** 저장한 콘텐츠 목록의 한 줄 요약. */
export type ProjectSummary = {
  ownerEmail?: string;
  access?: 'owner' | 'editor';
  clientId?: string;
  id: string;
  version: number;
  brand: string;
  title: string;
  count: number;
  workStatus: WorkStatus;
  updatedAt: string;
};

export const projectKeys = {
  all: (userId: string) => ['projects', userId] as const,
  list: (userId: string) => [...projectKeys.all(userId), 'list'] as const,
};

export function useProjects(userId?: string) {
  return useQuery({
    queryKey: projectKeys.list(userId ?? ''),
    queryFn: () => apiFetch<{ projects: ProjectSummary[] }>('/api/cora/projects'),
    enabled: !!userId,
    select: d => d.projects,
  });
}
