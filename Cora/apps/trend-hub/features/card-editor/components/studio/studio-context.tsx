'use client';
import { createContext, useContext } from 'react';
import type { StudioController } from '@/features/card-editor/hooks/studio/use-studio';

const StudioContext = createContext<StudioController | null>(null);
export const StudioProvider = StudioContext.Provider;

/** 카드 스튜디오 화면 조각이 상태와 동작을 꺼내 쓴다. Studio 안에서만 부를 수 있다. */
export function useStudio(): StudioController {
  const c = useContext(StudioContext);
  if (!c) throw new Error('StudioProvider 안에서만 쓸 수 있어요.');
  return c;
}

/** 열린 초안. 편집 화면 조각에서만 부른다(초안이 없으면 화면이 그려지지 않는다). */
export function useStudioDraft() {
  const { draft } = useStudio();
  if (!draft) throw new Error('열린 초안이 있을 때만 쓸 수 있어요.');
  return draft;
}

/** 로그인한 사용자. 로그인 화면이 아닌 조각에서만 부른다. */
export function useStudioUser() {
  const { user } = useStudio();
  if (!user) throw new Error('로그인한 뒤에만 쓸 수 있어요.');
  return user;
}
