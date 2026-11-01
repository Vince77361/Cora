'use client';
import { createContext, useContext, useEffect, type Dispatch, type SetStateAction } from 'react';
import type { CoraSection } from '@/lib/navigation/navigation-model';
export type NavigationScope = {
  clientId: string | null;
  name: string;
  section: CoraSection;
  blocked: boolean;
  /** 화면이 편집 중임을 알린다(왼쪽 메뉴를 아이콘 폭으로). 알리지 않으면 주소로 정한다. */
  focus?: boolean;
};
export const CoraNavigationContext = createContext<Dispatch<
  SetStateAction<NavigationScope | null>
> | null>(null);
/** Publishes only the current visible scope, never browser storage or a remembered actor.
 * Existing unload/recovery protections still own unsaved navigation. */
export function useCoraNavigationScope(scope: NavigationScope) {
  const publish = useContext(CoraNavigationContext);
  useEffect(() => {
    publish?.(scope);
    return () => publish?.(null);
  }, [publish, scope.clientId, scope.name, scope.section, scope.blocked, scope.focus]);
}
