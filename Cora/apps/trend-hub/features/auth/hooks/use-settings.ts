'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type NotificationPref = { kind: string; inapp: boolean; email: boolean };
export type AppNotification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  link: string;
  read: boolean;
  created: string;
};
export type SettingsView = {
  language: string;
  prefs: NotificationPref[];
  notifications: AppNotification[];
  unread: number;
};

export const settingsKeys = {
  view: (userId: string) => ['settings', userId] as const,
};

export function useSettings(userId: string | undefined) {
  return useQuery({
    queryKey: settingsKeys.view(userId ?? ''),
    queryFn: () => apiFetch<SettingsView>('/api/cora/settings'),
    enabled: !!userId,
  });
}

/** 언어·알림 채널·읽음 표시 저장. 서버가 돌려준 새 설정을 캐시에 넣는다. */
export function useSettingsMutation(userId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) =>
      apiFetch<SettingsView>('/api/cora/settings', { json: data }),
    onSuccess: v => qc.setQueryData(settingsKeys.view(userId ?? ''), v),
  });
}
