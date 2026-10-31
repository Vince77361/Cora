import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { useState, useMemo, useRef } from 'react';
import {
  blankBrief,
  sampleBrief,
  ideasFor,
  outline,
  type Brief,
  type Draft,
  type Project,
  type BrandProfile,
  type Design,
} from '@/features/card-editor/utils/model';
import { artwork } from '@/features/card-editor/services/artwork';
import type { AccessibleClient } from '@/features/brands/server';
import { useQueryClient } from '@tanstack/react-query';
import { useClients } from '@/features/brands';
import { useLoginMutation, useLogoutMutation, useSession } from '@/hooks/use-session';
import { useBrandProfiles } from '@/features/card-editor/hooks/use-brand-profiles';
import { useProjects } from '@/features/card-editor/hooks/use-projects';
import { useVideoLibrary } from '@/features/card-editor/hooks/use-video-library';
import { useEditorStore } from '@/features/card-editor/store/editor-store';
import { type LibraryKind, type VideoSummary } from '@/features/card-editor/utils/library-items';
import { defaultVideoOptions, type VideoOptionsValue } from '@/features/video';
import { useDraftRecovery } from '@/features/card-editor/components/draft-recovery';
import { type EditorSideTab } from '@/features/card-editor/utils/editor-sidebar';
import { type LogoutRequest } from '@/lib/navigation/logout-event';
import type { RecoveryPayload } from '@/features/card-editor/utils/recovery-model';
import { type Summary, type View } from '@/features/card-editor/components/studio/shared';

