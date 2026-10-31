'use client';
// AI 글쓰기 켜짐 여부(서버 설정). 꺼진 서버면 AI 버튼을 누르기 전에 이유를 보여 준다.
import { useSession, type TextAi } from '@/hooks/use-session';

export type { TextAi };

/** 모르는 동안은 null(켜진 것으로 다룬다). */
export function useTextAi() {
  return useSession().data?.textAi ?? null;
}
/** 꺼져 있으면 그 이유, 아니면 null. */
export const textAiOff = (v: TextAi | null) => (v && !v.enabled ? v.reason : null);
