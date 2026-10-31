'use client';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import type { BrandProfile } from '../utils/model';

export const brandProfileKeys = {
  all: (userId: string) => ['brand-profiles', userId] as const,
};

export function useBrandProfiles(userId?: string) {
  return useQuery({
    queryKey: brandProfileKeys.all(userId ?? ''),
    queryFn: () => apiFetch<{ brands: BrandProfile[] }>('/api/cora/brands'),
    enabled: !!userId,
    select: d => d.brands,
  });
}
