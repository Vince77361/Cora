'use client';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { ContentChooser } from './content-chooser';
import { OWNER_ONLY_NOTE } from '@/lib/cora/limit-notice';
import { ContentFeedbackHistoryPanel } from './content-feedback-history';
import { useCoraNavigationScope } from './navigation-context';
import { MoneyBudgetPanel } from './money-budget-panel';
import { useEffect, useState, useRef } from 'react';
import {
  defaults,
  type ProductionSettings,
  type EditTarget,
  type MemoryScope,
} from '@/lib/cora/preparation-model';
import type { PreparationItem, Profile, Memory, PreparationRun } from '@/lib/cora/preparation';
import type { AccessibleClient, ClientInput } from '@/lib/cora/clients';
import type { Project, Draft } from '@/lib/cora/model';
import type { PreparationRecovery } from '@/lib/cora/recovery-model';
import { useDraftRecovery, RecoveryPanel } from './draft-recovery';
import { onLogout } from '@/lib/cora/logout-event';
import { PreparationVersions } from './preparation-versions';
import { studioLink, workspaceClientEntry, workspaceClientQuery } from '@/lib/cora/workspace-links';
import { preparationReadiness } from '@/lib/cora/preparation-readiness';
import { PreparationResults } from './preparation-results';
import { openPreparationSelection } from '@/lib/cora/preparation-selection';
import type { WeeklySource } from '@/lib/cora/weekly-model';
import { PreparationPhotos } from '@/features/photo-planning';
type Item = PreparationItem & { project: Project | null };
type State = {
  strategyBrief: import('@/lib/cora/strategy-model').StrategyBrief | null;
  client: AccessibleClient;
  profile: Profile;
  sources: WeeklySource[];
  items: Item[];
  memory: Memory[];
  runs: PreparationRun[];
  backlog: number;
  calls: number;
  globalCalls: number;
  globalLimit?: number;
  runningCount: number;
  automaticEnabled: boolean;
};
const statusLabels: Record<string, string> = {
  pending: '새 후보',
  selected: '선택',
  held: '보류',
  excluded: '제외',
  archived: '보관 완료',
};
const targetLabels: Record<string, string> = {
  headline: '첫 카드 제목',
  first: '첫 카드',
  body: '본문',
  caption: '캡션',
};
const blank: ClientInput = {
  name: '',
  audience: '',
  goal: '',
  voice: '',
  visualRules: '',
  pillars: '',
  avoid: '',
  accent: '#205b4a',
  ruleEvidence: '',
  changeNote: '',
};
async function api<T>(url: string, data?: unknown): Promise<T> {
  const r = await fetch(
      url,
      data
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data),
          }
        : { cache: 'no-store' }
    ),
    v = await r.json();
  if (!r.ok) throw Object.assign(new Error(v.error ?? '요청 실패'), { status: r.status });
  return v as T;
}
const brandInput = (value: ClientInput): ClientInput =>
  Object.fromEntries(
    Object.keys(blank).map(key => [
      key,
      value[key as keyof ClientInput] ?? blank[key as keyof ClientInput],
    ])
  ) as unknown as ClientInput;
