'use client';
import { useState, useEffect, type ReactNode } from 'react';
import s from '@/components/ui/workbench.module.css';
import { t, LANGS } from '@/features/auth/utils/i18n';
import { toErrorMessage } from '@/lib/http/errors';
import { useSession } from '@/hooks/use-session';
import { useSettings, useSettingsMutation } from '../hooks/use-settings';
/** Language, per-event notification channels, and the in-app notification center. */
export function SettingsDesk({
  onLanguage,
  account,
}: { onLanguage?: (lang: string) => void; account?: ReactNode } = {}) {
  const userId = useSession().data?.user?.id,
    settings = useSettings(userId),
    mutation = useSettingsMutation(userId),
    data = settings.data ?? null;
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const lang = data?.language ?? 'ko';
  // 서버 설정을 읽거나 저장하면 화면 언어도 같이 맞춘다.
  useEffect(() => {
    if (data) onLanguage?.(data.language);
  }, [data, onLanguage]);
  useEffect(() => {
    if (settings.error) setError(toErrorMessage(settings.error));
  }, [settings.error]);
  async function run(d: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const v = await mutation.mutateAsync(d);
      setNotice(t(v.language, 'settings.saved'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={s.root}>
      <h1>{t(lang, 'settings.title')}</h1>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {/* 레이아웃 리뉴얼(10/31): 왼쪽은 알림(설정 표·알림 센터), 오른쪽은 계정(언어·자료·탈퇴) */}
      <div className={s.grid}>
        <div>
          <section className={s.panel}>
            <h2>{t(lang, 'settings.prefs')}</h2>
            <p>{t(lang, 'settings.email.unconfigured')}</p>
            {data && (
              <table className={s.prefTable}>
                <thead>
                  <tr>
                    <th scope="col">{t(lang, 'settings.event')}</th>
                    {(['inapp', 'email'] as const).map(ch => (
                      <th scope="col" key={ch}>
                        {t(lang, `settings.channel.${ch}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.prefs.map(p => (
                    <tr key={p.kind}>
                      <th scope="row">{t(lang, `event.${p.kind}`)}</th>
                      {(['inapp', 'email'] as const).map(ch => (
                        <td key={ch}>
                          <input
                            type="checkbox"
                            aria-label={`${t(lang, `event.${p.kind}`)} ${t(lang, `settings.channel.${ch}`)}`}
                            checked={p[ch]}
                            disabled={busy}
                            onChange={e =>
                              void run({ action: 'set-pref', kind: p.kind, [ch]: e.target.checked })
                            }
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <section className={s.panel}>
            <h2>
              {t(lang, 'settings.center')}
              {data && data.unread > 0 ? ` (${data.unread})` : ''}
            </h2>
            <button
              disabled={busy || !data?.unread}
              onClick={() => void run({ action: 'mark-all-read' })}
            >
              {t(lang, 'settings.markAll')}
            </button>
            {data?.notifications.map(n => (
              <article className={s.row} key={n.id} style={{ opacity: n.read ? 0.6 : 1 }}>
                <small>
                  {t(lang, `event.${n.kind}`)} ·{' '}
                  {new Date(n.created).toLocaleString(lang === 'en' ? 'en-US' : 'ko-KR')}
                  {n.read ? '' : ` · ${t(lang, 'settings.unread')}`}
                </small>
                <h3>{n.title}</h3>
                {n.body && <p>{n.body}</p>}
                <div className={s.actions}>
                  {n.link && <a href={n.link}>{n.title}</a>}
                  {!n.read && (
                    <button
                      disabled={busy}
                      onClick={() => void run({ action: 'mark-read', id: n.id })}
                    >
                      {t(lang, 'settings.markRead')}
                    </button>
                  )}
                </div>
              </article>
            ))}
            {data && !data.notifications.length && <p>{t(lang, 'settings.empty')}</p>}
          </section>
        </div>
        <div>
          <section className={s.panel}>
            <h2>{t(lang, 'settings.language')}</h2>
            <p>{t(lang, 'settings.language.hint')}</p>
            <label>
              {t(lang, 'settings.language')}
              <select
                aria-label={t(lang, 'settings.language')}
                value={lang}
                disabled={busy || !data}
                onChange={e => void run({ action: 'set-language', language: e.target.value })}
              >
                {LANGS.map(l => (
                  <option key={l} value={l}>
                    {l === 'ko' ? '한국어' : 'English'}
                  </option>
                ))}
              </select>
            </label>
          </section>
          {account}
        </div>
      </div>
    </div>
  );
}
