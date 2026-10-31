'use client';
import { validateDraft } from '@/features/card-editor/utils/model';
import { CardFontFaces } from '@/features/card-editor/components/card-editor-a';
import styles from '@/features/card-editor/components/studio.module.css';
import { InstagramConnection } from '@/features/publishing';
import { PublicationDesk } from '@/features/publishing';
import { ReviewInbox } from '@/features/library';
import { LibraryDesk } from '@/features/card-editor/components/library';
import { SettingsDesk } from '@/features/auth';
import { AccountPanel } from '@/features/auth';
import { ReferenceIdeas, ScriptImport } from '@/features/card-editor/components/platform-assist';
import { ClipEditor } from '@/features/video';
import { ShortsStudio } from '@/features/video';
import { ImportDesk } from '@/features/brands';
import { useStudioController } from '@/features/card-editor/hooks/studio/use-studio';
import { StudioProvider, useStudio } from '@/features/card-editor/components/studio/studio-context';
import { Mark } from '@/features/card-editor/components/studio/shared';
import { AuthScreen } from '@/features/card-editor/components/studio/auth-screen';
import { StudioTopBar } from '@/features/card-editor/components/studio/studio-top-bar';
import { ClientBar } from '@/features/card-editor/components/studio/client-bar';
import { SubNav } from '@/features/card-editor/components/studio/sub-nav';
import { ClientsView } from '@/features/card-editor/components/studio/clients-view';
import { BriefStep } from '@/features/card-editor/components/studio/brief-step';
import { IdeasStep } from '@/features/card-editor/components/studio/ideas-step';
import { EditStep } from '@/features/card-editor/components/studio/edit-step';
import { LibraryView } from '@/features/card-editor/components/studio/library-view';

/** 카드 스튜디오: 상태와 동작은 useStudioController가 갖고, 화면 조각은 StudioProvider로 받아 쓴다. */
export function Studio({ initialView }: { initialView?: 'library' | 'settings' } = {}) {
  const controller = useStudioController({ initialView });
  return (
    <StudioProvider value={controller}>
      <StudioScreen />
    </StudioProvider>
  );
}

function StudioScreen() {
  const {
    shortsGuard,
    setShortsGuard,
    user,
    loaded,
    draft,
    dirty,
    setDraft,
    setSaved,
    setSelected,
    view,
    setView,
    brief,
    setBrief,
    setProject,
    audioReading,
    busy,
    error,
    setError,
    notice,
    setNotice,
    briefDirty,
    activeClientId,
    navigate,
    applySavedTemplate,
  } = useStudio();

  if (!loaded)
    return (
      <div className={styles.loading}>
        <Mark />
        <p>Cora를 준비하고 있어요.</p>
      </div>
    );
  if (!user) return <AuthScreen />;
  return (
    <div className={[styles.app, styles.focused].join(' ')}>
      <CardFontFaces />

      <main className={styles.main}>
        <div className={styles.content} data-view={view}>
          <StudioTopBar />

          <>
            {!['library', 'clients', 'settings'].includes(view) && <ClientBar />}
            {['brief', 'edit', 'ideas', 'assets'].includes(view) && <SubNav />}
            {['publications', 'connections'].includes(view) && (
              <div className={styles.actions}>
                <button onClick={() => navigate('publications')}>승인본 게시 준비</button>
                <button onClick={() => navigate('connections')}>Instagram 연결</button>
              </div>
            )}
            {view === 'clients' && <ClientsView />}
            {view === 'connections' && <InstagramConnection clientId={activeClientId} focused />}
          </>

          {error && (
            <div role="alert" className={styles.error}>
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className={styles.success}>
              {notice}
            </div>
          )}

          {view === 'brief' && <BriefStep />}
          {view === 'ideas' && <IdeasStep />}
          {view === 'edit' && draft && <EditStep />}
          {view === 'publications' && (
            <PublicationDesk
              key={'publications:' + user.id + ':' + activeClientId}
              focused
              userId={user.id}
              clientId={activeClientId}
            />
          )}
          {view === 'reviews' && (
            <ReviewInbox
              key={'reviews:' + user.id + ':' + activeClientId}
              userId={user.id}
              clientId={activeClientId}
            />
          )}

          {view === 'assets' && (
            <>
              <LibraryDesk
                key={`assets:${user?.id}:${activeClientId}`}
                clientId={activeClientId}
                blocked={busy || audioReading}
                onApply={draft ? choice => void applySavedTemplate(choice) : undefined}
              />
            </>
          )}

          {view === 'settings' && (
            <>
              <SettingsDesk account={<AccountPanel />} />
            </>
          )}
          {view === 'import' && (
            <>
              <ScriptImport
                brand={brief.brand}
                onDraft={d => {
                  setProject(null);
                  setDraft(d);
                  setBrief(d.brief);
                  setSaved('');
                  setSelected(0);
                  setView('edit');
                  setNotice('완성 대본을 그대로 카드로 옮겼습니다. 저장해야 보관함에 남습니다.');
                }}
              />
              <ReferenceIdeas brand={brief.brand} />
            </>
          )}
          {view === 'import' && (
            <ImportDesk
              onDraft={d => {
                try {
                  const next = validateDraft(d);
                  setProject(null);
                  setDraft(next);
                  setBrief(next.brief);
                  setSaved('');
                  setSelected(0);
                  setView('edit');
                  setNotice('가져온 자료로 카드 초안을 만들었습니다. 저장해야 보관함에 남습니다.');
                } catch (e) {
                  setError(e instanceof Error ? e.message : '가져온 초안 형식을 확인해 주세요.');
                }
              }}
            />
          )}

          {view === 'shorts' && (
            <>
              <ShortsStudio
                key={user.id}
                actorId={user.id}
                blocked={busy || dirty || briefDirty}
                onGuardChange={setShortsGuard}
              />
              <fieldset
                disabled={shortsGuard}
                style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
              >
                <ClipEditor
                  onClip={url => {
                    const l = document.createElement('a');
                    l.href = url;
                    l.download = 'cora-clip.mp4';
                    l.click();
                  }}
                />
              </fieldset>
            </>
          )}
          {view === 'library' && <LibraryView />}
        </div>
      </main>
    </div>
  );
}
