'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { Metrics } from '../utils/model';

export type TrackedPost = {
  id: string;
  shortcode: string;
  url: string;
  username: string;
  postedAt: string | null;
  source: 'public' | 'connected' | null;
  status: string;
  error: string | null;
  lastPolledAt: string | null;
  nextPollAt: string | null;
  latest: Metrics | null;
  baseline: number | null;
  multiple: number | null;
  series: { at: string; views: number | null; likes: number | null }[];
};
export type TrackingGroup = {
  id: string;
  name: string;
  posts: TrackedPost[];
  totals: Metrics;
  connections: {
    id: string;
    username: string;
    connectedAt: string;
    active: boolean;
    insights: boolean;
  }[];
  invites: { path: string; expiresAt: string }[];
};
export type TrackingState = {
  groups: TrackingGroup[];
  calls: { used: number; limit: number };
  keyReady: boolean;
  running: boolean;
};

export const trackingKeys = {
  all: (userId: string) => ['tracking', userId] as const,
  state: (userId: string, clientId: string) => [...trackingKeys.all(userId), clientId] as const,
};

/** 성과 추적 묶음·게시물·추이. 화면을 열어 두면 60초마다 저장된 값을 다시 읽는다. */
export function useTracking(userId: string | undefined, clientId: string) {
  return useQuery({
    queryKey: trackingKeys.state(userId ?? '', clientId),
    queryFn: () =>
      apiFetch<TrackingState>(`/api/cora/tracking?clientId=${encodeURIComponent(clientId)}`),
    enabled: !!userId && !!clientId,
    refetchInterval: 60_000,
  });
}

/** 묶음 만들기·게시물 넣기·지금 새로고침 같은 작업. 서버가 돌려준 새 상태를 캐시에 넣는다. */
export function useTrackingMutation(userId: string | undefined, clientId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<TrackingState>('/api/cora/tracking', { json: { clientId, ...body } }),
    onSuccess: d => qc.setQueryData(trackingKeys.state(userId ?? '', clientId), d),
  });
}
