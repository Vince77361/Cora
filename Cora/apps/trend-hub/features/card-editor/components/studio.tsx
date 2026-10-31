'use client';
import { CoraIcon } from '@/components/ui/cora-icon';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';

import { Menu, MenuItem } from '@/components/ui/menu';
import { TemplateLayoutPanel } from './template-layout';
import {
  requestTemplateLayout,
  changeTemplateMode,
  releaseTemplateLayout,
  type TemplateChoice,
} from '@/features/card-editor/utils/template-layout-request';
import { RatioCopy } from './ratio-copy';
import { copyDraftForRatio, type CardRatio } from '@/features/card-editor/utils/ratio-copy';
import { SavedAudioEditor } from '@/features/video';
import { studioDraft as draftOnly } from '@/features/card-editor/utils/studio-draft';
import { SavedSceneTiming } from '@/features/video';
import { SavedContentExport } from '@/features/library';
import { BrandFileLibrary } from '@/features/brands';
import { BrandSavedImages } from '@/features/brands';
import { BrandSavedMaterials } from '@/features/brands';
import { useCoraNavigationScope } from '@/components/layouts/navigation-context';
import { useEffect, useState, useMemo, useRef, type FormEvent } from 'react';
import {
  defaultDesign,
  CARD_TEMPLATES,
  type CardTemplate,
  blankBrief,
  sampleBrief,
  ideasFor,
  outline,
  validateDraft,
  type Brief,
  type Draft,
  type Project,
  type BrandProfile,
  type WorkStatus,
  importDraft,
  LINE_HEIGHTS,
  type SlideStyle,
  cardHeight,
  CARD_TEXT_LIMITS,
  brandDesign,
  brandColors,
  seedInstructions,
  type Design,
} from '@/features/card-editor/utils/model';
import {
  CardCanvas,
  CardFontFaces,
  CardFontPicker,
  CardCountPicker,
  CharCount,
} from './card-editor-a';
import { artwork, png } from '@/features/card-editor/services/artwork';
import { exportPack, exportJson, exportSubtitles } from '@/features/card-editor/services/export';
import styles from './studio.module.css';
import type { Client, AccessibleClient } from '@/features/brands/server';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { clientKeys, useClients } from '@/features/brands';
import { useLoginMutation, useLogoutMutation, useSession } from '@/hooks/use-session';
import { brandProfileKeys, useBrandProfiles } from '../hooks/use-brand-profiles';
import { projectKeys, useProjects, type ProjectSummary } from '../hooks/use-projects';
import { useVideoLibrary } from '../hooks/use-video-library';
import { BrandReference } from '@/features/brands';
import { ClientDesk } from '@/features/brands';
import { InstagramConnection } from '@/features/publishing';
import { PublicationDesk } from '@/features/publishing';
import { ReviewInbox } from '@/features/library';
import { LibraryDesk } from './library';
import { SettingsDesk } from '@/features/auth';
import { AccountPanel } from '@/features/auth';
import { canvasColor } from '@/features/card-editor/utils/layer-text-color';
import { LogoLayoutInspection } from './logo-layout-inspection';
import { DraftTextInspection } from './draft-text-inspection';
import { LayerPanel } from './editor-layers';
import { HistoryPanel } from './editor-history';
import { VersionNav, compareDrafts } from './version-nav';
import { CopyButton, outlineText } from '@/components/ui/copy-button';
import { PostMockup, captionCount, CAPTION_FOLD } from './post-mockup';
import { SentenceRewrite } from './sentence-rewrite';
import { saveStatus } from '@/features/card-editor/utils/save-status';
import { CHAT_DRAFT_KEY, chatSentenceDraft } from '@/features/card-editor/utils/chat-drafts';
import { LEGAL_VERSION } from '@/features/auth';
import { GenerationProgress } from '@/components/ui/generation-progress';
import { ChecklistView } from './checklist-view';
import { BrandPhotoPicker } from '@/features/brands';
import { AiImageMaker } from './ai-image-maker';
import { VideoLibraryRow } from '@/features/video';
import {
  libraryItems,
  LIBRARY_KINDS,
  type LibraryKind,
  type VideoSummary,
} from '@/features/card-editor/utils/library-items';
import { contentChoices } from '@/lib/navigation/navigation-model';
import { GatedButton, firstGate } from '@/components/ui/gated-button';
import { DesignAssist, ReferenceIdeas, ScriptImport } from './platform-assist';
import {
  VideoOptions,
  VideoTemplates,
  MotionMaker,
  ClipEditor,
  defaultVideoOptions,
  renderFields,
  type VideoOptionsValue,
} from '@/features/video';
import { ShortsStudio } from '@/features/video';
import { ImportDesk } from '@/features/brands';
import { useDraftRecovery, RecoveryPanel } from './draft-recovery';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import {
  EDITOR_SIDE_TABS,
  editorSideTab,
  type EditorSideTab,
} from '@/features/card-editor/utils/editor-sidebar';
import { clientLink } from '@/lib/navigation/client-choice';
import { onLogout, type LogoutRequest } from '@/lib/navigation/logout-event';
import type { RecoveryPayload } from '@/features/card-editor/utils/recovery-model';
import { studioEntry, studioLink } from '@/lib/navigation/workspace-links';
import { toErrorMessage } from '@/lib/http/errors';

type Summary = ProjectSummary;
type View =
  | 'clients'
  | 'brief'
  | 'ideas'
  | 'edit'
  | 'library'
  | 'connections'
  | 'reviews'
  | 'publications'
  | 'assets'
  | 'settings'
  | 'import'
  | 'shorts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const api = (url: string, method = 'GET', data?: unknown): Promise<any> =>
  apiFetch(`/api/cora${url}`, { method, ...(data ? { json: data } : {}) });
const statusLabel = { draft: '작성 중', review: '검토 필요', ready: '내 검토 완료' };
function Mark() {
  return (
    <span className={styles.mark} aria-hidden="true">
      <CoraIcon size={30} />
    </span>
  );
}
function Arrow() {
  return <span aria-hidden="true">↗</span>;
}

