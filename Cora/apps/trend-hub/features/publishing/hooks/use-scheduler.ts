'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export const schedulerKeys = {
  all: (userId: string) => ['scheduler', userId] as const,
};

/** 예약 작업 목록과 백그라운드 실행 여부. 구체적인 작업 모양은 화면이 정한다. */
export function useSchedulerOverview<T>(userId: string | undefined) {
  return useQuery({
    queryKey: schedulerKeys.all(userId ?? ''),
    queryFn: () =>
      apiFetch<{ jobs: T[]; background: boolean; aiAutomation: boolean }>('/api/cora/scheduler'),
    enabled: !!userId,
  });
}
