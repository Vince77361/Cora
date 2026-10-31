'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type PublicationJob = {
  reviewId: string;
  id: string;
  version: number;
  currentVersion: number;
  accountLabel: string;
  scheduledAt: string;
  status: string;
  effectiveStatus: string;
  title: string;
  brand: string;
  caption: string;
};
export type Approval = {
  client_id?: string | null;
  id: string;
  owner_id: string;
  effectiveStatus: string;
  version: number;
  brand?: string;
  title?: string;
};
export type Simulation = { id: string; draft_id: string | null; state: string; attempts: number };
export type RepublishHistory = {
  id: string;
  fromQueueId: string;
  fromDraftId: string | null;
  fromScheduledAt: string | null;
  toDraftId: string;
  toScheduledAt: string | null;
  toStatus: string | null;
};

export const publicationKeys = {
  all: (userId: string) => ['publications', userId] as const,
  list: (userId: string) => [...publicationKeys.all(userId), 'list'] as const,
  approvals: (userId: string) => [...publicationKeys.all(userId), 'approvals'] as const,
  simulations: (userId: string) => [...publicationKeys.all(userId), 'simulations'] as const,
};

export function usePublications(userId: string | undefined) {
  return useQuery({
    queryKey: publicationKeys.list(userId ?? ''),
    queryFn: () =>
      apiFetch<{ publications: PublicationJob[]; republished?: RepublishHistory[] }>(
        '/api/cora/publications'
      ),
    enabled: !!userId,
  });
}

/** 내가 받은·보낸 검토 요청(승인된 것을 게시 준비에 쓴다). */
export function useApprovals(userId: string | undefined) {
  return useQuery({
    queryKey: publicationKeys.approvals(userId ?? ''),
    queryFn: () => apiFetch<{ reviews: Approval[] }>('/api/cora/reviews'),
    enabled: !!userId,
  });
}

export function useSimulations(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: publicationKeys.simulations(userId ?? ''),
    queryFn: () => apiFetch<{ jobs: Simulation[] }>('/api/cora/publications/simulation'),
    enabled: !!userId && enabled,
  });
}
