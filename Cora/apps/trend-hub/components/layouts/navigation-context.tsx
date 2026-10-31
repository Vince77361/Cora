'use client';
import { createContext, useContext, useEffect, type Dispatch, type SetStateAction } from 'react';
import type { CoraSection } from '@/lib/navigation/navigation-model';
export type NavigationScope = {
  clientId: string | null;
  name: string;
  section: CoraSection;
  blocked: boolean;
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
  }, [publish, scope.clientId, scope.name, scope.section, scope.blocked]);
}
