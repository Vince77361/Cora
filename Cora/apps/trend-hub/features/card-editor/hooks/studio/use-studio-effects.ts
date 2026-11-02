import { studioDraft as draftOnly } from '@/features/card-editor/utils/studio-draft';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { useEffect } from 'react';
import { libraryKindFrom } from '@/features/card-editor/utils/library-items';
import { type Project } from '@/features/card-editor/utils/model';
import { useEditorStore } from '@/features/card-editor/store/editor-store';
import { CHAT_DRAFT_KEY, chatSentenceDraft } from '@/features/card-editor/utils/chat-drafts';
import { onLogout } from '@/lib/navigation/logout-event';
import { studioEntry } from '@/lib/navigation/workspace-links';
import { toErrorMessage } from '@/lib/http/errors';
import { api } from '@/features/card-editor/components/studio/shared';
import type { StudioState } from './use-studio-state';
import type { StudioEditActions } from './use-studio-edit-actions';
import type { StudioWorkActions } from './use-studio-work-actions';
import type { StudioLibraryActions } from './use-studio-library-actions';

export function useStudioEffects(
  c: StudioState & StudioEditActions & StudioWorkActions & StudioLibraryActions
) {
  const {
    initialView,
    templateAbort,
    templateApplying,
    shortsGuard,
    session,
    user,
    loaded,
    clientsQuery,
    projectsQuery,
    brandsQuery,
    clients,
    clientsLoaded,
    setClientId,
    setClientFilter,
    setLibraryKind,
    draft,
    dirty,
    setDraft,
    setSaved,
    setSelected,
    view,
    setView,
    setBrief,
    project,
    setProject,
    chatDraft,
    audioReading,
    workBusy,
    setBusy,
    busy,
    setError,
    setNotice,
    currentBriefBaseline,
    currentDraft,
    ratioCopyScope,
    studioLive,
    briefDirty,
    recovery,
    entryAttempt,
    entryActor,
    entryDirty,
    templateContext,
    templateCurrent,
    navigationClientId,
    navigationName,
    projectKey,
    logoutGuard,
    leaveTemplates,
    leaveShorts,
    clientBrief,
    undo,
    redo,
  } = c;

  useEffect(() => () => templateAbort.current?.abort(), []);
  // 이 화면에서 벗어나면 편집 상태를 비운다(다른 주소로 갔다 와도 지난 초안이 남지 않게).
  useEffect(() => {
    useEditorStore.getState().reset();
    return () => useEditorStore.getState().reset();
  }, []);
  // 결과 화면 처음 탭: 주소의 kind(영상 편집기 '‹ 내 영상'은 kind=video로 돌아온다).
  useEffect(() => {
    if (initialView === 'library') setLibraryKind(libraryKindFrom(window.location.search));
  }, [initialView, setLibraryKind]);
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(CHAT_DRAFT_KEY);
      if (!raw) return;
      sessionStorage.removeItem(CHAT_DRAFT_KEY);
      const v = JSON.parse(raw) as { text?: string; clientId?: string };
      if (typeof v.text === 'string' && v.text.trim())
        chatDraft.current = { text: v.text.trim().slice(0, 500), clientId: v.clientId };
    } catch {
      /* 저장소를 못 쓰면 무시 */
    }
  }, []);
  useEffect(() => {
    const c = chatDraft.current;
    if (!c || !user || !loaded) return;
    if (c.clientId && !clients.length) return; // 브랜드 목록을 기다린다
    chatDraft.current = null;
    const client = clients.find(x => x.id === c.clientId);
    const d = chatSentenceDraft(
      c.text,
      client ? { id: client.id, name: client.name, accent: client.accent } : null
    );
    if (client) setClientId(client.id);
    setDraft(d);
    setProject(null);
    setSaved('');
    setSelected(0);
    setView('edit');
    setNotice(
      '🔒 대화에서 고른 문장을 1번 카드 본문에 잠가 두었어요. AI로 다시 써도 이 문장은 바뀌지 않아요. 잠금은 본문 칸 옆에서 풀 수 있어요.'
    );
  }, [user, loaded, clients]);
  useEffect(() => {
    if (!shortsGuard)
      setError(old =>
        old === '숏츠 사람 평가를 먼저 저장하거나 입력 버리고 평가 닫기를 눌러 주세요.' ? '' : old
      );
  }, [shortsGuard]);
  useEffect(() => {
    if (!templateApplying)
      setError(old => (old === '템플릿 적용이 끝난 뒤 이동해 주세요.' ? '' : old));
  }, [templateApplying]);
  currentDraft.current = draft;
  ratioCopyScope.current = `${user?.id ?? ''}:${project?.id ?? ''}:${draft?.clientId ?? ''}`;
  useEffect(() => {
    studioLive.current = true;
    return () => {
      studioLive.current = false;
    };
  }, []);
  entryActor.current = user?.id;
  entryDirty.current = dirty || briefDirty || shortsGuard || templateApplying;
  useEffect(() => {
    if (!user || !clientsLoaded) return;
    let entry;
    try {
      entry = studioEntry(window.location.search, initialView);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    if (!entry.hasEntry) return;
    const key = user.id + ':' + window.location.search;
    if (entryAttempt.current === key) return;
    if (entry.clientId && !clients.some(c => c.id === entry.clientId)) {
      entryAttempt.current = key;
      setError('이 브랜드에 접근할 수 없습니다. 브랜드 목록에서 다시 선택해 주세요.');
      return;
    }
    entryAttempt.current = key;
    const expected = user.id;
    let live = true;
    if (entry.projectId) {
      setBusy(true);
      void api('/projects/' + entry.projectId)
        .then(r => {
          if (!live || entryActor.current !== expected) return;
          if (entryDirty.current)
            throw new Error('편집 중인 내용을 저장한 뒤 링크를 다시 열어 주세요.');
          const p = r.project as Project;
          if (entry.clientId && p.clientId !== entry.clientId)
            throw new Error('링크의 브랜드와 콘텐츠가 다릅니다.');
          const d = draftOnly(p);
          setProject(p);
          setDraft(d);
          setBrief(d.brief);
          setClientId(d.clientId ?? '');
          setSaved(JSON.stringify(d));
          setSelected(0);
          setView('edit');
          setNotice('자동 준비 결과를 같은 콘텐츠의 디자인·검토 작업으로 열었습니다.');
        })
        .catch(e => {
          if (live) setError(e.message);
        })
        .finally(() => {
          if (live) setBusy(false);
        });
    } else {
      const c = clients.find(c => c.id === entry.clientId);
      if (c) {
        setClientId(c.id);
        setClientFilter(c.id);
        currentBriefBaseline.current = clientBrief(c);
        setBrief(clientBrief(c));
      }
      setView(entry.view);
    }
    return () => {
      live = false;
    };
  }, [user?.id, clients, clientsLoaded]);
  templateCurrent.current = {
    key: templateContext,
    blocked: workBusy || audioReading || shortsGuard,
  };
  useEffect(() => {
    templateAbort.current?.abort();
  }, [templateContext]);
  useCoraNavigationScope({
    clientId: user ? navigationClientId : null,
    name: user ? navigationName : '',
    section: ['library', 'publications'].includes(view)
      ? 'results'
      : ['settings'].includes(view)
        ? 'settings'
        : ['clients', 'connections', 'assets'].includes(view)
          ? 'brand'
          : 'content',
    blocked: busy || shortsGuard,
    focus: view === 'edit',
  });
  useEffect(() => {
    useEditorStore.getState().setProjectKey(projectKey);
  }, [projectKey]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (view !== 'edit' || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT')) return;
      e.preventDefault();
      e.shiftKey ? redo() : undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // 로그아웃하면 고르던 브랜드를 비운다.
  useEffect(() => {
    if (!user) {
      setClientId('');
      setClientFilter('');
    }
  }, [user]);
  // 읽기 실패는 화면 위쪽 오류 줄로 보여 준다.
  useEffect(() => {
    const failure =
      session.error ?? clientsQuery.error ?? projectsQuery.error ?? brandsQuery.error ?? null;
    if (failure) setError(toErrorMessage(failure));
  }, [session.error, clientsQuery.error, projectsQuery.error, brandsQuery.error]);
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (dirty || briefDirty || shortsGuard || templateApplying) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [dirty, briefDirty, shortsGuard, templateApplying]);
  logoutGuard.current = r => {
    if (!leaveTemplates() || !leaveShorts()) {
      r.cancel();
      return;
    }
    if (
      (dirty || briefDirty) &&
      !window.confirm('미저장 변경을 복구함에 보관하고 로그아웃할까요?')
    ) {
      r.cancel();
      return;
    }
    r.waitFor(recovery.checkpoint());
  };
  useEffect(() => onLogout(r => logoutGuard.current(r)), []);
  return {};
}
export type StudioEffects = ReturnType<typeof useStudioEffects>;