export function useStudioState({ initialView }: { initialView?: 'library' | 'settings' } = {}) {
  const aiOff = textAiOff(useTextAi());
  const templatePending = useRef(false),
    templateAbort = useRef<AbortController | null>(null);
  const [templateApplying, setTemplateApplying] = useState(false);
  const [outlineCards, setOutlineCards] = useState<'auto' | number>('auto');

  const [shortsGuard, setShortsGuard] = useState(false);
  const qc = useQueryClient();
  // 서버에서 읽는 목록은 사용자 ID를 키에 담은 TanStack Query로 받는다(계정이 바뀌면 이전 계정 자료가 보이지 않는다).
  const session = useSession(),
    user = session.data?.user ?? null,
    loaded = !session.isPending;
  const clientsQuery = useClients(user?.id),
    projectsQuery = useProjects(user?.id),
    brandsQuery = useBrandProfiles(user?.id);
  const clients = useMemo<AccessibleClient[]>(() => clientsQuery.data ?? [], [clientsQuery.data]),
    clientsLoaded = !!user && !clientsQuery.isPending;
  const projects = useMemo<Summary[]>(() => projectsQuery.data ?? [], [projectsQuery.data]),
    brands = useMemo<BrandProfile[]>(() => brandsQuery.data ?? [], [brandsQuery.data]);
  const loginMutation = useLoginMutation(),
    logoutMutation = useLogoutMutation();
  const [clientId, setClientId] = useState(''),
    [clientFilter, setClientFilter] = useState('');
  // 편집 중인 카드 초안·선택·저장 기준·실행 취소 기록은 zustand 스토어가 가진다.
  const draft = useEditorStore(s => s.draft),
    selected = useEditorStore(s => s.selected),
    saved = useEditorStore(s => s.saved),
    dirty = useEditorStore(s => s.dirty),
    editorHistory = useEditorStore(s => s.history),
    setDraft = useEditorStore(s => s.setDraft),
    select = useEditorStore(s => s.select),
    setSaved = useEditorStore(s => s.markSaved);
  const setSelected = (v: number | ((i: number) => number)) =>
    select(typeof v === 'function' ? v(useEditorStore.getState().selected) : v);
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [view, setView] = useState<View>(initialView ?? 'clients'),
    [brief, setBrief] = useState<Brief>({ ...blankBrief }),
    [project, setProject] = useState<
      (Project & { access?: 'owner' | 'editor'; ownerEmail?: string }) | null
    >(null);
  const sharedFrom = project?.access === 'editor' ? project.ownerEmail || '다른 소유자' : '';
  const [videoOptions, setVideoOptions] = useState<VideoOptionsValue>(defaultVideoOptions);
  // 결과 한 목록: 영상 요약을 같이 읽는다.
  const libraryVideosQuery = useVideoLibrary(user?.id, view === 'library');
  const libraryVideos = useMemo<VideoSummary[]>(
    () => libraryVideosQuery.data ?? [],
    [libraryVideosQuery.data]
  );
  // D114: 대화에서 고른 초안 문장을 1번 카드 본문에 잠가 둔 새 초안으로 연다(한 번만). 브랜드 목록을 읽은 뒤 만든다.
  const chatDraft = useRef<{ text: string; clientId?: string } | null>(null);
  const [audioReading, setAudioReading] = useState(false);
  const [viewingVersion, setViewingVersion] = useState<number | null>(null),
    [showMockup, setShowMockup] = useState(false),
    [sideTab, setSideTab] = useState<EditorSideTab>('text'),
    [restoredFrom, setRestoredFrom] = useState<Draft | null>(null),
    [rewriteSince, setRewriteSince] = useState<number | null>(null),
    [aiRequest, setAiRequest] = useState(''),
    [libraryKind, setLibraryKind] = useState<LibraryKind>('all'),
    [seedDesign, setSeedDesign] = useState<Partial<Pick<Design, 'ratio' | 'font'>>>({}),
    [seedCta, setSeedCta] = useState(''),
    [checkOpen, setCheckOpen] = useState<{ id: string; project: Project } | null>(null),
    [sentenceSel, setSentenceSel] = useState<{
      field: 'headline' | 'body';
      start: number;
      end: number;
    } | null>(null),
    [workBusy, setBusy] = useState(false);
  const busy = workBusy || templateApplying;
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [brandNotes, setBrandNotes] = useState(''),
    [brandFilter, setBrandFilter] = useState(''),
    [statusFilter, setStatusFilter] = useState('');
  const [reviewEmail, setReviewEmail] = useState('');
  const [cardCount, setCardCount] = useState(6);
  const currentBriefBaseline = useRef<Brief>({ ...blankBrief });
  const currentDraft = useRef(draft);
  const ratioCopyPending = useRef(false),
    ratioCopyScope = useRef(''),
    studioLive = useRef(true);
  const briefDirty =
    !draft && JSON.stringify(brief) !== JSON.stringify(currentBriefBaseline.current);
  const recoveryPayload: RecoveryPayload | null = draft
    ? {
        kind: 'cards',
        draft,
        source: project ? { projectId: project.id, version: project.version } : null,
      }
    : briefDirty
      ? { kind: 'brief', brief, ...(clientId ? { clientId } : {}) }
      : null;
  const recovery = useDraftRecovery(
    user?.id ?? null,
    recoveryPayload,
    project?.id ?? draft?.slides[0]?.id ?? 'brief:' + clientId,
    dirty || briefDirty
  );
  const entryAttempt = useRef(''),
    entryActor = useRef(user?.id),
    entryDirty = useRef(dirty || briefDirty || shortsGuard || templateApplying);
  const activeClientId = draft ? (draft.clientId ?? '') : clientId;
  const currentClient = clients.find(c => c.id === activeClientId);
  const templateStrict = draft?.templateLayout?.mode === 'strict';
  const templateContext = JSON.stringify([
    user?.id,
    view,
    activeClientId,
    project?.id,
    project?.version,
    draft,
  ]);
  const templateCurrent = useRef({ key: templateContext, blocked: false });

  const navigationClientId =
    view === 'library' && clientFilter
      ? clientFilter === 'unassigned'
        ? ''
        : clientFilter
      : activeClientId;
  const navigationName =
    view === 'library'
      ? clientFilter === 'unassigned'
        ? '브랜드 미지정 결과'
        : clientFilter
          ? (clients.find(c => c.id === clientFilter)?.name ?? '')
          : `전체 브랜드 결과 · 작업 브랜드: ${currentClient?.name ?? '미지정'}`
      : (currentClient?.name ?? '');
  // 다른 사용자·작업을 열면 실행 취소 기록을 비운다(연속 입력 묶기 규칙은 스토어에 있다).
  const projectKey = (user?.id ?? 'signed-out') + ':' + (project?.id ?? 'new');
  const ideas = useMemo(() => ideasFor(brief), [brief]);
  const preview =
    draft && draft.slides[selected] ? artwork(draft.slides[selected], draft, selected) : null;
  // 위 메뉴의 로그아웃(10/31): 미저장 변경을 확인하고 복구함에 보관한 뒤에만 나간다.
  const logoutGuard = useRef<(r: LogoutRequest) => void>(() => {});
  const sample = useMemo(() => outline(sampleBrief, ideasFor(sampleBrief)[0]), []);
  return {
    initialView,
    aiOff,
    templatePending,
    templateAbort,
    templateApplying,
    setTemplateApplying,
    outlineCards,
    setOutlineCards,
    shortsGuard,
    setShortsGuard,
    qc,
    session,
    user,
    loaded,
    clientsQuery,
    projectsQuery,
    brandsQuery,
    clients,
    clientsLoaded,
    projects,
    brands,
    loginMutation,
    logoutMutation,
    clientId,
    setClientId,
    clientFilter,
    setClientFilter,
    draft,
    selected,
    saved,
    dirty,
    editorHistory,
    setDraft,
    select,
    setSaved,
    setSelected,
    mode,
    setMode,
    view,
    setView,
    brief,
    setBrief,
    project,
    setProject,
    sharedFrom,
    videoOptions,
    setVideoOptions,
    libraryVideosQuery,
    libraryVideos,
    chatDraft,
    audioReading,
    setAudioReading,
    viewingVersion,
    setViewingVersion,
    showMockup,
    setShowMockup,
    sideTab,
    setSideTab,
    restoredFrom,
    setRestoredFrom,
    rewriteSince,
    setRewriteSince,
    aiRequest,
    setAiRequest,
    libraryKind,
    setLibraryKind,
    seedDesign,
    setSeedDesign,
    seedCta,
    setSeedCta,
    checkOpen,
    setCheckOpen,
    sentenceSel,
    setSentenceSel,
    workBusy,
    setBusy,
    busy,
    error,
    setError,
    notice,
    setNotice,
    brandNotes,
    setBrandNotes,
    brandFilter,
    setBrandFilter,
    statusFilter,
    setStatusFilter,
    reviewEmail,
    setReviewEmail,
    cardCount,
    setCardCount,
    currentBriefBaseline,
    currentDraft,
    ratioCopyPending,
    ratioCopyScope,
    studioLive,
    briefDirty,
    recoveryPayload,
    recovery,
    entryAttempt,
    entryActor,
    entryDirty,
    activeClientId,
    currentClient,
    templateStrict,
    templateContext,
    templateCurrent,
    navigationClientId,
    navigationName,
    projectKey,
    ideas,
    preview,
    logoutGuard,
    sample,
  };
}
export type StudioState = ReturnType<typeof useStudioState>;
