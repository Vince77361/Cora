import { store } from '@/lib/db/store';
import { ApiError, legacyErrors } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';
import { settingsInput, WorkspaceSettings } from '@/features/auth/server';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const ws = () => store().module('workspace-settings', db => new WorkspaceSettings(db));
const view = (id: string) => {
  const w = ws();
  return {
    language: w.language(id),
    prefs: w.prefs(id),
    notifications: w.notifications(id, 50),
    unread: w.unreadCount(id),
  };
};
export const GET = defineRoute({ auth: 'required', handler: async ({ user }) => view(user.id) });
export const POST = defineRoute({
  auth: 'required',
  input: settingsInput,
  mapError: legacyErrors(),
  handler: async ({ input: b, user }) => {
    const w = ws();
    if (b.action === 'set-language') w.setLanguage(user.id, b.language);
    else if (b.action === 'set-pref')
      w.setPref(user.id, b.kind, { inapp: b.inapp, email: b.email });
    else if (b.action === 'mark-read') {
      if (!w.markRead(user.id, b.id.slice(0, 80)))
        throw new ApiError('NOT_FOUND', '알림을 찾을 수 없습니다.', 404);
    } else w.markAllRead(user.id);
    return view(user.id);
  },
});
