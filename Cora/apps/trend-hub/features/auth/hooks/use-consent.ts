'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { ConsentStatus } from '../services/consent';

export const consentKeys = {
  status: (userId: string) => ['consent', userId] as const,
};

/** 내가 현재 판의 약관에 동의했는지. 로그인하지 않았으면 읽지 않는다. */
export function useConsent(userId: string | undefined) {
  return useQuery({
    queryKey: consentKeys.status(userId ?? ''),
    queryFn: () => apiFetch<{ consent: ConsentStatus }>('/api/cora/consent'),
    enabled: !!userId,
    select: d => d.consent,
  });
}

export function useAgreeMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (version: string) =>
      apiFetch<{ consent: ConsentStatus }>('/api/cora/consent', { json: { agree: true, version } }),
    onSuccess: d => qc.setQueryData(consentKeys.status(userId ?? ''), d),
  });
}
