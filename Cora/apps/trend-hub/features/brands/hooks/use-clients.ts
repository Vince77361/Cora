'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { AccessibleClient, Client, ClientRevision } from '../services/clients';

// 키 맨 앞에 사용자 ID를 두어 다른 계정으로 바뀌어도 이전 계정의 목록이 보이지 않게 한다.
export const clientKeys = {
  all: (userId: string) => ['clients', userId] as const,
  list: (userId: string) => [...clientKeys.all(userId), 'list'] as const,
  detail: (userId: string, id: string, version?: number) =>
    [...clientKeys.all(userId), 'detail', id, version ?? 0] as const,
};

export function useClients(userId?: string) {
  return useQuery({
    queryKey: clientKeys.list(userId ?? ''),
    queryFn: () =>
      apiFetch<{ workspaceId: string; clients: AccessibleClient[] }>('/api/cora/clients'),
    enabled: !!userId,
    select: d => d.clients,
  });
}

/** 브랜드 한 곳의 수정 이력. 저장해서 버전이 바뀌면 새로 읽는다. */
export function useClientHistory(userId: string | undefined, id?: string, version?: number) {
  return useQuery({
    queryKey: clientKeys.detail(userId ?? '', id ?? '', version),
    queryFn: () =>
      apiFetch<{ client: Client; history: ClientRevision[] }>(
        '/api/cora/clients?' + new URLSearchParams({ id: id! })
      ),
    enabled: !!userId && !!id,
    select: d => d.history,
  });
}

/** 브랜드 맥락 저장. 목록을 다시 읽도록 표시한다. */
export function useClientSave(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<{ client: Client }>('/api/cora/clients', { json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: clientKeys.list(userId ?? '') }),
  });
}
