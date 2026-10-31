'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { VideoSummary } from '../utils/library-items';

export const videoLibraryKeys = {
  all: (userId: string) => ['video-library', userId] as const,
};

/** 결과 한 목록에 같이 보여 줄 영상 요약. 읽지 못해도 카드 목록은 그대로 보여 주므로 오류는 삼킨다. */
export function useVideoLibrary(userId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: videoLibraryKeys.all(userId ?? ''),
    queryFn: () => apiFetch<{ videos?: VideoSummary[] }>('/api/cora/video-editor?library=1'),
    enabled: !!userId && enabled,
    select: d => d.videos ?? [],
    retry: false,
    staleTime: 0, // 결과 화면에 들어올 때마다 새로 읽는다(영상 렌더 직후에도 맞게)
  });
}
