'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type AutopostAccount = {
  igUserId: string;
  username: string;
  active: boolean;
  canPublish: boolean;
};
export type AutopostPlan = {
  queueId: string;
  state: string;
  live: boolean;
  scheduledLocal: string;
  accountLabel: string;
  title: string;
  publicUrl: string | null;
  attempts: number;
};
export type AutopostState = {
  settings: { enabled: boolean; igUserId: string | null; time: string; allowLive: boolean };
  accounts: AutopostAccount[];
  gate: { live: boolean; reasons: string[] };
  plans: AutopostPlan[];
  preparation: { enabled: boolean; cadence: 'daily' | 'weekly'; nextAt: string };
  running: boolean;
};

export const autopostKeys = {
  all: (userId: string) => ['autopost', userId] as const,
  state: (userId: string, clientId: string) => [...autopostKeys.all(userId), clientId] as const,
};

/** 자동 게시 설정·예약 목록. 화면을 열어 두면 30초마다 다시 읽는다. */
export function useAutopost(userId: string | undefined, clientId: string) {
  return useQuery({
    queryKey: autopostKeys.state(userId ?? '', clientId),
    queryFn: () =>
      apiFetch<AutopostState>(`/api/cora/autopost?clientId=${encodeURIComponent(clientId)}`),
    enabled: !!userId && !!clientId,
    refetchInterval: 30_000,
  });
}

/** 설정 저장·예약 취소. 서버가 돌려준 새 상태를 그대로 캐시에 넣는다. */
export function useAutopostMutation(userId: string | undefined, clientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<AutopostState>('/api/cora/autopost', { json: { clientId, ...body } }),
    onSuccess: d => qc.setQueryData(autopostKeys.state(userId ?? '', clientId), d),
  });
}
