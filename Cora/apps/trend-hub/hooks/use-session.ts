'use client';
// 로그인한 사용자와 서버 설정(AI 글쓰기 켜짐 여부)을 한 번 읽어 모든 화면이 나눠 쓴다.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type SessionUser = { id: string; email: string };
export type TextAi = { enabled: boolean; reason: string };
export type SessionData = { user: SessionUser | null; textAi: TextAi | null };

export const sessionKeys = { all: ['session'] as const };

export function useSession() {
  return useQuery({
    queryKey: sessionKeys.all,
    queryFn: () => apiFetch<SessionData>('/api/cora/session'),
    staleTime: 5 * 60_000,
  });
}

export type LoginInput = {
  mode: 'signup' | 'login';
  email: string;
  password: string;
  consent?: string;
  ageConfirmed?: boolean;
  ref?: string;
};

/** 가입·로그인. 다른 계정의 자료가 남지 않도록 성공하면 캐시를 비우고 새 사용자로 채운다. */
export function useLoginMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) =>
      apiFetch<{ user: SessionUser }>('/api/cora/session', { json: input }),
    onSuccess: ({ user }) => {
      const textAi = qc.getQueryData<SessionData>(sessionKeys.all)?.textAi ?? null;
      qc.clear();
      qc.setQueryData<SessionData>(sessionKeys.all, { user, textAi });
    },
  });
}

export function useLogoutMutation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ ok: true }>('/api/cora/session', { method: 'DELETE' }),
    onSuccess: () => {
      const textAi = qc.getQueryData<SessionData>(sessionKeys.all)?.textAi ?? null;
      qc.clear();
      qc.setQueryData<SessionData>(sessionKeys.all, { user: null, textAi });
    },
  });
}
