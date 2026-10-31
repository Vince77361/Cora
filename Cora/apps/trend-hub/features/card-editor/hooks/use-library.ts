'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export const libraryKeys = {
  all: (userId: string) => ['library', userId] as const,
  view: (userId: string, clientId: string) => [...libraryKeys.all(userId), clientId] as const,
};

/** 자산 라이브러리(템플릿·로고·CTA). 돌려받는 모양은 화면이 정한다. */
export function useLibrary<T>(userId: string | undefined, clientId: string) {
  return useQuery({
    queryKey: libraryKeys.view(userId ?? '', clientId),
    queryFn: () => apiFetch<T>('/api/cora/library?' + new URLSearchParams({ clientId })),
    enabled: !!userId,
  });
}
