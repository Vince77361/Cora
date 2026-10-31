'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type AiImageState = {
  enabled: boolean;
  simulation: boolean;
  model: string;
  unitCapKRW: number | null;
  reason: string;
  used: number;
  limit: number;
};
export type AiImageResult = {
  image: string;
  provider: string;
  model: string;
  simulation: boolean;
  textCheck: { status: string };
  used: number;
  limit: number;
};
export type AiImageRequest = {
  target: 'card' | 'video';
  clientId: string | null;
  description: string;
  headline?: string;
  body?: string;
  ratio?: string;
  style?: string;
  confirm: boolean;
};

export const aiImageKeys = {
  state: (userId: string) => ['ai-image', userId, 'state'] as const,
};

/** AI 사진 기능이 켜져 있는지와 오늘 남은 장수. */
export function useAiImageState(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: aiImageKeys.state(userId ?? ''),
    queryFn: () => apiFetch<AiImageState>('/api/cora/ai-image'),
    enabled: !!userId && enabled,
  });
}

/** 사진 1장 만들기. 비용·하루 한도가 걸려 있어 자동으로 다시 시도하지 않고, 쓴 장수를 상태에 반영한다. */
export function useAiImageMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AiImageRequest) =>
      apiFetch<AiImageResult>('/api/cora/ai-image', { json: input }),
    onSuccess: r =>
      qc.setQueryData<AiImageState>(
        aiImageKeys.state(userId ?? ''),
        old => old && { ...old, used: r.used }
      ),
  });
}