export function Studio({ initialView }: { initialView?: 'library' | 'settings' } = {}) {
  const aiOff = textAiOff(useTextAi());
  const templatePending = useRef(false),
    templateAbort = useRef<AbortController | null>(null);
  const [templateApplying, setTemplateApplying] = useState(false);
  const [outlineCards, setOutlineCards] = useState<'auto' | number>('auto');
  function leaveTemplates() {
    if (!templatePending.current) return true;
    setError('템플릿 적용이 끝난 뒤 이동해 주세요.');
    return false;
  }
  useEffect(() => () => templateAbort.current?.abort(), []);

  const [shortsGuard, setShortsGuard] = useState(false);
  function leaveShorts() {
    if (!shortsGuard) return true;
    setError('숏츠 사람 평가를 먼저 저장하거나 입력 버리고 평가 닫기를 눌러 주세요.');
    return false;
  }
  function navigate(v: View) {
    if (!leaveTemplates() || !leaveShorts()) return;
    setView(v);
  }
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
  function clientBrief(c: Client): Brief {
    return { ...blankBrief, brand: c.name, audience: c.audience, goal: c.goal, accent: c.accent };
  }
  async function startClient(c: Client) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 브랜드 새 작업을 시작할까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      setClientId(c.id);
      currentBriefBaseline.current = clientBrief(c);
      setBrief(clientBrief(c));
      setDraft(null);
      setProject(null);
      setSaved('');
      setView('brief');
      setNotice('브랜드 맥락을 불러왔습니다. 이번 콘텐츠 자료를 넣어 주세요.');
    });
  }
  function assignClient(id: string) {
    if (!leaveTemplates() || !leaveShorts()) return;
    setClientId(id);
    if (view === 'library') setClientFilter(id || 'unassigned');
    if (draft)
      setDraft({
        ...draft,
        clientId: id || undefined,
        brandRules: id === draft.clientId ? draft.brandRules : undefined,
        adBriefReference: id === draft.clientId ? draft.adBriefReference : undefined,
        templateLayout: id === draft.clientId ? draft.templateLayout : undefined,
      });
    else {
      const c = clients.find(x => x.id === id);
      if (c)
        setBrief({
          ...brief,
          ...clientBrief(c),
          material: brief.material,
          sourceUrl: brief.sourceUrl,
        });
    }
  }
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [view, setView] = useState<View>(initialView ?? 'clients'),
    [brief, setBrief] = useState<Brief>({ ...blankBrief }),
    [draft, setDraft] = useState<Draft | null>(null),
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
    [selected, setSelected] = useState(0),
    [saved, setSaved] = useState(''),
    [workBusy, setBusy] = useState(false);
  const busy = workBusy || templateApplying;
  const [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [brandNotes, setBrandNotes] = useState(''),
    [brandFilter, setBrandFilter] = useState(''),
    [statusFilter, setStatusFilter] = useState('');
  const [reviewEmail, setReviewEmail] = useState('');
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
  const [cardCount, setCardCount] = useState(6);
  const currentBriefBaseline = useRef<Brief>({ ...blankBrief });
  const dirty = !!draft && JSON.stringify(draft) !== saved;
  const currentDraft = useRef(draft);
  currentDraft.current = draft;
  const ratioCopyPending = useRef(false),
    ratioCopyScope = useRef(''),
    studioLive = useRef(true);
  ratioCopyScope.current = `${user?.id ?? ''}:${project?.id ?? ''}:${draft?.clientId ?? ''}`;
  useEffect(() => {
    studioLive.current = true;
    return () => {
      studioLive.current = false;
    };
  }, []);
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
  templateCurrent.current = {
    key: templateContext,
    blocked: workBusy || audioReading || shortsGuard,
  };
  useEffect(() => {
    templateAbort.current?.abort();
  }, [templateContext]);
  async function applySavedTemplate(choice: TemplateChoice) {
    if (
      templatePending.current ||
      !user ||
      !draft ||
      templateCurrent.current.blocked ||
      !leaveShorts()
    )
      return;
    const key = templateContext,
      controller = new AbortController();
    const current = () =>
      studioLive.current && templateCurrent.current.key === key && !templateCurrent.current.blocked;
    templatePending.current = true;
    templateAbort.current = controller;
    setTemplateApplying(true);
    setError('');
    setNotice('');
    try {
      const next = await requestTemplateLayout(
        user.id,
        draft,
        choice,
        project ? { id: project.id, version: project.version } : null,
        { signal: controller.signal, current }
      );
      if (next && current() && !controller.signal.aborted) {
        setDraft(next);
        setSelected(0);
        setView('edit');
        setNotice(
          (choice.mode === 'strict' ? '고정' : '유연') +
            ' 모드로 적용했습니다. 확인 후 직접 작업을 저장해 주세요.'
        );
      }
    } catch (e) {
      if (current() && !controller.signal.aborted)
        setError(e instanceof Error ? e.message : '템플릿을 적용하지 못했습니다.');
    } finally {
      if (templateAbort.current === controller) templateAbort.current = null;
      templatePending.current = false;
      if (studioLive.current) setTemplateApplying(false);
    }
  }
  function templateMode(mode: 'strict' | 'flexible') {
    if (!draft || busy || audioReading) return;
    try {
      setDraft(changeTemplateMode(draft, mode));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }
  function templateRelease() {
    if (draft && !busy && !audioReading) {
      setDraft(releaseTemplateLayout(draft));
      setError('');
    }
  }
  // An explicit reorder/add/remove keeps the captured settings at each card position in strict mode.
  function layoutSlots(next: Draft) {
    return next.templateLayout?.mode === 'strict' ? changeTemplateMode(next, 'strict') : next;
  }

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
  });
  // Undo history: consecutive edits within 600 ms (typing) are grouped; opening another project resets it.
  const history = useRef<{
    past: Draft[];
    future: Draft[];
    prev: Draft | null;
    at: number;
    skip: boolean;
    key: string;
  }>({ past: [], future: [], prev: null, at: 0, skip: false, key: '' });
  const [historyTick, setHistoryTick] = useState(0);
  useEffect(() => {
    const h = history.current;
    const key = (user?.id ?? 'signed-out') + ':' + (project?.id ?? 'new');
    if (h.key !== key) {
      h.key = key;
      h.past = [];
      h.future = [];
      h.prev = draft;
      setHistoryTick(t => t + 1);
      return;
    }
    if (h.skip) {
      h.skip = false;
      h.prev = draft;
      return;
    }
    if (h.prev && draft && h.prev !== draft) {
      const now = Date.now();
      if (now - h.at > 600 || !h.past.length) {
        h.past = [...h.past.slice(-49), h.prev];
      }
      h.at = now;
      h.future = [];
      setHistoryTick(t => t + 1);
    }
    h.prev = draft;
  }, [draft, project?.id, user?.id]);
  function undo() {
    if (templatePending.current) return;
    const h = history.current;
    const last = h.past.at(-1);
    if (!last || !draft) return;
    h.past = h.past.slice(0, -1);
    h.future = [draft, ...h.future];
    h.skip = true;
    h.at = 0;
    setDraft(last);
    setSelected(i => Math.min(i, last.slides.length - 1));
    setHistoryTick(t => t + 1);
  }
  function redo() {
    if (templatePending.current) return;
    const h = history.current;
    const next = h.future[0];
    if (!next || !draft) return;
    h.future = h.future.slice(1);
    h.past = [...h.past, draft];
    h.skip = true;
    h.at = 0;
    setDraft(next);
    setSelected(i => Math.min(i, next.slides.length - 1));
    setHistoryTick(t => t + 1);
  }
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
  void historyTick;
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
  const ideas = useMemo(() => ideasFor(brief), [brief]);
  const preview =
    draft && draft.slides[selected] ? artwork(draft.slides[selected], draft, selected) : null;
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '작업을 완료하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  }
  async function newWork() {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 새 작업을 시작할까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      setDraft(null);
      setProject(null);
      setSaved('');
      setClientId(activeClientId);
      currentBriefBaseline.current = currentClient ? clientBrief(currentClient) : { ...blankBrief };
      setBrief(currentBriefBaseline.current);
      setView('brief');
      setError('');
      setNotice('');
    });
  }
  async function auth(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    await run(async () => {
      await loginMutation.mutateAsync({
        mode,
        ref: new URLSearchParams(window.location.search).get('ref') ?? undefined,
        email: String(data.get('email') ?? ''),
        password: String(data.get('password') ?? ''),
        ...(mode === 'signup' && data.get('consent') ? { consent: LEGAL_VERSION } : {}),
      });
    });
  }
  async function save(override?: Draft, okNote?: (v: number) => string, base?: Project | null) {
    const target = override ?? draft;
    if (!target) return null;
    const snapshot = JSON.stringify(recoveryPayload),
      submitted = draft,
      p = base === undefined ? project : base;
    let savedProject: Project | null = null;
    await run(async () => {
      await recovery.checkpoint().catch(() => {});
      const checked = validateDraft(target);
      const r = await api(p ? `/projects/${p.id}` : '/projects', p ? 'PUT' : 'POST', {
        ...checked,
        ...(p ? { version: p.version } : {}),
      });
      savedProject = r.project;
      const next = draftOnly(r.project);
      await recovery.saved(snapshot);
      if (currentDraft.current === submitted || override) {
        setDraft(next);
        if (!p && entryActor.current === user?.id) {
          const link = studioLink({ clientId: next.clientId, projectId: r.project.id });
          window.history.replaceState(window.history.state, '', link);
          entryAttempt.current =
            (user?.id ?? '') + ':' + new URL(link, window.location.href).search;
        }
      }
      setProject(r.project);
      setSaved(JSON.stringify(next));
      await qc.invalidateQueries({ queryKey: projectKeys.all(user?.id ?? '') });
      setViewingVersion(null);
      setNotice(okNote ? okNote(r.project.version) : `버전 ${r.project.version} 저장 완료`);
    });
    return savedProject as Project | null;
  }
  // D57: 다시 쓰기는 늘 새 판. 고치던 내용이 있으면 먼저 그 판을 저장해 두고, AI 결과를 다음 판으로 저장한다(이전 판은 ‹ 로 다시 열 수 있다).
  async function openChecklist(id: string) {
    if (checkOpen?.id === id) {
      setCheckOpen(null);
      return;
    }
    await run(async () => {
      const r = await api(`/projects/${id}`);
      setCheckOpen({ id, project: r.project });
    });
  }
  async function rewrite() {
    if (!draft) return;
    let generated: { draft: Draft; model: string; brandRulesChanged?: boolean } | null = null;
    setRewriteSince(Date.now());
    try {
      await run(async () => {
        generated = await api('/generate', 'POST', { draft, instructions: brandNotes });
      });
    } finally {
      setRewriteSince(null);
    }
    const g = generated as { draft: Draft; model: string; brandRulesChanged?: boolean } | null;
    if (!g) return;
    let base: Project | null = project;
    if (dirty || !project) {
      base = await save();
      if (!base) return;
    }
    await save(
      g.draft,
      v =>
        `${g.brandRulesChanged ? '제작 중 공통 규칙이 변경되었습니다. 사용한 버전을 확인하세요. ' : ''}AI 다시 쓰기 결과를 새 판 v${v}로 저장했습니다 · ${g.model}. ‹ 로 이전 판을 열고 '이전 판과 비교'로 차이를 볼 수 있어요.`,
      base
    );
  }
  async function recoverDraft(id: string, asNew: boolean) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('현재 변경은 복구함에 보관하고 선택한 초안을 열까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      const p = await recovery.load(id);
      if (p.kind === 'brief') {
        recovery.attach('brief:' + (p.clientId ?? ''));
        setDraft(null);
        setProject(null);
        setSaved('');
        setClientId(p.clientId ?? '');
        currentBriefBaseline.current = { ...blankBrief };
        setBrief(p.brief);
        setView('brief');
        setNotice('제작 자료를 복구했습니다.');
        return;
      }
      if (p.kind === 'preparation' || p.kind === 'classification')
        throw new Error('브랜드·자동 제작·분류 입력은 자동 준비 화면에서 복구해 주세요.');
      let d: Draft = { ...p.draft, workStatus: 'draft' },
        source: null | (Project & { access?: 'owner' | 'editor'; ownerEmail?: string }) = null;
      if (p.source && !asNew) {
        const original = (await api(`/projects/${p.source.projectId}`)).project as Project & {
          access?: 'owner' | 'editor';
          ownerEmail?: string;
        };
        source = original;
        if (original.version !== p.source.version)
          setNotice(
            '저장본이 다른 창에서 바뀌었습니다. 복구 내용은 보존되며 덮어쓰기는 차단됩니다. 새 사본으로 복구할 수 있습니다.'
          );
        else setNotice('초안을 복구했습니다. 확인 후 작업 저장을 눌러 주세요.');
        source = { ...source, version: p.source.version };
      } else {
        d = { ...importDraft(d), clientId: d.clientId };
        setNotice('초안을 새 사본으로 복구했습니다. 저장본과 승인 이력은 유지됩니다.');
      }
      recovery.attach(source?.id ?? d.slides[0].id);
      setProject(source);
      setDraft(d);
      setClientId(d.clientId ?? '');
      setBrief(d.brief);
      setSaved('');
      setSelected(0);
      setView('edit');
    });
  }
  // 위 메뉴의 로그아웃(10/31): 미저장 변경을 확인하고 복구함에 보관한 뒤에만 나간다.
  const logoutGuard = useRef<(r: LogoutRequest) => void>(() => {});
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
  async function logout() {
    if (!leaveTemplates() || !leaveShorts()) return;
    if ((dirty || briefDirty) && !window.confirm('미저장 변경을 복구함에 보관하고 로그아웃할까요?'))
      return;
    await run(async () => {
      await recovery.checkpoint();
      await logoutMutation.mutateAsync();
      setDraft(null);
      setProject(null);
      setSaved('');
      setBrief({ ...blankBrief });
      currentBriefBaseline.current = { ...blankBrief };
      setView('clients');
      setSelected(0);
      setBrandNotes('');
      setBrandFilter('');
      setStatusFilter('');
      setReviewEmail('');
    });
  }
  async function open(id: string) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (
      (dirty || briefDirty) &&
      !window.confirm('저장하지 않은 변경이 있습니다. 저장된 작업을 열까요?')
    )
      return;
    await run(async () => {
      await recovery.checkpoint();
      const p = (await api(`/projects/${id}`)).project;
      const d = draftOnly(p);
      setProject(p);
      setClientId(d.clientId ?? '');
      setDraft(d);
      setBrief(d.brief);
      setSaved(JSON.stringify(d));
      setSelected(0);
      setView('edit');
    });
  }
  async function restore(file?: File) {
    if (!leaveTemplates() || !leaveShorts()) return;
    if (!file) return;
    if ((dirty || briefDirty) && !window.confirm('저장하지 않은 변경이 있습니다. 백업을 열까요?'))
      return;
    await run(async () => {
      await recovery.checkpoint();
      if (file.size > 3_000_000) throw new Error('3MB 이하의 Cora JSON 파일을 선택해 주세요.');
      const d = importDraft(JSON.parse(await file.text()));
      setClientId('');
      setDraft(d);
      setProject(null);
      setSaved('');
      setBrief(d.brief);
      setSelected(0);
      setView('edit');
      setNotice('백업을 새 작업으로 열었습니다. 저장해야 보관함에 남습니다.');
    });
  }
  async function copyWork() {
    if (!draft) return;
    await run(async () => {
      await recovery.checkpoint();
      const d = { ...importDraft(draft), clientId: draft.clientId };
      setDraft(d);
      setProject(null);
      setSaved('');
      setSelected(0);
      setNotice('새 사본입니다. 원래 저장본은 유지됩니다.');
    });
  }
  async function copyRatio(target: CardRatio) {
    if (!draft || busy || audioReading || ratioCopyPending.current) return;
    const submitted = draft,
      expectedActor = user?.id,
      expectedScope = ratioCopyScope.current;
    const current = () =>
      studioLive.current &&
      currentDraft.current === submitted &&
      ratioCopyScope.current === expectedScope &&
      entryActor.current === expectedActor;
    ratioCopyPending.current = true;
    try {
      await run(async () => {
        try {
          const d = copyDraftForRatio(submitted, target);
          await recovery.checkpoint();
          if (!current()) return;
          const session = await api('/session');
          if (!current()) return;
          if (session.user?.id !== expectedActor)
            throw new Error('로그인이 바뀌었습니다. 현재 계정에서 다시 열어 주세요.');
          setDraft(d);
          setProject(null);
          setSaved('');
          setSelected(0);
          setNotice(
            `${target} 저장 전 사본입니다. 원래 저장본은 유지됩니다. 확인 후 작업 저장을 눌러 주세요.`
          );
        } catch (e) {
          if (current()) throw e;
        }
      });
    } finally {
      ratioCopyPending.current = false;
    }
  }
  async function deleteWork() {
    if (
      !project ||
      !window.confirm('이 작업과 저장 이력을 삭제할까요? 필요한 파일은 먼저 백업해 주세요.')
    )
      return;
    await run(async () => {
      await api(`/projects/${project.id}`, 'DELETE', { version: project.version });
      setDraft(null);
      setProject(null);
      setSaved('');
      setClientId('');
      setBrief({ ...blankBrief });
      currentBriefBaseline.current = { ...blankBrief };
      await qc.invalidateQueries({ queryKey: projectKeys.all(user?.id ?? '') });
      setView('library');
      setNotice('작업을 삭제했습니다.');
    });
  }
  async function saveBrand() {
    await run(async () => {
      const r = await api('/brands', 'POST', {
        name: brief.brand,
        audience: brief.audience,
        goal: brief.goal,
        accent: brief.accent,
        notes: brandNotes,
      });
      qc.setQueryData<{ brands: BrandProfile[] }>(brandProfileKeys.all(user?.id ?? ''), old => ({
        brands: [r.brand, ...(old?.brands ?? [])],
      }));
      setNotice('브랜드 설정을 보관했습니다. 다음 콘텐츠에 다시 적용할 수 있어요.');
    });
  }
  function patchSlide(values: Partial<Draft['slides'][number]>) {
    if (draft)
      setDraft({
        ...draft,
        slides: draft.slides.map((s, i) => (i === selected ? { ...s, ...values } : s)),
      });
  }
  function patchStyle(values: SlideStyle) {
    if (templatePending.current) return;
    if (templateStrict && Object.keys(values).some(k => k !== 'emphasis')) {
      setError('고정 모드입니다. 유연 모드로 변경한 뒤 설정을 수정해 주세요.');
      return;
    }
    if (draft) patchSlide({ style: { ...draft.slides[selected].style, ...values } });
  }
  function move(delta: number) {
    if (!draft) return;
    const next = selected + delta;
    if (next < 0 || next >= draft.slides.length) return;
    const slides = [...draft.slides];
    [slides[selected], slides[next]] = [slides[next], slides[selected]];
    setDraft(layoutSlots({ ...draft, slides }));
    setSelected(next);
  }
  async function photo(file?: File) {
    if (!file || !draft) return;
    await run(async () => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 8_000_000)
        throw new Error('8MB 이하의 JPG·PNG·WebP 사진을 선택해 주세요.');
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const ratio = Math.min(1, 1000 / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * ratio);
        canvas.height = Math.round(img.height * ratio);
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#f7f5ef';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let image = canvas.toDataURL('image/jpeg', 0.8);
        if (image.length > 400000) image = canvas.toDataURL('image/jpeg', 0.5);
        if (image.length > 400000)
          throw new Error('사진 용량이 큽니다. 더 작은 사진을 골라 주세요.');
        patchSlide({ image });
      } finally {
        URL.revokeObjectURL(url);
      }
    });
  }
  const sample = useMemo(() => outline(sampleBrief, ideasFor(sampleBrief)[0]), []);
  if (!loaded)
    return (
      <div className={styles.loading}>
        <Mark />
        <p>Cora를 준비하고 있어요.</p>
      </div>
    );
  if (!user)
    return (
      <div className={styles.authPage}>
        <div className={styles.authStory}>
          <div className={styles.wordmark}>
            <Mark />
            <b>Cora</b>
            <small>CONTENT OPERATIONS</small>
          </div>
          <div>
            <span className={styles.eyebrow}>당신의 다음 콘텐츠 파트너</span>
            <h1>
              좋은 생각이
              <br />
              콘텐츠가 되는 곳.
            </h1>
            <p>
              브랜드의 이야기를 고르고, 다듬고, 완성하세요.
              <br />
              작은 팀의 콘텐츠 작업을 한곳에서.
            </p>
          </div>
          <div className={styles.authArt}>
            <img src={artwork(sample.slides[0], sample, 0).url} alt="모퉁이 책방 카드뉴스 예시" />
            <div className={styles.authNote}>
              <span>01 — 03</span>
              <b>소재부터 완성까지</b>
              <p>
                입력한 자료로 시작해
                <br />내 손으로 마무리하는 콘텐츠.
              </p>
            </div>
          </div>
          <small>Content Operations Run by Agents · 로컬 개발 버전</small>
        </div>
        <div className={styles.authForm}>
          <div className={styles.pill}>CORA · EARLY ACCESS</div>
          <h2>{mode === 'signup' ? '첫 콘텐츠를 시작해 볼까요?' : '작업을 이어가세요.'}</h2>
          <p>계정을 만들면 작업을 저장하고 다시 열 수 있어요.</p>
          <form onSubmit={auth}>
            <fieldset disabled={busy}>
              <label>
                이메일
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                />
              </label>
              <label>
                비밀번호
                <input
                  name="password"
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  minLength={10}
                  maxLength={128}
                  placeholder="10자 이상 · 영문·숫자·기호를 섞으면 더 안전해요"
                />
              </label>
              {mode === 'signup' && (
                <label className="signup-consent">
                  <input
                    name="consent"
                    type="checkbox"
                    aria-label="이용약관과 개인정보처리방침에 동의"
                  />{' '}
                  [필수]{' '}
                  <a href="/terms" target="_blank" rel="noreferrer">
                    이용약관
                  </a>
                  과{' '}
                  <a href="/privacy" target="_blank" rel="noreferrer">
                    개인정보처리방침
                  </a>
                  에 동의합니다
                </label>
              )}
              <button className={styles.primary} type="submit">
                {busy ? '처리 중…' : mode === 'signup' ? 'Cora 시작하기' : '로그인'} <Arrow />
              </button>
            </fieldset>
          </form>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <button
            className={styles.textButton}
            onClick={() => {
              setMode(mode === 'signup' ? 'login' : 'signup');
              setError('');
            }}
            disabled={busy}
          >
            {mode === 'signup' ? '이미 계정이 있나요? 로그인' : '처음인가요? 계정 만들기'}
          </button>
          <div className={styles.authFoot}>
            현재는 이 컴퓨터의 개발 서버에 저장됩니다.
            <br />
            이메일 인증·비밀번호 찾기는 아직 연결되지 않았습니다.
          </div>
        </div>
      </div>
    );
  return (
    <div className={[styles.app, styles.focused].join(' ')}>
      <CardFontFaces />

      <main className={styles.main}>
        <div className={styles.content} data-view={view}>
          {!['library', 'settings'].includes(view) && (
            <div className={styles.studioBar}>
              <nav aria-label="콘텐츠 작업실 도구" className={styles.segment}>
                {(
                  [
                    ['brief', '문안·디자인 편집'],
                    ['reviews', '검토·승인'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={
                      view === id || (id === 'brief' && view === 'edit') ? styles.navActive : ''
                    }
                    disabled={busy}
                    onClick={() => navigate(id === 'brief' && draft ? 'edit' : id)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            </div>
          )}
          <details open={!!recovery.problem}>
            <summary>
              복구함{recovery.drafts.length ? ` · ${recovery.drafts.length}개` : ''}
            </summary>
            <RecoveryPanel
              recovery={recovery}
              busy={busy}
              onRestore={(id, asNew) => void recoverDraft(id, asNew)}
            />
          </details>

          <>
            {!['library', 'clients', 'settings'].includes(view) && (
              <section className={[styles.panel, styles.clientBar].join(' ')}>
                <label>
                  작업 브랜드
                  <select
                    aria-label="작업 브랜드"
                    disabled={busy || !!sharedFrom}
                    value={activeClientId}
                    onChange={e => assignClient(e.target.value)}
                  >
                    <option value="">브랜드 미지정 · 기존 작업</option>
                    {clients
                      .filter(c => !project || !!sharedFrom || c.access === 'owner')
                      .map(c => (
                        <option key={c.id} value={c.id}>
                          {c.access === 'editor' ? '팀 · ' : ''}
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
                {draft && (
                  <p className={styles.hint}>
                    브랜드 지정 변경은 저장한 뒤 반영됩니다. 내용은 그대로 유지하며 다시 검토해
                    주세요.
                  </p>
                )}
                {draft?.adBriefReference && (
                  <p className={styles.hint}>
                    광고안 {draft.adBriefReference.conceptIndex + 1} · 확정 방향 v
                    {draft.adBriefReference.briefVersion}에서 가져온 초안입니다. 이후 편집 내용은
                    직접 검토해 주세요.
                  </p>
                )}
              </section>
            )}
            {['brief', 'edit', 'ideas', 'assets'].includes(view) && (
              <div className={styles.subnav}>
                <button
                  aria-current={['edit', 'brief'].includes(view) ? 'page' : undefined}
                  onClick={() => navigate(draft ? 'edit' : 'brief')}
                >
                  카드·캡션 제작
                </button>
                <button
                  aria-current={view === 'assets' ? 'page' : undefined}
                  onClick={() => navigate('assets')}
                >
                  템플릿·로고
                </button>
                <button
                  aria-current={view === 'library' ? 'page' : undefined}
                  onClick={() => navigate('library')}
                >
                  저장한 콘텐츠
                </button>
              </div>
            )}
            {['publications', 'connections'].includes(view) && (
              <div className={styles.actions}>
                <button onClick={() => navigate('publications')}>승인본 게시 준비</button>
                <button onClick={() => navigate('connections')}>Instagram 연결</button>
              </div>
            )}
            {view === 'clients' && (
              <>
                <ClientDesk
                  clients={clients}
                  onSaved={c =>
                    qc.setQueryData<{ workspaceId: string; clients: AccessibleClient[] }>(
                      clientKeys.list(user?.id ?? ''),
                      old =>
                        old && {
                          ...old,
                          clients: [
                            { ...c, access: 'owner' },
                            ...old.clients.filter(x => x.id !== c.id),
                          ],
                        }
                    )
                  }
                  onCreate={startClient}
                />
                <div className={styles.actions}>
                  {!clients.length && (
                    <button
                      onClick={() => {
                        if (dirty && !window.confirm('저장하지 않은 변경을 두고 예시를 열까요?'))
                          return;
                        setClientId('');
                        setDraft(null);
                        setProject(null);
                        setSaved('');
                        setBrief({ ...sampleBrief });
                        setView('brief');
                      }}
                    >
                      ✦ 예시 자료로 먼저 해보기
                    </button>
                  )}
                </div>
              </>
            )}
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

          {view === 'brief' && (
            <>
              <div className={styles.hero}>
                <div>
                  <span className={styles.eyebrow}>카드뉴스 만들기</span>
                  <h1>
                    다음 콘텐츠,
                    <br />
                    <em>여기서 완성하세요.</em>
                  </h1>
                  <p>
                    브랜드의 자료를 넣으면 소재와 카드 구성을 제안해요.
                    <br />
                    마음에 드는 방향을 골라 나만의 콘텐츠로 다듬으세요.
                  </p>
                  <button
                    className={styles.sampleButton}
                    onClick={() => {
                      setClientId('');
                      setBrief({ ...sampleBrief });
                      setNotice('모퉁이 책방의 가상 예시를 불러왔습니다. 내용을 바꿔도 좋아요.');
                    }}
                  >
                    ✦ 예시로 먼저 해보기 <span>→</span>
                  </button>
                </div>
                <div className={styles.heroArt} aria-hidden="true">
                  <div className={styles.paperBack} />
                  <div className={styles.paper}>
                    <span>CORA STUDIO</span>
                    <b>
                      당신의 이야기,
                      <br />
                      다음 한 장.
                    </b>
                    <div className={styles.paperGraphic}>
                      <i />
                      <i />
                      <i />
                    </div>
                    <small>
                      MADE FOR YOUR BRAND <span>↗</span>
                    </small>
                  </div>
                  <span className={styles.artLabel}>아이디어에서 콘텐츠로 ↗</span>
                </div>
              </div>
              <div className={styles.sectionTitle}>
                <div>
                  <span className={styles.stepTag}>1단계</span>
                  <h2>어떤 이야기를 전할까요?</h2>
                </div>
                <span>먼저, 브랜드와 자료를 알려 주세요.</span>
              </div>

              <form
                onSubmit={e => {
                  e.preventDefault();
                  setError('');
                  setNotice('');
                  setView('ideas');
                }}
              >
                <fieldset disabled={busy} className={styles.briefGrid}>
                  <section className={styles.panel}>
                    <div className={styles.panelTitle}>
                      <span>01</span>
                      <h3>브랜드의 방향</h3>
                    </div>
                    <label>
                      브랜드 이름 <small>필수</small>
                      <input
                        value={brief.brand}
                        onChange={e => setBrief({ ...brief, brand: e.target.value })}
                        maxLength={80}
                        required
                        placeholder="예: 모퉁이 책방"
                      />
                    </label>
                    <label>
                      누구에게 전하나요?
                      <input
                        value={brief.audience}
                        onChange={e => setBrief({ ...brief, audience: e.target.value })}
                        maxLength={160}
                        placeholder="예: 퇴근 후 조용한 시간을 찾는 직장인"
                      />
                    </label>
                    <label>
                      이번 콘텐츠의 목표
                      <input
                        value={brief.goal}
                        onChange={e => setBrief({ ...brief, goal: e.target.value })}
                        maxLength={200}
                        placeholder="예: 새 프로그램을 알리고 참여 안내하기"
                      />
                    </label>
                    <label className={styles.colorRow}>
                      브랜드 색상
                      <input
                        type="color"
                        value={brief.accent}
                        onChange={e => setBrief({ ...brief, accent: e.target.value })}
                      />
                      <span>{brief.accent}</span>
                    </label>
                  </section>
                  <section className={styles.panel}>
                    <div className={styles.panelTitle}>
                      <span>02</span>
                      <h3>이야기의 재료</h3>
                    </div>
                    <label>
                      소개 자료 또는 전달할 내용 <small>필수</small>
                      <textarea
                        value={brief.material}
                        onChange={e => setBrief({ ...brief, material: e.target.value })}
                        required
                        minLength={10}
                        maxLength={20000}
                        rows={7}
                        placeholder="브랜드 소개, 행사 안내, 상품의 특징 등 사실을 담은 자료를 붙여 넣어 주세요. 문단마다 카드 한 장의 재료가 됩니다."
                      />
                    </label>
                    <div className={styles.count}>{brief.material.length} / 20,000</div>
                    <label>
                      참고 링크 <small>선택</small>
                      <input
                        type="url"
                        value={brief.sourceUrl}
                        onChange={e => setBrief({ ...brief, sourceUrl: e.target.value })}
                        maxLength={1500}
                        placeholder="https://…"
                      />
                    </label>
                    <p className={styles.hint}>
                      링크는 출처로 보관해요. 내용을 자동으로 읽지는 않으니 필요한 본문을 위에 붙여
                      넣어 주세요.
                    </p>
                  </section>
                </fieldset>
                <section className={styles.panel}>
                  <h3>자료를 바로 AI 카드뉴스로</h3>
                  <label>
                    요청 한 줄
                    <input
                      aria-label="AI 요청 한 줄"
                      maxLength={200}
                      value={aiRequest}
                      onChange={e => setAiRequest(e.target.value)}
                      placeholder={brief.goal || '예: 이번 주 모임을 짧고 다정하게 알려 주세요'}
                    />
                  </label>
                  <details className="seed-details">
                    <summary>
                      세부 설정 펼치기 · 장수 {cardCount}장 ·{' '}
                      {seedDesign.ratio ?? '브랜드 기본 비율'}
                    </summary>
                    <label>
                      AI 카드 장수
                      <select
                        aria-label="AI 카드 장수"
                        value={cardCount}
                        onChange={e => setCardCount(Number(e.target.value))}
                      >
                        {Array.from({ length: 11 }, (_, i) => i + 2).map(n => (
                          <option key={n} value={n}>
                            {n}장
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      카드 비율
                      <select
                        aria-label="새 카드 비율"
                        value={seedDesign.ratio ?? ''}
                        onChange={e =>
                          setSeedDesign({
                            ...seedDesign,
                            ratio: (e.target.value || undefined) as Design['ratio'] | undefined,
                          })
                        }
                      >
                        <option value="">브랜드 기본(4:5)</option>
                        <option>4:5</option>
                        <option>1:1</option>
                        <option>9:16</option>
                        <option>3:4</option>
                        <option>16:9</option>
                      </select>
                    </label>
                    <label>
                      글꼴
                      <select
                        aria-label="새 카드 글꼴"
                        value={seedDesign.font ?? ''}
                        onChange={e =>
                          setSeedDesign({
                            ...seedDesign,
                            font: (e.target.value || undefined) as Design['font'] | undefined,
                          })
                        }
                      >
                        <option value="">브랜드 기본</option>
                        <option value="pretendard">프리텐다드</option>
                        <option value="noto-sans-kr">Noto Sans KR</option>
                      </select>
                    </label>
                    <label>
                      강조색
                      <input
                        aria-label="새 카드 강조색"
                        type="color"
                        value={brief.accent}
                        onChange={e => setBrief({ ...brief, accent: e.target.value })}
                      />
                    </label>
                    <label>
                      마지막 카드 행동 안내(CTA)
                      <input
                        aria-label="CTA 문구"
                        maxLength={60}
                        value={seedCta}
                        onChange={e => setSeedCta(e.target.value)}
                        placeholder="예: 예약 페이지에서 신청하기"
                      />
                    </label>
                  </details>
                  <GatedButton
                    className={styles.primary}
                    busy={busy}
                    gate={firstGate([
                      [!!aiOff, { reason: aiOff ?? '' }],
                      [!brief.brand.trim(), { reason: '브랜드 이름을 먼저 적어 주세요.' }],
                      [
                        brief.material.trim().length < 10,
                        { reason: '자료를 10자 이상 붙여 넣어 주세요.' },
                      ],
                    ])}
                    onClick={() =>
                      void run(async () => {
                        const rules = clientId
                          ? (await api('/clients?' + new URLSearchParams({ id: clientId }))).rules
                          : undefined;
                        const seed = validateDraft({
                          clientId: clientId || undefined,
                          design: {
                            ...brandDesign(rules),
                            ...Object.fromEntries(
                              Object.entries(seedDesign).filter(([, v]) => v !== undefined)
                            ),
                          },
                          brief,
                          idea: brief.goal,
                          slides: Array.from({ length: cardCount }, () => ({
                            id: crypto.randomUUID(),
                            headline: '',
                            body: '',
                          })),
                          caption: '',
                          postedUrl: '',
                          origin: 'source-outline',
                        });
                        const r = await api('/generate', 'POST', {
                          draft: seed,
                          instructions: seedInstructions(brandNotes, aiRequest, seedCta),
                        });
                        setDraft(r.draft);
                        setProject(null);
                        setSaved('');
                        setSelected(0);
                        setView('edit');
                        setNotice(
                          `${r.brandRulesChanged ? '제작 중 공통 규칙이 변경되었습니다. 사용한 버전을 확인하세요. ' : ''}실제 AI 생성 완료 · ${r.model}. 내용을 검토한 뒤 저장해 주세요.`
                        );
                      })
                    }
                  >
                    AI로 바로 만들기
                  </GatedButton>
                  <p className={styles.hint}>
                    입력 자료와 브랜드 말투·시각 규칙·주제·피할 표현·최근 수정 메모를 AI에 보내
                    생성합니다. 날짜·가격·주장은 검토 후 사용하세요.
                  </p>
                </section>
                <div className={styles.formFoot}>
                  <p>
                    <span className={styles.smallBadge}>자료 기반 구성</span> 입력한 내용을 바탕으로
                    구성합니다. 추가 비용 없이 원문 문단으로 초안을 만듭니다.
                  </p>
                  <button type="submit" className={aiOff ? styles.primary : styles.secondary}>
                    소재 방향 살펴보기 <span>→</span>
                  </button>
                </div>
              </form>
              {projects.length > 0 && (
                <section className={styles.recent}>
                  <div className={styles.sectionTitle}>
                    <h2>이어서 만들기</h2>
                    <button className={styles.textButton} onClick={() => navigate('library')}>
                      모두 보기 →
                    </button>
                  </div>
                  {projects
                    .filter(p => !clientId || p.clientId === clientId)
                    .slice(0, 2)
                    .map(p => (
                      <button
                        key={p.id}
                        className={styles.projectRow}
                        onClick={() => void open(p.id)}
                      >
                        <span className={styles.fileIcon}>▤</span>
                        <span>
                          <b>{p.title}</b>
                          <small>
                            {p.brand} · 카드 {p.count}장
                          </small>
                        </span>
                        <span className={styles.draftBadge}>저장본 v{p.version}</span>
                        <Arrow />
                      </button>
                    ))}
                </section>
              )}
            </>
          )}
          {view === 'ideas' && (
            <>
              <button className={styles.textButton} onClick={() => navigate('brief')}>
                ← 자료 수정
              </button>
              <div className={styles.pageHeading}>
                <span className={styles.eyebrow}>2단계 · 방향 고르기</span>
                <h1>어떤 방향이 마음에 드나요?</h1>
                <p>
                  {brief.brand}의 자료를 세 가지 편집 방향으로 구성했어요. 선택 후 모든 문구를 고칠
                  수 있어요.
                </p>
              </div>
              <div className={styles.info}>
                입력 자료를 활용한 구성 제안입니다. 실시간 트렌드 분석이나 AI 생성 결과는 아닙니다.
              </div>
              <CardCountPicker value={outlineCards} onChange={setOutlineCards} />
              <div className={styles.ideas}>
                {ideas.map((idea, i) => (
                  <article key={idea.id} className={styles.idea}>
                    <span className={styles.ideaNo}>0{i + 1}</span>
                    <span className={styles.smallBadge}>
                      {['브랜드 소개', '저장형 정보', '경험·참여'][i]}
                    </span>
                    <h2>{idea.title}</h2>
                    <p>{idea.description}</p>
                    <div className={styles.ideaStructure}>{idea.structure}</div>
                    <button
                      className={styles.secondary}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          const rules = clientId
                            ? (await api('/clients?' + new URLSearchParams({ id: clientId }))).rules
                            : undefined;
                          {
                            const o = outline(
                              {
                                ...brief,
                                ...(rules ? { brand: rules.name, accent: rules.accent } : {}),
                              },
                              idea,
                              outlineCards === 'auto' ? {} : { cards: outlineCards }
                            );
                            setDraft({
                              ...o,
                              design: { ...brandDesign(rules), ...o.design, ...brandColors(rules) },
                              clientId: clientId || undefined,
                              brandRules: rules,
                            });
                          }
                          setProject(null);
                          setSaved('');
                          setSelected(0);
                          setView('edit');
                        })
                      }
                    >
                      이 방향으로 만들기 <span>→</span>
                    </button>
                  </article>
                ))}
              </div>
              <div className={styles.sourceBox}>
                <b>이번 콘텐츠의 근거</b>
                <p>{brief.material}</p>
                {brief.sourceUrl && (
                  <a href={brief.sourceUrl} target="_blank" rel="noreferrer">
                    참고 링크 열기 ↗
                  </a>
                )}
              </div>
            </>
          )}
          {view === 'edit' && draft && (
            <>
              <div className={styles.editorTop}>
                <div>
                  <h1>{draft.brief.brand}의 콘텐츠</h1>
                  {sharedFrom && (
                    <p role="note" className={styles.info}>
                      팀 편집자로 {sharedFrom}의 작업을 편집하고 있습니다. 저장하면 소유자의 작업에
                      반영됩니다. 검토 요청·사본·삭제·게시 준비는 소유자만 할 수 있습니다.
                    </p>
                  )}
                  <p>
                    {draft.slides.length}장의 카드 ·{' '}
                    <span className={dirty ? 'save-state dirty' : 'save-state'} role="status">
                      {saveStatus(draft, saved, project).text}
                    </span>{' '}
                    · {draft.origin === 'llmgw' ? 'AI 생성 초안' : '자료 기반 구성 초안'}
                  </p>
                  {project && !sharedFrom && (
                    <VersionNav
                      projectId={project.id}
                      currentVersion={project.version}
                      viewing={viewingVersion}
                      draft={draft}
                      disabled={busy || templatePending.current}
                      onOpen={(d, v) => {
                        if (
                          dirty &&
                          !window.confirm(
                            '저장하지 않은 변경이 있습니다. 다른 판을 열까요? 지금 변경은 복구함에 남습니다.'
                          )
                        )
                          return;
                        void recovery.checkpoint().catch(() => {});
                        setClientId(d.clientId ?? '');
                        setDraft(d);
                        setSelected(i => Math.min(i, d.slides.length - 1));
                        setViewingVersion(v === project.version ? null : v);
                        setNotice(
                          v === project.version
                            ? `최신 판 v${v}을 열었습니다.`
                            : `v${v}을 열었습니다. 저장하면 이 내용이 새 판 v${project.version + 1}이 됩니다.`
                        );
                      }}
                    />
                  )}
                </div>
                <div className={styles.actions}>
                  <button
                    className={[styles.secondary, styles.iconButton].join(' ')}
                    disabled={busy || !history.current.past.length}
                    aria-label="실행 취소"
                    title="실행 취소"
                    onClick={undo}
                  >
                    ↶
                  </button>
                  <button
                    className={[styles.secondary, styles.iconButton].join(' ')}
                    disabled={busy || !history.current.future.length}
                    aria-label="다시 실행"
                    title="다시 실행"
                    onClick={redo}
                  >
                    ↷
                  </button>
                  <button
                    className={styles.secondary}
                    disabled={busy || !!aiOff}
                    title={aiOff ?? 'AI로 카드 다시 쓰기'}
                    onClick={() => void rewrite()}
                  >
                    AI로 카드 다시 쓰기
                  </button>
                  <Menu align="end" label="더보기">
                    <MenuItem
                      disabled={busy}
                      onClick={() => exportJson(draft)}
                      title="JSON 백업"
                      detail="project.json 으로 내려받기"
                    />
                  </Menu>
                  <button
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await exportPack(draft);
                        setNotice('PNG 카드·캡션·프로젝트 파일을 ZIP으로 내려받았습니다.');
                      })
                    }
                  >
                    PNG 묶음 내보내기
                  </button>
                  <button
                    className={styles.primary}
                    disabled={busy || audioReading}
                    onClick={() => void save()}
                  >
                    {busy ? '처리 중…' : '작업 저장'}
                  </button>
                </div>
              </div>
              {rewriteSince && (
                <GenerationProgress
                  since={rewriteSince}
                  preview={undefined}
                  label="AI로 카드 다시 쓰는 중 · 끝나면 새 판으로 저장돼요"
                />
              )}
              <div className={styles.workbench}>
                <fieldset disabled={busy} className={styles.editor}>
                  <aside className={styles.filmstrip}>
                    <span className={styles.navLabel}>카드 {draft.slides.length}장</span>
                    {draft.slides.map((s, i) => (
                      <button
                        className={i === selected ? styles.thumbActive : styles.thumb}
                        key={s.id}
                        onClick={() => setSelected(i)}
                        aria-label={`${i + 1}번 카드 선택`}
                        aria-pressed={i === selected}
                      >
                        <img src={artwork(s, draft, i).url} alt={`${i + 1}번 카드 미리보기`} />
                        <span>
                          {String(i + 1).padStart(2, '0')}{' '}
                          {i === 0 ? '표지' : i === draft.slides.length - 1 ? '마무리' : '본문'}
                        </span>
                      </button>
                    ))}
                    <GatedButton
                      className={styles.addCard}
                      busy={false}
                      gate={firstGate([
                        [draft.slides.length >= 12, { reason: '카드는 12장까지예요.' }],
                      ])}
                      onClick={() => {
                        const slides = [
                          ...draft.slides,
                          { id: crypto.randomUUID(), headline: '새 카드', body: '' },
                        ];
                        setDraft(layoutSlots({ ...draft, slides }));
                        setSelected(slides.length - 1);
                      }}
                    >
                      ＋ 카드 추가
                    </GatedButton>
                  </aside>
                  <section className={styles.canvas}>
                    <div className={styles.canvasBar}>
                      <span>
                        1080 × {cardHeight(draft.design?.ratio)} · {draft.design?.ratio ?? '4:5'}
                      </span>
                      <span>
                        {selected + 1} / {draft.slides.length}
                      </span>
                    </div>
                    {preview && (
                      <div className={styles.artwork}>
                        <CardCanvas
                          preview={preview}
                          slide={draft.slides[selected]}
                          disabled={busy || templateStrict}
                          onEditText={() => setSideTab('text')}
                          onLayers={sl => patchSlide({ layers: sl.layers })}
                        />
                      </div>
                    )}
                    {preview?.overflow && (
                      <p role="alert" className={styles.error}>
                        글이 카드 밖으로 넘칩니다. 문구를 줄이거나 사진을 빼 주세요.
                      </p>
                    )}
                    <div className={styles.moveBar}>
                      <button
                        disabled={selected === 0}
                        onClick={() => move(-1)}
                        aria-label="카드 앞으로 이동"
                      >
                        ← 앞으로
                      </button>
                      <button
                        disabled={selected === draft.slides.length - 1}
                        onClick={() => move(1)}
                        aria-label="카드 뒤로 이동"
                      >
                        뒤로 →
                      </button>
                      <GatedButton
                        busy={false}
                        gate={firstGate([
                          [draft.slides.length <= 2, { reason: '카드는 2장 이상이어야 해요.' }],
                        ])}
                        onClick={() => {
                          if (!window.confirm('이 카드를 삭제할까요?')) return;
                          setDraft(
                            layoutSlots({
                              ...draft,
                              slides: draft.slides.filter((_, i) => i !== selected),
                            })
                          );
                          setSelected(Math.max(0, selected - 1));
                        }}
                      >
                        카드 삭제
                      </GatedButton>
                    </div>
                  </section>
                </fieldset>
                <Tabs
                  value={sideTab}
                  onValueChange={v => setSideTab(editorSideTab(v))}
                  className={styles.side}
                >
                  <TabsList aria-label="편집 도구" className={styles.sideTabs}>
                    {EDITOR_SIDE_TABS.map(t => (
                      <TabsTrigger key={t.id} value={t.id}>
                        {t.label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  <TabsContent value="text" forceMount className={styles.sidePane}>
                    <fieldset disabled={busy}>
                      <section className={styles.inspector}>
                        <div className={styles.panelTitle}>
                          <span>✎</span>
                          <h3>내 이야기로 다듬기</h3>
                        </div>
                        {(draft.design?.template ?? defaultDesign.template) === 'reel' && (
                          <label>
                            말머리(제목 위 작은 한 줄)
                            <input
                              aria-label="말머리"
                              maxLength={30}
                              placeholder={
                                selected === 0
                                  ? '예: 저장하고 봐야 하는 롱슬리브'
                                  : '비워 두면 안 보여요'
                              }
                              value={draft.slides[selected].kicker ?? ''}
                              onChange={e => patchSlide({ kicker: e.target.value || undefined })}
                            />
                          </label>
                        )}
                        <label>
                          카드 제목
                          <textarea
                            aria-label="카드 제목"
                            onSelect={e => {
                              const t = e.currentTarget;
                              setSentenceSel(
                                t.selectionEnd > t.selectionStart
                                  ? {
                                      field: 'headline',
                                      start: t.selectionStart,
                                      end: t.selectionEnd,
                                    }
                                  : null
                              );
                            }}
                            rows={3}
                            maxLength={80}
                            value={draft.slides[selected].headline}
                            onChange={e => patchSlide({ headline: e.target.value })}
                          />
                          <CharCount
                            value={draft.slides[selected].headline}
                            max={CARD_TEXT_LIMITS.headline}
                          />
                        </label>
                        <label>
                          카드 본문
                          {draft.slides[selected].locked && (
                            <span className="locked-badge">
                              🔒 잠긴 문장 · AI가 바꾸지 않아요{' '}
                              <button
                                type="button"
                                onClick={() => patchSlide({ locked: undefined })}
                              >
                                잠금 풀기
                              </button>
                            </span>
                          )}
                          <textarea
                            aria-label="카드 본문"
                            readOnly={!!draft.slides[selected].locked}
                            onSelect={e => {
                              const t = e.currentTarget;
                              setSentenceSel(
                                !draft.slides[selected].locked && t.selectionEnd > t.selectionStart
                                  ? { field: 'body', start: t.selectionStart, end: t.selectionEnd }
                                  : null
                              );
                            }}
                            rows={5}
                            maxLength={500}
                            value={draft.slides[selected].body}
                            onChange={e => patchSlide({ body: e.target.value })}
                          />
                          <CharCount
                            value={draft.slides[selected].body}
                            max={CARD_TEXT_LIMITS.body}
                          />
                        </label>
                        {sentenceSel && (
                          <SentenceRewrite
                            key={
                              selected +
                              ':' +
                              sentenceSel.field +
                              ':' +
                              sentenceSel.start +
                              ':' +
                              sentenceSel.end
                            }
                            draft={draft}
                            slide={selected}
                            field={sentenceSel.field}
                            range={sentenceSel}
                            instructions={brandNotes}
                            onApply={setDraft}
                            onClose={() => setSentenceSel(null)}
                          />
                        )}
                        <label className={styles.upload}>
                          사진 추가 또는 바꾸기
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={e => {
                              void photo(e.target.files?.[0]);
                              e.target.value = '';
                            }}
                          />
                          <small>JPG · PNG · WebP / 최대 8MB</small>
                        </label>
                        {draft.slides[selected].image && (
                          <button
                            className={styles.textButton}
                            onClick={() => patchSlide({ image: undefined })}
                          >
                            사진 빼기
                          </button>
                        )}
                        <AiImageMaker
                          target="card"
                          clientId={draft.clientId ?? null}
                          ratio={draft.design?.ratio ?? '4:5'}
                          headline={draft.slides[selected].headline}
                          body={draft.slides[selected].body}
                          disabled={busy || templateStrict}
                          onUse={uri => {
                            patchSlide({ image: uri });
                            setNotice(
                              `${selected + 1}번 카드에 AI 사진을 넣었습니다. 저장해야 반영됩니다.`
                            );
                          }}
                        />
                        {draft.clientId && (
                          <BrandPhotoPicker
                            clientId={draft.clientId}
                            draft={draft}
                            selected={selected}
                            disabled={busy || templateStrict}
                            onPick={uri => {
                              patchSlide({ image: uri });
                              setNotice(
                                `${selected + 1}번 카드 사진을 바꿨습니다. 저장해야 반영됩니다.`
                              );
                            }}
                          />
                        )}
                        <div className={styles.panelTitle}>
                          <h3>문자와 사진 설정</h3>
                        </div>
                        <label>
                          문자 정렬
                          <select
                            aria-label="문자 정렬"
                            disabled={templateStrict}
                            value={draft.slides[selected].style?.align ?? 'left'}
                            onChange={e =>
                              patchStyle({ align: e.target.value as SlideStyle['align'] })
                            }
                          >
                            <option value="left">왼쪽</option>
                            <option value="center">가운데</option>
                            <option value="right">오른쪽</option>
                          </select>
                        </label>
                        <label>
                          강조할 단어
                          <input
                            aria-label="강조할 단어"
                            maxLength={40}
                            value={draft.slides[selected].style?.emphasis ?? ''}
                            onChange={e => patchStyle({ emphasis: e.target.value })}
                            placeholder="제목·본문에서 색으로 강조할 말"
                          />
                        </label>
                        <label>
                          자간
                          <select
                            aria-label="자간"
                            disabled={templateStrict}
                            value={String(draft.slides[selected].style?.letterSpacing ?? 0)}
                            onChange={e => patchStyle({ letterSpacing: Number(e.target.value) })}
                          >
                            {[-2, -1, 0, 1, 2, 4, 6, 8].map(n => (
                              <option key={n} value={n}>
                                {n === 0 ? '기본' : n > 0 ? `넓게 ${n}` : `좁게 ${-n}`}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          본문 행간
                          <select
                            aria-label="본문 행간"
                            disabled={templateStrict}
                            value={String(draft.slides[selected].style?.lineHeight ?? 1.55)}
                            onChange={e => patchStyle({ lineHeight: Number(e.target.value) })}
                          >
                            {LINE_HEIGHTS.map(n => (
                              <option key={n} value={n}>
                                {n === 1.55 ? '기본 1.55' : String(n)}
                              </option>
                            ))}
                          </select>
                        </label>
                        {draft.slides[selected].image && (
                          <>
                            <label>
                              사진 맞춤
                              <select
                                aria-label="사진 맞춤"
                                disabled={templateStrict}
                                value={draft.slides[selected].style?.imageFit ?? 'cover'}
                                onChange={e =>
                                  patchStyle({ imageFit: e.target.value as SlideStyle['imageFit'] })
                                }
                              >
                                <option value="cover">영역 채우기(잘림)</option>
                                <option value="contain">사진 전체 보이기</option>
                              </select>
                            </label>
                            <label>
                              사진 기준 위치
                              <select
                                aria-label="사진 기준 위치"
                                disabled={templateStrict}
                                value={draft.slides[selected].style?.imagePosition ?? 'center'}
                                onChange={e =>
                                  patchStyle({
                                    imagePosition: e.target.value as SlideStyle['imagePosition'],
                                  })
                                }
                              >
                                <option value="top">위</option>
                                <option value="center">가운데</option>
                                <option value="bottom">아래</option>
                              </select>
                            </label>
                            <label>
                              사진 밝기{' '}
                              {Math.round(
                                (draft.slides[selected].style?.imageBrightness ?? 1) * 100
                              )}
                              %
                              <input
                                aria-label="사진 밝기"
                                disabled={templateStrict}
                                type="range"
                                min={50}
                                max={150}
                                step={5}
                                value={Math.round(
                                  (draft.slides[selected].style?.imageBrightness ?? 1) * 100
                                )}
                                onChange={e =>
                                  patchStyle({ imageBrightness: Number(e.target.value) / 100 })
                                }
                              />
                            </label>
                          </>
                        )}
                        <label className={styles.colorRow}>
                          전체 카드 색상
                          <input
                            type="color"
                            value={draft.brief.accent}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                brief: { ...draft.brief, accent: e.target.value },
                              })
                            }
                          />
                        </label>
                        <div className={styles.inspectorNote}>
                          수정한 문구와 사진이 미리보기와 PNG에 그대로 반영됩니다. 저장 버튼을 눌러
                          변경을 보관하세요.
                        </div>
                        <details>
                          <summary>사진·로고·텍스트 요소 편집</summary>
                          <LayerPanel
                            renderSlide={sl => artwork(sl, draft, selected).svg}
                            previewSvg={preview?.svg}
                            background={canvasColor(preview?.svg)}
                            slide={draft.slides[selected]}
                            scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}`}
                            disabled={busy}
                            onChange={sl => patchSlide({ layers: sl.layers })}
                          />
                          <LogoLayoutInspection
                            actorId={user.id}
                            draft={draft}
                            project={project}
                            scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}:${selected}`}
                            dirty={dirty}
                            blocked={busy || audioReading}
                          />
                          <DraftTextInspection
                            actorId={user.id}
                            draft={draft}
                            project={project}
                            scopeKey={`${user.id}:${project?.id ?? 'new'}:${activeClientId}:${selected}`}
                            dirty={dirty}
                            blocked={busy || audioReading}
                          />
                        </details>
                      </section>
                    </fieldset>
                  </TabsContent>
                  <TabsContent value="design" forceMount className={styles.sidePane}>
                    <TemplateLayoutPanel
                      draft={draft}
                      disabled={busy || audioReading}
                      onMode={templateMode}
                      onRelease={templateRelease}
                    />
                    <section className={styles.panel}>
                      <h3>카드 디자인</h3>
                      <div className={styles.actions}>
                        <label>
                          카드 비율
                          <select
                            aria-label="카드 비율"
                            disabled={busy || templateStrict}
                            value={draft.design?.ratio ?? '4:5'}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                design: {
                                  ...defaultDesign,
                                  ...draft.design,
                                  ratio: e.target.value as CardRatio,
                                },
                              })
                            }
                          >
                            <option>4:5</option>
                            <option>1:1</option>
                            <option>9:16</option>
                            <option>3:4</option>
                            <option>16:9</option>
                          </select>
                        </label>
                        <label>
                          디자인 템플릿
                          <select
                            aria-label="디자인 템플릿"
                            disabled={busy || templateStrict}
                            value={draft.design?.template ?? defaultDesign.template}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                design: {
                                  ...defaultDesign,
                                  ...draft.design,
                                  template: e.target.value as CardTemplate,
                                },
                              })
                            }
                          >
                            {CARD_TEMPLATES.map(t => (
                              <option key={t.id} value={t.id}>
                                {t.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <CardFontPicker
                          draft={draft}
                          selected={selected}
                          disabled={busy || templateStrict}
                          onChange={setDraft}
                        />
                        <label>
                          카드 언어
                          <select
                            aria-label="카드 언어"
                            disabled={busy}
                            value={draft.design?.lang ?? 'ko'}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                design: {
                                  ...defaultDesign,
                                  ...draft.design,
                                  lang: e.target.value as 'ko' | 'en',
                                },
                              })
                            }
                          >
                            <option value="ko">한국어</option>
                            <option value="en">English</option>
                          </select>
                        </label>
                        <label>
                          글자 크기
                          <select
                            aria-label="글자 크기"
                            disabled={busy || templateStrict}
                            value={draft.design?.textScale ?? 1}
                            onChange={e =>
                              setDraft({
                                ...draft,
                                design: {
                                  ...defaultDesign,
                                  ...draft.design,
                                  textScale: Number(e.target.value),
                                },
                              })
                            }
                          >
                            <option value="0.85">작게</option>
                            <option value="1">보통</option>
                            <option value="1.15">크게</option>
                          </select>
                        </label>
                      </div>
                      <p className={styles.hint}>
                        선택한 비율과 서체를 저장본과 PNG에 함께 적용합니다. 글이 넘치면 내보내기
                        전에 안내합니다.
                      </p>
                      {!sharedFrom && (
                        <RatioCopy
                          key={`${user.id}:${project?.id ?? draft.slides[0]?.id}`}
                          ratio={draft.design?.ratio ?? '4:5'}
                          disabled={busy || audioReading}
                          onCopy={copyRatio}
                        />
                      )}
                    </section>
                  </TabsContent>
                  <TabsContent value="video" forceMount className={styles.sidePane}>
                    <>
                      <SavedAudioEditor
                        key={`${user!.id}:${project?.id ?? draft.slides[0]?.id}:${activeClientId}`}
                        draft={draft}
                        scopeKey={`${user!.id}:${project?.id ?? draft.slides[0]?.id}:${activeClientId}`}
                        disabled={busy}
                        onReading={setAudioReading}
                        onChange={setDraft}
                      />
                      <SavedSceneTiming
                        draft={draft}
                        selected={selected}
                        disabled={busy}
                        onPatch={patchSlide}
                      />
                    </>
                  </TabsContent>
                  <TabsContent value="publish" forceMount className={styles.sidePane}>
                    <section className={styles.panel}>
                      <label>
                        함께 올릴 캡션
                        <textarea
                          aria-label="함께 올릴 캡션"
                          rows={5}
                          maxLength={5000}
                          value={draft.caption}
                          disabled={busy}
                          onChange={e => setDraft({ ...draft, caption: e.target.value })}
                        />
                      </label>
                      <div className={styles.actions}>
                        <span
                          className="caption-count"
                          data-over={captionCount(draft.caption).over || undefined}
                        >
                          {captionCount(draft.caption).text}
                          {captionCount(draft.caption).over ? ' · 한도 초과' : ''} · 첫{' '}
                          {CAPTION_FOLD}자까지 보이고 나머지는 접혀요
                        </span>
                        <CopyButton
                          className={styles.secondary}
                          text={draft.caption}
                          label="캡션 복사"
                        />
                        <CopyButton
                          className={styles.secondary}
                          text={outlineText(draft.slides)}
                          label="카드 구성표 복사"
                        />
                        <button
                          type="button"
                          className={styles.secondary}
                          aria-pressed={showMockup}
                          onClick={() => setShowMockup(!showMockup)}
                        >
                          게시물 모형 보기
                        </button>
                      </div>
                      {showMockup && (
                        <PostMockup
                          image={
                            draft.slides[0] ? artwork(draft.slides[0], draft, 0).url : undefined
                          }
                          caption={draft.caption}
                          handle={draft.brief.brand}
                        />
                      )}
                    </section>
                    <section className={styles.panel}>
                      <h3>게시 후에도 이어지는 작업</h3>
                      <p className={styles.hint}>
                        현재는 PNG와 캡션을 내려받아 직접 게시해 주세요. 실제로 게시한 주소를 저장할
                        수 있어요.
                      </p>
                      <label>
                        게시물 주소
                        <input
                          type="url"
                          maxLength={1500}
                          disabled={busy}
                          value={draft.postedUrl}
                          onChange={e => setDraft({ ...draft, postedUrl: e.target.value })}
                          placeholder="https://www.instagram.com/p/…"
                        />
                      </label>
                      <button className={styles.textButton} onClick={() => navigate('connections')}>
                        SNS 연결 준비 상태 보기 →
                      </button>
                    </section>
                    {project && draft.clientId && (
                      <section className={styles.panel}>
                        <h3>현재 저장본 파일</h3>
                        <SavedContentExport
                          actorId={user!.id}
                          clientId={draft.clientId}
                          projectId={project.id}
                          version={project.version}
                          blocked={busy || dirty || audioReading}
                        />
                        {dirty && (
                          <p className={styles.hint}>
                            편집한 내용을 먼저 저장해 주세요. 현재 편집 내용을 저장본 파일로
                            표시하지 않습니다.
                          </p>
                        )}
                      </section>
                    )}
                  </TabsContent>
                  <TabsContent value="review" forceMount className={styles.sidePane}>
                    <section className={styles.panel}>
                      <h3>제작 상태와 검토 기록</h3>
                      {project && <ChecklistView draft={project} version={project.version} />}
                      <BrandReference
                        rules={draft.brandRules}
                        currentVersion={currentClient?.version}
                        draft={draft}
                      />
                      <p className={styles.hint}>
                        내 작업 정리를 위한 상태입니다. 고객 승인이나 실제 게시 완료를 뜻하지
                        않습니다. 검토 완료 후 콘텐츠를 수정하고 저장하면 작성 중으로 돌아갑니다.
                      </p>
                      <label>
                        작업 상태
                        <select
                          aria-label="작업 상태"
                          disabled={busy}
                          value={draft.workStatus ?? 'draft'}
                          onChange={e =>
                            setDraft({ ...draft, workStatus: e.target.value as WorkStatus })
                          }
                        >
                          {Object.entries(statusLabel).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        검토 메모
                        <textarea
                          aria-label="검토 메모"
                          rows={3}
                          maxLength={3000}
                          disabled={busy}
                          value={draft.reviewNotes ?? ''}
                          onChange={e => setDraft({ ...draft, reviewNotes: e.target.value })}
                          placeholder="확인할 사실, 받은 수정 의견, 다음 작업에서 반영할 내용"
                        />
                      </label>
                      <div className={styles.actions}>
                        {!sharedFrom && (
                          <button
                            className={styles.secondary}
                            disabled={busy}
                            onClick={() => void copyWork()}
                          >
                            새 사본 만들기
                          </button>
                        )}
                        {project && !sharedFrom && (
                          <button
                            className={styles.secondary}
                            disabled={busy}
                            onClick={() => void deleteWork()}
                          >
                            작업 삭제
                          </button>
                        )}
                      </div>
                    </section>
                    {!sharedFrom && (
                      <section className={styles.panel}>
                        <h3>다른 사람에게 이 버전 검토 요청</h3>
                        <p className={styles.hint}>
                          저장한 카드·캡션·브랜드 원문 자료를 지정한 Cora 계정에 공유합니다.
                          브랜드를 지정한 작업은 해당 브랜드의 초대를 수락한 팀원에게만 요청할 수
                          있습니다. 상대는 이 저장 버전만 검토합니다. 먼저 변경을 저장하세요.
                          이메일은 발송하지 않습니다.
                        </p>
                        <label>
                          검토자 이메일
                          <input
                            aria-label="검토자 이메일"
                            type="email"
                            maxLength={254}
                            value={reviewEmail}
                            onChange={e => setReviewEmail(e.target.value)}
                          />
                        </label>
                        <GatedButton
                          className={styles.secondary}
                          busy={busy}
                          gate={firstGate([
                            [
                              !project,
                              {
                                reason: '먼저 작업을 저장해 주세요.',
                                next: { label: '작업 저장', onClick: () => void save() },
                              },
                            ],
                            [
                              dirty,
                              {
                                reason:
                                  '저장하지 않은 변경이 있어요. 저장한 버전만 검토를 요청할 수 있어요.',
                                next: { label: '작업 저장', onClick: () => void save() },
                              },
                            ],
                            [!reviewEmail.trim(), { reason: '검토자 이메일을 적어 주세요.' }],
                          ])}
                          onClick={() =>
                            void run(async () => {
                              await api('/reviews', 'POST', {
                                action: 'request',
                                projectId: project!.id,
                                version: project!.version,
                                email: reviewEmail,
                              });
                              setNotice(
                                `저장본 v${project!.version} 검토를 요청했습니다. 검토함에서 결과를 확인하세요.`
                              );
                            })
                          }
                        >
                          저장한 버전 검토 요청
                        </GatedButton>
                      </section>
                    )}
                    {project && !sharedFrom && (
                      <section className={styles.panel}>
                        <h3>버전 이력</h3>
                        <HistoryPanel
                          projectId={project.id}
                          currentVersion={project.version}
                          onRestore={d => {
                            if (templatePending.current) return;
                            setClientId(d.clientId ?? '');
                            setDraft(d);
                            setSelected(i => Math.min(i, d.slides.length - 1));
                            setRestoredFrom(draft);
                            setNotice(
                              '이전 버전으로 되돌렸습니다. 아래에서 차이를 확인하고, 저장하면 새 버전이 됩니다.'
                            );
                          }}
                        />
                        {restoredFrom && draft && (
                          <div className="restore-compare">
                            <b>되돌리기 전과 비교</b>
                            <ul>
                              {compareDrafts(restoredFrom, draft)
                                .filter(r => r.changed)
                                .map(r => (
                                  <li key={r.index}>
                                    {r.index < 0 ? '캡션' : `${r.index + 1}번 카드`}:{' '}
                                    {r.index < 0
                                      ? '바뀜'
                                      : `${r.prev ? r.prev.headline : '(없음)'} → ${r.cur ? r.cur.headline : '(없음)'}`}
                                  </li>
                                ))}
                            </ul>
                            <button type="button" onClick={() => setRestoredFrom(null)}>
                              비교 닫기
                            </button>
                          </div>
                        )}
                      </section>
                    )}
                  </TabsContent>
                </Tabs>
              </div>
            </>
          )}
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
          {view === 'library' && (
            <>
              <div className={styles.libraryHeading}>
                <div className={styles.pageHeading}>
                  <h1>결과</h1>
                  <p>만든 영상과 카드뉴스를 한곳에서 다시 열고 이어서 만드세요.</p>
                </div>
                <div className="library-actions">
                  <a
                    className={styles.secondary}
                    href={clientLink('/results/autopost', navigationClientId)}
                  >
                    자동 게시
                  </a>
                  <a
                    className={styles.secondary}
                    href={clientLink('/results/tracking', navigationClientId)}
                  >
                    성과 추적
                  </a>
                  <a
                    className={styles.secondary}
                    href={
                      contentChoices(
                        clientFilter && clientFilter !== 'unassigned' ? clientFilter : undefined
                      )[1].href
                    }
                  >
                    ▶ 새 영상
                  </a>
                  <button className={styles.primary} disabled={busy} onClick={newWork}>
                    ＋ 새 콘텐츠
                  </button>
                </div>
              </div>
              <section className={[styles.panel, styles.filterBar].join(' ')}>
                <label>
                  브랜드 필터
                  <select
                    aria-label="브랜드 필터"
                    value={clientFilter}
                    onChange={e => setClientFilter(e.target.value)}
                  >
                    <option value="">모든 브랜드</option>
                    <option value="unassigned">브랜드 미지정</option>
                    {clients.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  상태 필터
                  <select
                    aria-label="상태 필터"
                    value={statusFilter}
                    onChange={e => setStatusFilter(e.target.value)}
                  >
                    <option value="">모든 상태</option>
                    {Object.entries(statusLabel).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <details className={styles.inlineFold}>
                  <summary>백업 불러오기</summary>
                  <label>
                    JSON 백업 불러오기
                    <input
                      aria-label="JSON 백업 불러오기"
                      type="file"
                      accept=".json,application/json"
                      disabled={busy}
                      onChange={e => {
                        void restore(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <p className={styles.hint}>
                    이전에 내려받은 project.json을 새 작업으로 엽니다. 기존 작업을 덮어쓰지
                    않습니다.
                  </p>
                </details>
              </section>
              {user &&
                (clientFilter && clientFilter !== 'unassigned' ? (
                  <details className={styles.fold}>
                    <summary>보관 파일·사진·자료</summary>
                    <BrandFileLibrary
                      owner={clients.find(c => c.id === clientFilter)?.access === 'owner'}
                      key={`brand-files:${user.id}:${clientFilter}`}
                      scope={{ actorId: user.id, clientId: clientFilter }}
                      blocked={busy || dirty || briefDirty}
                      titles={Object.fromEntries(
                        projects.filter(p => p.clientId === clientFilter).map(p => [p.id, p.title])
                      )}
                    />
                    <BrandSavedImages
                      key={`brand-images:${user.id}:${clientFilter}`}
                      scope={{ actorId: user.id, clientId: clientFilter }}
                      blocked={busy || dirty || briefDirty}
                    />
                    <BrandSavedMaterials
                      key={`brand-materials:${user.id}:${clientFilter}`}
                      scope={{ actorId: user.id, clientId: clientFilter }}
                      blocked={busy || dirty || briefDirty}
                    />
                  </details>
                ) : (
                  <p className={styles.hint}>
                    보관 영상·SVG·PNG 파일을 함께 찾으려면 브랜드 필터에서 브랜드를 선택해 주세요.
                  </p>
                ))}
              <div className="library-kinds" role="tablist" aria-label="결과 종류">
                {LIBRARY_KINDS.map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={libraryKind === k}
                    className={libraryKind === k ? 'active' : ''}
                    onClick={() => setLibraryKind(k)}
                  >
                    {l}
                    {k === 'video'
                      ? ` ${libraryVideos.length}`
                      : k === 'card'
                        ? ` ${projects.length}`
                        : ''}
                  </button>
                ))}
              </div>
              {projects.length === 0 && libraryVideos.length === 0 ? (
                <div className={styles.empty}>
                  <span>▤</span>
                  <h2>첫 번째 이야기를 기다리고 있어요.</h2>
                  <p>콘텐츠를 만들고 저장하면 이곳에 모입니다.</p>
                  <button
                    className={styles.secondary}
                    onClick={() => navigate(draft ? 'edit' : 'brief')}
                  >
                    카드뉴스 만들기
                  </button>
                </div>
              ) : (
                <div className={[styles.projectList, 'library-grid'].join(' ')}>
                  {libraryItems(
                    projects.filter(
                      p =>
                        (!clientFilter ||
                          (clientFilter === 'unassigned'
                            ? !p.clientId
                            : p.clientId === clientFilter)) &&
                        (!statusFilter || (p.workStatus ?? 'draft') === statusFilter)
                    ),
                    statusFilter
                      ? []
                      : libraryVideos.filter(
                          v =>
                            !clientFilter ||
                            (clientFilter === 'unassigned'
                              ? !v.clientId
                              : v.clientId === clientFilter)
                        ),
                    { kind: libraryKind, client: '', status: '' }
                  ).map(it =>
                    it.kind === 'video' ? (
                      <VideoLibraryRow
                        key={'v:' + it.id}
                        v={it}
                        clientName={
                          clients.find(c => c.id === it.clientId)?.name ?? '브랜드 미지정'
                        }
                        classes={{
                          row: styles.projectRow,
                          icon: styles.fileIcon,
                          badge: styles.draftBadge,
                          text: styles.textButton,
                        }}
                      />
                    ) : (
                      (p =>
                        p && (
                          <div key={p.id} className="library-row">
                            <button
                              disabled={busy}
                              className={styles.projectRow}
                              onClick={() => void open(p.id)}
                            >
                              <span className={[styles.fileIcon, 'library-thumb'].join(' ')}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={`/api/cora/projects/${p.id}?thumb=1&v=${p.version}`}
                                  alt=""
                                  loading="lazy"
                                  onError={e => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                                ▤
                              </span>
                              <span>
                                <b>{p.title}</b>
                                <small>
                                  {p.ownerEmail ? `팀 · ${p.ownerEmail} · ` : ''}
                                  {p.brand} · {statusLabel[p.workStatus ?? 'draft']} · {p.count}장 ·{' '}
                                  {new Date(p.updatedAt).toLocaleString('ko-KR')}
                                </small>
                              </span>
                              <span className={styles.draftBadge}>저장본 v{p.version}</span>
                              <Arrow />
                            </button>
                            {/* D87 */}
                            <button
                              type="button"
                              className={styles.textButton}
                              aria-label={`${p.title} 점검표 보기`}
                              onClick={() => void openChecklist(p.id)}
                            >
                              점검표 보기
                            </button>
                            {checkOpen?.id === p.id && (
                              <ChecklistView
                                draft={checkOpen.project}
                                version={checkOpen.project.version}
                              />
                            )}
                          </div>
                        ))(projects.find(x => x.id === it.id))
                    )
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