const draftOnly = ({ id, version, createdAt, updatedAt, ...draft }: Project): Draft => draft;
export function PreparationWorkspace() {
  const aiOff = textAiOff(useTextAi());
  const [ready, setReady] = useState(false),
    [saveReceipt, setSaveReceipt] = useState<State | null>(null);
  const [user, setUser] = useState<{ id: string; email: string } | null>(null),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [mode, setMode] = useState('signup');
  const [clients, setClients] = useState<AccessibleClient[]>([]),
    [clientId, setClientId] = useState(''),
    [client, setClient] = useState<ClientInput>(blank),
    [clientVersion, setClientVersion] = useState(0),
    [profileVersion, setProfileVersion] = useState(0),
    [state, setState] = useState<State | null>(null),
    [settings, setSettings] = useState<ProductionSettings>({ ...defaults }),
    [taskBusy, setBusy] = useState(false),
    [classifying, setClassifying] = useState(false),
    [message, setMessage] = useState(''),
    [selected, setSelected] = useState(''),
    [editing, setEditing] = useState<Project | null>(null),
    [target, setTarget] = useState<EditTarget>('first'),
    [scope, setScope] = useState<MemoryScope>('content'),
    [note, setNote] = useState(''),
    [source, setSource] = useState({ title: '', text: '', url: '' }),
    [confirmAutomatic, setConfirmAutomatic] = useState(false);
  const loadSequence = useRef(0),
    actor = useRef(user?.id),
    pendingRestore = useRef<{ actorId: string; payload: PreparationRecovery } | null>(null);
  actor.current = user?.id;
  const busy = taskBusy || classifying;
  const current = state?.items.find(x => x.id === selected);
  const brandDirty =
    JSON.stringify(brandInput(client)) !== JSON.stringify(brandInput(state?.client ?? blank));
  const settingsDirty =
    JSON.stringify(settings) !== JSON.stringify(state?.profile.settings ?? defaults);
  const contentDirty =
    !!editing &&
    JSON.stringify(draftOnly(editing)) !==
      JSON.stringify(current?.project ? draftOnly(current.project) : null);
  const dirty = brandDirty || settingsDirty || contentDirty;
  const readiness = state
    ? preparationReadiness({
        settings: {
          ...state.profile.settings,
          material:
            state.profile.settings.material ||
            state.strategyBrief?.knowledge.map(k => k.text).join('\n') ||
            '',
        },
        sources: state.sources,
        backlog: state.backlog,
        calls: state.calls,
        globalCalls: state.globalCalls,
        globalLimit: state.globalLimit,
        running: state.runningCount > 0,
        unsaved: { brand: brandDirty, settings: settingsDirty, content: contentDirty },
      })
    : [];
  const recoveryDirty = dirty || !!note || Object.values(source).some(Boolean);
  const payload: PreparationRecovery = {
    kind: 'preparation',
    ...(clientId ? { clientId } : {}),
    brand: brandInput(client),
    brandVersion: clientVersion,
    profileVersion,
    settings,
    source,
    edit:
      editing && current
        ? {
            itemId: current.id,
            projectId: editing.id,
            version: editing.version,
            draft: draftOnly(editing),
          }
        : null,
    note,
    target,
    scope,
  };
  const recoveryKey = 'preparation:' + clientId;
  const recovery = useDraftRecovery(
    user?.id ?? null,
    payload,
    recoveryKey,
    recoveryDirty,
    !recoveryDirty
  );
  // 위 메뉴의 로그아웃(10/31): 나가기 전에 미저장 입력을 복구함에 보관한다.
  const checkpointRef = useRef(recovery.checkpoint);
  checkpointRef.current = recovery.checkpoint;
  useEffect(() => onLogout(r => r.waitFor(checkpointRef.current())), []);
  const local = useRef({ clientId, brandDirty, settingsDirty, contentDirty, selected });
  local.current = { clientId, brandDirty, settingsDirty, contentDirty, selected };
  function clearWorkspace() {
    setClassifying(false);
    setSaveReceipt(null);
    ++loadSequence.current;
    pendingRestore.current = null;
    actor.current = undefined;
    setUser(null);
    setClients([]);
    setClientId('');
    setClient(blank);
    setSettings({ ...defaults });
    setState(null);
    setEditing(null);
    setSelected('');
    setSource({ title: '', text: '', url: '' });
    setNote('');
  }
  async function request<T>(url: string, data?: Record<string, unknown>): Promise<T> {
    const expected = actor.current;
    if (!expected) throw new Error('로그인이 필요합니다.');
    const value = await api<T>(
      data
        ? url
        : url + (url.includes('?') ? '&' : '?') + 'actorId=' + encodeURIComponent(expected),
      data ? { ...data, actorId: expected } : undefined
    ).catch(e => {
      if (
        actor.current === expected &&
        e instanceof Error &&
        e.message.includes('로그인 사용자가 바뀌었습니다')
      )
        clearWorkspace();
      throw e;
    });
    if (actor.current !== expected)
      throw new Error('로그인 사용자가 바뀌었습니다. 다시 로그인해 주세요.');
    return value;
  }
  async function loadClients() {
    const v = await request<{ clients: AccessibleClient[] }>('/api/cora/clients');
    setClients(v.clients);
    return v.clients;
  }
  async function load(
    id = clientId,
    reset?: 'brand' | 'settings' | 'edit' | 'all',
    focus?: string
  ) {
    const sequence = ++loadSequence.current;
    if (!id) {
      setState(null);
      return;
    }
    const v = await request<State>(
      '/api/cora/preparation?' +
        new URLSearchParams({
          clientId: id,
          ...(focus || (reset !== 'all' && local.current.selected)
            ? { itemId: focus || local.current.selected }
            : {}),
        })
    );
    if (sequence !== loadSequence.current || local.current.clientId !== id) return;
    const l = local.current;
    setState(v);
    if (!l.settingsDirty || reset === 'settings' || reset === 'all') {
      setSettings(v.profile.settings);
      setProfileVersion(v.profile.version);
    }
    if (!l.brandDirty || reset === 'brand' || reset === 'all') {
      setClient(brandInput(v.client));
      setClientVersion(v.client.version);
    }
    if (l.selected && (!l.contentDirty || reset === 'edit' || reset === 'all'))
      setEditing(v.items.find(x => x.id === l.selected)?.project ?? null);
    return v;
  }
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      const text = e instanceof Error ? e.message : '작업 실패';
      if (text.includes('로그인 사용자가 바뀌었습니다')) clearWorkspace();
      setMessage(text);
    } finally {
      setBusy(false);
    }
  }
  function applyRestore(p: PreparationRecovery) {
    setClient(p.brand);
    setClientVersion(p.brandVersion);
    setProfileVersion(p.profileVersion);
    setSettings(p.settings);
    setSource(p.source);
    setNote(p.note);
    setTarget(p.target);
    setScope(p.scope);
    setConfirmAutomatic(false);
    const item =
      p.edit && local.current.clientId === p.clientId
        ? state?.items.find(x => x.id === p.edit!.itemId)
        : null;
    // The server has already checked membership and project/client identity. Versions stay at the checkpoint for CAS.
    if (p.edit) {
      setSelected(p.edit.itemId);
      setEditing({
        ...p.edit.draft,
        id: p.edit.projectId,
        version: p.edit.version,
        createdAt: item?.project?.createdAt ?? '',
        updatedAt: item?.project?.updatedAt ?? '',
      });
    } else {
      setSelected('');
      setEditing(null);
    }
    recovery.attach('preparation:' + (p.clientId ?? ''));
    setMessage(
      '자동 제작 입력을 복구했습니다. 저장본 버전과 비교한 뒤 각 영역을 저장해 주세요. 자동 호출 동의는 다시 확인합니다.'
    );
  }
  useEffect(() => {
    void api<{ user: { id: string; email: string } | null }>('/api/cora/session')
      .then(v => {
        actor.current = v.user?.id;
        setUser(v.user);
        if (v.user)
          void loadClients()
            .then(list => {
              const entry = workspaceClientEntry(list, window.location.search);
              setClientId(entry.clientId);
              if (entry.message) setMessage(entry.message);
            })
            .catch(e => setMessage(e.message));
      })
      .catch(e => setMessage(e.message))
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    setState(null);
    setClient(blank);
    setSettings({ ...defaults });
    setClientVersion(0);
    setProfileVersion(0);
    setSelected('');
    setEditing(null);
    setSource({ title: '', text: '', url: '' });
    setNote('');
    setConfirmAutomatic(false);
    let active = true;
    void load(clientId, 'all', pendingRestore.current?.payload.edit?.itemId)
      .then(() => {
        if (active && pendingRestore.current) {
          const saved = pendingRestore.current;
          pendingRestore.current = null;
          if (saved.actorId === actor.current) applyRestore(saved.payload);
        }
      })
      .catch(e => {
        if (active) setMessage(e.message);
      });
    return () => {
      active = false;
      ++loadSequence.current;
    };
  }, [clientId, user?.id]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (recoveryDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [recoveryDirty]);
  // Becoming clean by opening/reloading a stored version is not an official save.
  useEffect(() => {
    if (!saveReceipt) return;
    setSaveReceipt(null);
    if (saveReceipt === state && !recoveryDirty)
      void recovery.saved(JSON.stringify(payload)).catch(e => setMessage(e.message));
  }, [saveReceipt, state, recoveryDirty, JSON.stringify(payload)]);
  async function moveClient(id: string) {
    if (recoveryDirty && !window.confirm('미저장 변경은 복구함에 보관하고 브랜드를 바꿀까요?'))
      return;
    await recovery.checkpoint();
    setClientId(id);
  }
  async function restore(id: string) {
    await recovery.checkpoint();
    const p = await recovery.load(id);
    if (p.kind !== 'preparation') throw new Error('이 초안은 디자인 작업실에서 복구해 주세요.');
    if ((p.clientId ?? '') !== clientId) {
      pendingRestore.current = { actorId: actor.current ?? '', payload: p };
      setClientId(p.clientId ?? '');
    } else {
      if (p.edit) await load(clientId, undefined, p.edit.itemId);
      applyRestore(p);
    }
  }
  async function go(url: string) {
    await recovery.checkpoint();
    window.location.assign(url);
  }
  useEffect(() => {
    if (!clientId || state?.client.id !== clientId) return;
    const query = workspaceClientQuery(window.location.search, clientId);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + '?' + query + window.location.hash
    );
  }, [clientId, state?.client.id]);
  useCoraNavigationScope({
    clientId: user ? clientId : null,
    name:
      (state?.client.id === clientId
        ? state.client.name
        : clients.find(c => c.id === clientId)?.name) ?? '',
    section: 'content',
    blocked: busy,
  });
  const owner = !clientId || state?.client.access === 'owner';
  const field = (key: keyof ClientInput, label: string, multiline = false) => (
    <label className="grid gap-1 text-sm" key={key}>
      {label}
      {multiline ? (
        <textarea
          aria-label={label}
          value={String(client[key] ?? '')}
          onChange={e => setClient({ ...client, [key]: e.target.value })}
          disabled={!owner || busy}
        />
      ) : (
        <input
          aria-label={label}
          value={String(client[key] ?? '')}
          onChange={e => setClient({ ...client, [key]: e.target.value })}
          disabled={!owner || busy}
        />
      )}
    </label>
  );
  const operation = async (data: Record<string, unknown>) => {
    const action = data.action;
    if (action === 'classify') {
      if (dirty) throw new Error('다른 미저장 입력을 먼저 저장해 주세요.');
    } else await recovery.checkpoint();
    try {
      await request('/api/cora/preparation', { ...data, clientId });
    } catch (e) {
      if (action === 'edit' && e instanceof Error && 'status' in e && e.status === 409) {
        try {
          await load(clientId, undefined, String(data.itemId));
        } catch {
          /* Preserve the original error and unsaved input if the latest read also fails. */
        }
      }
      throw e;
    }
    const saved = await load(
      clientId,
      action === 'settings' || action === 'pause'
        ? 'settings'
        : action === 'edit' || action === 'revise'
          ? 'edit'
          : undefined
    );
    if (
      saved &&
      ['settings', 'pause', 'edit', 'revise', 'feedback', 'source'].includes(String(action))
    )
      setSaveReceipt(saved);
  };
  const choose = (item: Item) =>
    void act(async () => {
      if (
        contentDirty &&
        !window.confirm('편집 중인 내용은 복구함에 보관하고 다른 콘텐츠를 열까요?')
      )
        return;
      const expectedActor = actor.current,
        expectedClient = clientId;
      await openPreparationSelection<Item>({
        itemId: item.id,
        checkpoint: recovery.checkpoint,
        read: () => load(expectedClient, undefined, item.id),
        isCurrent: () =>
          actor.current === expectedActor && local.current.clientId === expectedClient,
        apply: fresh => {
          setSelected(fresh.id);
          setEditing(fresh.project);
          setNote('');
          setScope('content');
          setMessage('현재 저장된 콘텐츠를 불러왔습니다.');
        },
      });
    });
  return (
    <main className="prep mx-auto max-w-7xl px-5 py-8">
      <style>{`.prep{color:#14271f;background:#f5f8f6;color-scheme:light}.prep input,.prep textarea,.prep select{border:1px solid #cad5d0;border-radius:8px;padding:9px;background:white;min-width:0;color:#14271f}.prep textarea{min-height:85px}.prep button{border:1px solid #b9cec4;border-radius:8px;padding:8px 13px;background:white;color:#14271f}.prep button.primary{background:#205b4a;color:white}.prep button:disabled{opacity:.45;cursor:not-allowed}.prep section{background:white;border:1px solid #dbe4df;border-radius:14px;padding:20px}.prep h2{font-size:19px;font-weight:700;margin-bottom:12px}.prep label{color:#243e32}.prep a{text-decoration:underline}`}</style>
      <header className="mb-6">
        <h1 className="text-3xl font-bold">만들기</h1>
        <p className="mt-3 text-slate-600">
          브랜드 자료를 넣으면 카드뉴스와 캡션 초안이 만들어져요. 마음에 드는 초안을 골라
          다듬으세요.
        </p>
      </header>
      <ContentChooser clientId={clientId} />
      {/* D133 */}
      {!owner && (
        <p className="notice" role="note">
          {OWNER_ONLY_NOTE.preparation}
        </p>
      )}
      <p role="status" className="mb-4 min-h-6 text-emerald-800">
        {classifying
          ? '결과 분류를 편집 중입니다. 저장하거나 취소한 뒤 다른 작업을 이어가세요.'
          : busy
            ? '작업 중입니다. 생성 응답을 기다리는 동안 같은 요청을 다시 보내지 않습니다.'
            : message}
      </p>
      {!user ? (
        <section className="grid max-w-md gap-4">
          <h2>{mode === 'signup' ? 'Cora 계정 만들기' : 'Cora에 로그인'}</h2>
          <p>
            미리 발급된 계정은 없습니다. 처음이면 본인 이메일과 새 비밀번호(10~128자)로 계정을
            만드세요. GitHub·Google·SNS 계정과 별개이며 이 실행 서버에 작업이 저장됩니다.
          </p>
          <label>
            이메일
            <input
              className="w-full"
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>
          <label>
            비밀번호
            <input
              className="w-full"
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>
          <select
            aria-label="가입 또는 로그인"
            value={mode}
            onChange={e => setMode(e.target.value)}
          >
            <option value="login">로그인</option>
            <option value="signup">새 계정 만들기</option>
          </select>
          <button
            className="primary"
            disabled={busy || !ready}
            onClick={() =>
              act(async () => {
                const v = await api<{ user: { id: string; email: string } }>('/api/cora/session', {
                  email,
                  password,
                  mode,
                });
                actor.current = v.user.id;
                setUser(v.user);
                setPassword('');
                const list = await loadClients();
                const entry = workspaceClientEntry(list, window.location.search);
                setClientId(entry.clientId);
                if (entry.message) setMessage(entry.message);
              })
            }
          >
            {mode === 'signup' ? '계정 만들고 시작' : '로그인'}
          </button>
        </section>
      ) : (
        <>
          <details className="mb-4 prep-utility">
            <summary>내 계정 비용 예약 기록</summary>
            <MoneyBudgetPanel key={user.id} actorId={user.id} onIdentityLost={clearWorkspace} />
          </details>
          <div className="mb-5 flex flex-wrap items-center gap-3 prep-toolbar">
            <label className="prep-brand">
              브랜드
              <select
                aria-label="브랜드 선택"
                value={clientId}
                disabled={busy}
                onChange={e => void act(() => moveClient(e.target.value))}
              >
                <option value="">새 브랜드</option>
                {clients.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.access === 'editor' ? ' · 공유' : ''}
                  </option>
                ))}
              </select>
            </label>
            <button
              disabled={busy || dirty}
              onClick={() =>
                act(async () => {
                  await loadClients();
                  await load();
                  setMessage('최신 결과를 불러왔습니다.');
                })
              }
            >
              결과 새로고침
            </button>
            <button disabled={busy} onClick={() => act(() => go(studioLink({ clientId })))}>
              카드뉴스 편집으로
            </button>
          </div>
          {state?.strategyBrief && (
            <section className="mb-5">
              <h2>확정 운영 브리프 v{state.strategyBrief.version}</h2>
              <p>{state.strategyBrief.answers.promise}</p>
              <p className="text-sm">
                독자: {state.strategyBrief.answers.audience} · 목표:{' '}
                {state.strategyBrief.answers.goal}
              </p>
              <a href={'/workspace?clientId=' + clientId}>운영 방향·사실 자료 수정</a>
            </section>
          )}
          <details className="mb-4 prep-utility" open={!!recovery.problem}>
            <summary>
              복구함{recovery.drafts.length ? ` · ${recovery.drafts.length}개` : ''}
            </summary>
            <RecoveryPanel
              recovery={recovery}
              busy={busy}
              kinds={['preparation']}
              onRestore={id => void act(() => restore(id))}
            />
          </details>
          {state && (
            <details className="prep-utility">
              <summary className="cursor-pointer text-sm">다른 제작 도구·계정 설정</summary>
              <nav aria-label="브랜드 작업" className="my-5 flex flex-wrap gap-2">
                {[
                  ['workbench', '소재 탐색'],
                  ['weekly', '주간 계획'],
                  ['ads', '브랜드 광고'],
                  ['performance', '계정 진단·성과'],
                  ['connections', 'SNS 계정 연결'],
                  ['reviews', '검토·승인'],
                  ['publications', '게시·예약'],
                  ['assets', '템플릿·로고'],
                  ['team', '팀 권한'],
                  ['library', '콘텐츠 보관함'],
                  ['settings', '백업·운영 설정'],
                ].map(([view, label]) => (
                  <button
                    key={view}
                    disabled={busy}
                    onClick={() => act(() => go(studioLink({ clientId, view })))}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            </details>
          )}
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="grid gap-5 lg:order-2">
              <section>
                <h2>{clientId ? '브랜드 규칙' : '1. 브랜드 이름부터 시작하세요'}</h2>
                {!clientId && (
                  <p className="mb-3 text-sm">
                    상세 규칙은 나중에 입력할 수 있습니다. 다음에는 독자·목표와 사실 자료를
                    정합니다.
                  </p>
                )}
                <div className="grid gap-3">
                  {field('name', '브랜드 이름')}
                  <details open={brandDirty && !!clientId}>
                    <summary>
                      독자·말투·시각 규칙 {brandDirty && clientId ? '· 미저장 변경' : ''}
                    </summary>
                    {field('audience', '주요 독자')}
                    {field('goal', '콘텐츠 목표')}
                    {field('voice', '말투', true)}
                    {field('pillars', '주제·컨셉', true)}
                    {field('visualRules', '시각 규칙', true)}
                    {field('avoid', '피할 표현 · 한 줄에 하나', true)}
                    {field('accent', '브랜드 색상')}
                    {field('ruleEvidence', '브랜드 규칙의 근거', true)}
                    {field('changeNote', '이번 규칙 변경 이유', true)}
                  </details>
                  <button
                    className={brandDirty ? 'primary' : ''}
                    disabled={busy || !owner || !client.name.trim()}
                    onClick={() =>
                      act(async () => {
                        await recovery.checkpoint();
                        const v = await request<{ client: AccessibleClient }>('/api/cora/clients', {
                          ...client,
                          ...(clientId ? { id: clientId, version: clientVersion } : {}),
                        });
                        await loadClients();
                        if (clientId === v.client.id) {
                          const saved = await load(clientId, 'brand');
                          if (saved) setSaveReceipt(saved);
                        } else setClientId(v.client.id);
                        setMessage('브랜드 규칙을 저장했습니다.');
                      })
                    }
                  >
                    {clientId ? '브랜드 규칙 저장' : '브랜드 등록'}
                  </button>
                </div>
              </section>
              {state && (
                <>
                  <section>
                    <h2>다음 초안 준비</h2>
                    <p className="mb-3 text-sm">
                      초안은 저장 후 문안·디자인을 수정하고 검토합니다. 이 버튼으로 게시되지는
                      않습니다.
                    </p>
                    <div className="grid gap-3">
                      <label className="grid gap-1">
                        확인 가능한 사실 자료
                        <textarea
                          aria-label="확인 가능한 사실 자료"
                          value={settings.material}
                          disabled={busy || !owner}
                          onChange={e => {
                            setSettings({ ...settings, material: e.target.value });
                          }}
                          placeholder="제품 조건, 교육 내용 등 사실을 입력하세요."
                        />
                      </label>
                      {state.sources.length > 0 && (
                        <fieldset>
                          <legend>함께 사용할 저장 소재</legend>
                          {state.sources.map(src => (
                            <label key={src.id} className="flex gap-2 text-sm">
                              <input
                                type="checkbox"
                                disabled={!owner || busy}
                                checked={settings.sourceIds.includes(src.id)}
                                onChange={e => {
                                  setSettings({
                                    ...settings,
                                    sourceIds: e.target.checked
                                      ? [...settings.sourceIds, src.id]
                                      : settings.sourceIds.filter(x => x !== src.id),
                                  });
                                }}
                              />
                              {src.title}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      <details open={settingsDirty}>
                        <summary>
                          분량·반복 준비 설정 {settingsDirty ? '· 미저장 변경' : ''}
                        </summary>
                        {(
                          [
                            ['count', '한 묶음 콘텐츠 수', 1, 3],
                            ['slideCount', '콘텐츠당 카드 수', 2, 8],
                            ['dailyCallLimit', '하루 준비·부분수정 호출 한도', 1, 10],
                            ['maxBacklog', '결과함 재고 한도', 1, 100],
                          ] as const
                        ).map(([key, label, min, max]) => (
                          <label className="grid gap-1 text-sm" key={key}>
                            {label}
                            <input
                              type="number"
                              min={min}
                              max={max}
                              disabled={busy || !owner}
                              value={settings[key]}
                              onChange={e => {
                                setSettings({ ...settings, [key]: Number(e.target.value) });
                              }}
                            />
                          </label>
                        ))}
                        <label className="grid gap-1">
                          반복 준비 주기
                          <select
                            aria-label="반복 준비 주기"
                            disabled={!owner || busy}
                            value={settings.cadence}
                            onChange={e => {
                              setSettings({
                                ...settings,
                                cadence: e.target.value as ProductionSettings['cadence'],
                              });
                            }}
                          >
                            <option value="daily">매일</option>
                            <option value="weekly">매주</option>
                          </select>
                        </label>
                        <label className="flex gap-2">
                          <input
                            type="checkbox"
                            disabled={!owner || busy}
                            checked={settings.enabled}
                            onChange={e => {
                              setSettings({ ...settings, enabled: e.target.checked });
                            }}
                          />
                          자동 준비 사용
                        </label>
                        {settings.enabled && !state.profile.settings.enabled && (
                          <label className="flex gap-2">
                            <input
                              type="checkbox"
                              checked={confirmAutomatic}
                              onChange={e => setConfirmAutomatic(e.target.checked)}
                            />
                            설정한 한도 안의 자동 호출에 동의합니다.
                          </label>
                        )}
                        <p className="text-xs text-slate-600">
                          이 한도는 AI 기획 제안·자동 준비·부분 수정의 호출 예약에 적용됩니다.
                          실패한 예약도 포함합니다. 실제 원화 비용은 확인되지 않았으며 금액 한도가
                          아닙니다. 자동 게이트:{' '}
                          {state.automaticEnabled
                            ? '서버 실행 가능'
                            : '서버에서 꺼짐 · 수동 준비 가능'}
                        </p>
                        <button
                          disabled={busy || !owner}
                          onClick={() =>
                            act(async () => {
                              await operation({
                                action: 'settings',
                                settings,
                                version: profileVersion,
                                confirmAutomatic,
                              });
                              setMessage('제작 설정을 저장했습니다.');
                            })
                          }
                        >
                          제작 설정 저장
                        </button>
                      </details>
                      <div
                        aria-label="다음 묶음 준비 상태"
                        className="rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-sm"
                      >
                        {readiness.length ? (
                          <>
                            <b>먼저 확인할 것</b>
                            <ul className="mt-2 list-disc space-y-1 pl-4">
                              {readiness.map(reason => (
                                <li key={reason}>{reason}</li>
                              ))}
                            </ul>
                          </>
                        ) : (
                          <p>
                            카드뉴스 {state.profile.settings.count}개 · 각{' '}
                            {state.profile.settings.slideCount}장과 캡션을 준비합니다. 모델 호출
                            예약 1회를 사용합니다.
                          </p>
                        )}
                        <p className="mt-2 text-xs">
                          추천은 AI의 편집 제안입니다. 성장 점수나 검증된 성과 예측이 아닙니다.
                        </p>
                      </div>
                      <button
                        className="primary"
                        disabled={busy || readiness.length > 0}
                        onClick={() =>
                          act(async () => {
                            await operation({
                              action: 'generate',
                              requestKey: crypto.randomUUID(),
                            });
                            setMessage('카드뉴스와 캡션 묶음을 결과함에 저장했습니다.');
                          })
                        }
                      >
                        다음 초안 묶음 준비
                      </button>
                      <button
                        disabled={busy || !owner}
                        onClick={() =>
                          act(async () => {
                            await operation({ action: 'pause' });
                            setMessage(
                              '다음 자동 제작을 중지했습니다. 진행 중인 호출은 취소할 수 없으며 변경된 설정으로 응답을 적용하지 않습니다.'
                            );
                          })
                        }
                      >
                        자동 준비 중지
                      </button>
                      <p className="text-xs">
                        재고 {state.backlog}/{state.profile.settings.maxBacklog} · 호출{' '}
                        {state.calls}/{state.profile.settings.dailyCallLimit} · 계정 전체{' '}
                        {state.globalCalls}/{state.globalLimit ?? 10}
                      </p>
                    </div>
                  </section>
                  <details className="rounded-xl border bg-white p-5">
                    <summary>새 소재 보관하기</summary>
                    <div className="mt-3 grid gap-3">
                      {(['title', 'text', 'url'] as const).map(key => (
                        <label className="grid gap-1" key={key}>
                          {
                            { title: '자료 이름', text: '원문 사실 자료', url: '출처 HTTPS 링크' }[
                              key
                            ]
                          }
                          <textarea
                            aria-label={
                              {
                                title: '자료 이름',
                                text: '원문 사실 자료',
                                url: '출처 HTTPS 링크',
                              }[key]
                            }
                            value={source[key]}
                            onChange={e => setSource({ ...source, [key]: e.target.value })}
                          />
                        </label>
                      ))}
                      <button
                        disabled={busy}
                        onClick={() =>
                          act(async () => {
                            await operation({ action: 'source', source });
                            setSource({ title: '', text: '', url: '' });
                            setMessage('자료를 보관했습니다. 제작 설정에서 선택해 주세요.');
                          })
                        }
                      >
                        자료 저장
                      </button>
                    </div>
                  </details>
                </>
              )}
            </div>
            <div className="grid gap-5 lg:order-1">
              {!state ? (
                <section>
                  <h2>
                    {clientId
                      ? '브랜드 자료를 불러오고 있습니다'
                      : '브랜드 이해 → 기획 → 초안 → 검토'}
                  </h2>
                  <p>
                    이름을 등록하면 홈에서 독자·목표와 원문 자료를 정할 수 있습니다. 기획한 콘텐츠의
                    초안과 수정 결과는 이곳에 모입니다.
                  </p>
                  <a
                    href={
                      '/workspace?' +
                      new URLSearchParams(
                        clientId ? { clientId, tab: 'concept' } : { newClient: '1' }
                      )
                    }
                  >
                    브랜드와 목표부터 시작하기 →
                  </a>
                </section>
              ) : (
                <>
                  <section>
                    <h2>기획에서 초안으로 이어가기</h2>
                    <p className="mb-2 text-sm">
                      만들 주제·구성·출처를 기획에서 선택하세요. 선택 기획 제작과 반복 묶음 준비는
                      각각의 조건을 확인합니다.
                    </p>
                    <a href={'/workspace?' + new URLSearchParams({ clientId, tab: 'campaign' })}>
                      콘텐츠 기획 선택하기 →
                    </a>
                  </section>
                  <PreparationResults
                    key={user.id + ':' + clientId}
                    actorId={user.id}
                    clientId={clientId}
                    brandName={state.client.name}
                    busy={taskBusy}
                    dirty={dirty}
                    selected={selected}
                    refreshKey={state.items
                      .map(i => i.id + ':' + i.version + ':' + i.status + ':' + i.project?.version)
                      .join('|')}
                    onEditingChange={setClassifying}
                    onClassify={async (item, organization) => {
                      await operation({
                        action: 'classify',
                        itemId: item.id,
                        version: item.version,
                        organization,
                      });
                      setMessage('폴더·태그 분류를 저장했습니다.');
                    }}
                    onChoose={choose}
                    onDecide={(item, status) =>
                      void act(async () => {
                        await operation({
                          action: 'decide',
                          itemId: item.id,
                          version: item.version,
                          status,
                        });
                        setMessage(statusLabels[status] + ' 상태로 저장했습니다.');
                      })
                    }
                  />
                  {editing && current?.project && (
                    <PreparationPhotos
                      key={user.id + ':' + clientId + ':' + current.id}
                      actorId={user.id}
                      clientId={clientId}
                      owner={owner}
                      project={current.project}
                      itemId={current.id}
                      dirty={dirty || busy}
                      onApplied={() => load(clientId)}
                    />
                  )}
                  {editing && current && (
                    <section>
                      <h2>선택한 콘텐츠 편집</h2>
                      <div className="mb-3 flex flex-wrap gap-2">
                        <button
                          disabled={busy || contentDirty}
                          onClick={() =>
                            act(() => go(studioLink({ clientId, projectId: editing.id })))
                          }
                        >
                          이 콘텐츠 디자인·검토·PNG 출력
                        </button>
                        <span className="text-sm">
                          텍스트 수정본을 저장하면 같은 콘텐츠를 바로 이어서 편집합니다.
                        </span>
                      </div>
                      <p className="mb-4 text-sm">
                        편집 기준 버전 {editing.version} · 현재 저장 버전{' '}
                        {current.project?.version ?? '확인 필요'} ·{' '}
                        {editing.workStatus === 'ready'
                          ? '내 검토 완료'
                          : editing.workStatus === 'review'
                            ? '검토 필요'
                            : '작성 중'}
                      </p>
                      {current.project && editing.version !== current.project.version && (
                        <div
                          role="status"
                          className="mb-4 rounded-lg border border-amber-300 bg-amber-50 p-3"
                        >
                          <p>
                            저장본이 바뀌었습니다. 복구·편집 입력은 기준 v{editing.version}이며 현재
                            저장본은 v{current.project.version}입니다. 기존 입력을 그대로 새 버전에
                            덮어쓰지 않습니다. 아래 수정 이력에서 내용을 비교하거나 현재 저장본부터
                            다시 편집하세요.
                          </p>
                          <button
                            className="mt-2"
                            disabled={busy}
                            onClick={() =>
                              act(async () => {
                                await recovery.checkpoint();
                                await load(clientId, 'edit', current.id);
                                setMessage(
                                  '미저장 입력은 서버 복구함에 남겨 두고 현재 저장본을 불러왔습니다. 복구함에서 이전 입력을 다시 확인할 수 있습니다.'
                                );
                              })
                            }
                          >
                            현재 저장본으로 편집 다시 시작
                          </button>
                        </div>
                      )}
                      <label className="grid gap-1">
                        콘텐츠 제목
                        <input
                          aria-label="콘텐츠 제목"
                          value={editing.idea}
                          disabled={busy}
                          onChange={e => {
                            setEditing({ ...editing, idea: e.target.value });
                          }}
                        />
                      </label>
                      <div className="my-4 grid gap-4 sm:grid-cols-2">
                        {editing.slides.map((slide, i) => (
                          <div className="grid gap-2 rounded-lg border p-4" key={slide.id}>
                            <b>카드 {i + 1}</b>
                            <label className="grid gap-1 text-sm">
                              카드 {i + 1} 제목
                              <input
                                aria-label={'카드 ' + (i + 1) + ' 제목'}
                                value={slide.headline}
                                disabled={busy}
                                onChange={e => {
                                  setEditing({
                                    ...editing,
                                    slides: editing.slides.map((s, j) =>
                                      j === i ? { ...s, headline: e.target.value } : s
                                    ),
                                  });
                                }}
                              />
                            </label>
                            <label className="grid gap-1 text-sm">
                              카드 {i + 1} 본문
                              <textarea
                                aria-label={'카드 ' + (i + 1) + ' 본문'}
                                value={slide.body}
                                disabled={busy}
                                onChange={e => {
                                  setEditing({
                                    ...editing,
                                    slides: editing.slides.map((s, j) =>
                                      j === i ? { ...s, body: e.target.value } : s
                                    ),
                                  });
                                }}
                              />
                            </label>
                          </div>
                        ))}
                      </div>
                      <label className="grid gap-1">
                        게시 캡션
                        <textarea
                          aria-label="게시 캡션"
                          value={editing.caption}
                          disabled={busy}
                          onChange={e => {
                            setEditing({ ...editing, caption: e.target.value });
                          }}
                        />
                      </label>
                      <button
                        className="mt-3"
                        disabled={busy}
                        onClick={() =>
                          act(async () => {
                            await operation({
                              action: 'edit',
                              itemId: current.id,
                              version: editing.version,
                              patch: {
                                idea: editing.idea,
                                slides: editing.slides.map(({ id, headline, body }) => ({
                                  id,
                                  headline,
                                  body,
                                })),
                                caption: editing.caption,
                              },
                            });
                            setMessage(
                              '수정본을 저장했습니다. 기존 승인 상태는 다시 초안이 됩니다.'
                            );
                          })
                        }
                      >
                        직접 편집 저장
                      </button>
                      <PreparationVersions
                        projectId={editing.id}
                        currentVersion={current.project?.version ?? editing.version}
                        current={draftOnly(editing)}
                        actorId={user.id}
                        busy={busy}
                        onRestore={(draft, version) =>
                          void act(async () => {
                            await recovery.checkpoint();
                            setEditing({ ...editing, ...draft, version });
                            setMessage(
                              '이전 내용을 편집 초안으로 불러왔습니다. 직접 편집 저장 시 새 버전이 생깁니다.'
                            );
                          })
                        }
                      />
                      <h2 className="mt-6">수정 요청과 피드백</h2>
                      <div className="grid gap-3">
                        <label className="grid gap-1">
                          수정 대상
                          <select
                            aria-label="수정 대상"
                            value={target}
                            disabled={busy}
                            onChange={e => setTarget(e.target.value as EditTarget)}
                          >
                            <option value="headline">첫 카드 제목만</option>
                            <option value="first">첫 카드 제목·본문</option>
                            <option value="body">첫 카드를 제외한 본문만</option>
                            <option value="caption">캡션만</option>
                          </select>
                        </label>
                        <label className="grid gap-1">
                          피드백 적용 범위
                          <select
                            aria-label="피드백 적용 범위"
                            value={scope}
                            disabled={busy}
                            onChange={e => setScope(e.target.value as MemoryScope)}
                          >
                            <option value="content">이번 콘텐츠만</option>
                            {owner && <option value="brand">이 브랜드의 다음 제작에도</option>}
                          </select>
                        </label>
                        <label className="grid gap-1">
                          고칠 이유와 원하는 결과
                          <textarea
                            aria-label="고칠 이유와 원하는 결과"
                            value={note}
                            disabled={busy}
                            onChange={e => setNote(e.target.value)}
                            placeholder="예: 첫 카드 제목이 너무 추상적입니다. 독자가 얻는 실무 결과를 보여 주세요."
                          />
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            className="primary"
                            disabled={busy || dirty || !note.trim() || !!aiOff}
                            title={aiOff ?? undefined}
                            onClick={() =>
                              act(async () => {
                                await operation({
                                  action: 'revise',
                                  requestKey: crypto.randomUUID(),
                                  itemId: current.id,
                                  version: editing.version,
                                  target,
                                  scope,
                                  note,
                                });
                                setNote('');
                                setMessage('지정한 부분만 수정하고 피드백을 기록했습니다.');
                              })
                            }
                          >
                            이 부분만 AI로 수정
                          </button>
                          {aiOff && (
                            <p role="note" className="text-sm">
                              {aiOff}
                            </p>
                          )}
                          <button
                            disabled={busy || dirty || !note.trim()}
                            onClick={() =>
                              act(async () => {
                                await operation({
                                  action: 'feedback',
                                  itemId: current.id,
                                  version: editing.version,
                                  target,
                                  scope,
                                  note,
                                });
                                setNote('');
                                setMessage('피드백을 저장했습니다. 내용 수정은 별도로 실행합니다.');
                              })
                            }
                          >
                            {scope === 'brand' ? '브랜드 기억 저장' : '수정 의견 저장'}
                          </button>
                          <button
                            disabled={busy}
                            onClick={() => {
                              const { id, version, createdAt, updatedAt, ...draft } = editing;
                              const file = new Blob([JSON.stringify(draft, null, 2)], {
                                  type: 'application/json',
                                }),
                                url = URL.createObjectURL(file),
                                a = document.createElement('a');
                              a.href = url;
                              a.download = 'cora-' + id + '.json';
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                          >
                            초안 JSON 내보내기
                          </button>
                        </div>
                        <p className="text-xs text-slate-600">
                          고객 승인·이미지 출력은 기존 제작·검토 작업실에서 진행합니다. 자동 준비는
                          공개 게시하지 않습니다.
                        </p>
                      </div>
                      <ContentFeedbackHistoryPanel
                        key={user.id + ':' + clientId + ':' + editing.id + ':' + editing.version}
                        clientId={clientId}
                        projectId={editing.id}
                        disabled={busy || dirty}
                        request={request}
                      />
                    </section>
                  )}
                  <section>
                    <h2>다음 제작에 적용할 브랜드 기억</h2>
                    <p className="mb-3 text-sm">
                      현재 브랜드 규칙이 우선합니다. 이번 콘텐츠만의 수정은 다른 후보에 전파하지
                      않습니다.
                    </p>
                    {state.memory
                      .filter(m => m.scope === 'brand' && m.active)
                      .map(m => (
                        <div
                          className="mb-2 flex items-center justify-between gap-3 rounded-lg border p-3"
                          key={m.id}
                        >
                          <span>
                            {targetLabels[m.target] ?? m.target} · {m.note}
                          </span>
                          {owner && (
                            <button
                              disabled={busy || dirty}
                              onClick={() =>
                                act(async () => {
                                  await operation({ action: 'forget', memoryId: m.id });
                                  setMessage('다음 제작의 브랜드 기억에서 해제했습니다.');
                                })
                              }
                            >
                              기억 해제
                            </button>
                          )}
                        </div>
                      ))}
                    <p className="mt-4">
                      <a
                        href={'/workspace?' + new URLSearchParams({ clientId, tab: 'executions' })}
                      >
                        실행 기록·실패 상태와 원래 기획 확인 →
                      </a>
                    </p>
                  </section>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
