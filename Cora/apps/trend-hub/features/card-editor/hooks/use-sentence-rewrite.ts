'use client';
import { useMutation } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { Draft } from '../utils/model';

/** 문장 하나를 AI로 다시 쓴다. 호출 한도가 걸려 있어 자동으로 다시 시도하지 않는다. */
export function useSentenceRewriteMutation() {
  return useMutation({
    mutationFn: (input: {
      draft: Draft;
      slide: number;
      field: 'headline' | 'body';
      sentence: string;
      instructions: string;
    }) =>
      apiFetch<{ suggestion: string }>('/api/cora/generate', {
        json: { scope: 'sentence', ...input },
      }),
  });
}
