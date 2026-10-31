'use client';
import { DiscoverPanel } from '@/features/discovery';
import { useTextAi, textAiOff } from '@/hooks/use-text-ai';
import { FirstUseGuide } from './first-use-guide';
import { AccountSnapshotForm } from './account-snapshot-form';
import { BrandChannels } from '@/features/brand-channels';
import { noClientHeading } from '@/lib/cora/navigation-model';
import { QuestionCard } from './question-card';
import { conceptPages, conceptInitial, applyConceptAnswers } from '@/lib/cora/concept-questions';
import { Note } from './note';
import { applyPostTopicNotes } from '@/lib/cora/post-topic-notes';
import { InstagramSnapshotImport } from './instagram-snapshot';
import { AccountSupport } from './account-support';

import { useCoraNavigationScope } from './navigation-context';
import { MoneyBudgetPanel } from './money-budget-panel';
import { useEffect, useRef, useState } from 'react';
import type { AccessibleClient } from '@/lib/cora/clients';
import { AccountDiagnosis } from './account-diagnosis';
import { ReportsPanel } from '@/features/analytics-reports';
import { SnapshotTopics } from './snapshot-topics';
import {
  platforms,
  type Platform,
  questions,
  emptyStrategy,
  validateSnapshot,
  type StrategyDraft,
  type StrategyProfile,
  type StrategyBrief,
  type Proposal,
  diagnose,
  comparePeers,
} from '@/lib/cora/strategy-model';
import {
  validateStrategyRecovery,
  hasRecoveryChanges,
  recoveryRestoreVersion,
  recoveryFingerprint,
  type StrategyRecovery,
} from '@/lib/cora/strategy-recovery-model';
import { StrategyChat } from './strategy-chat';
import { BrandReviewPanel } from './brand-review';
import { SourceImport } from './source-import';
import { sourceOriginLabel } from '@/lib/cora/source-preview';
import { CampaignPlanner } from './campaign-planner';
import { WorkflowHistory } from './workflow-history';
import { HomeContent } from './home-content';
import { HomeGallery } from './home-gallery';
import { strategyNext } from '@/lib/cora/strategy-next';
import { StrategyNextPanel } from './strategy-next-panel';
import { studioLink, workspaceClientEntry, workspaceClientQuery } from '@/lib/cora/workspace-links';
type State = {
  client: AccessibleClient;
  profile: StrategyProfile;
  briefs: StrategyBrief[];
  proposal: Proposal | null;
  diagnosis: ReturnType<typeof diagnose> | null;
  comparison: ReturnType<typeof comparePeers> | null;
};
const tabs = [
  ['overview', '홈'],
  ['account', '계정과 진단'],
  ['reports', '성과 보고서'],
  ['concept', '컨셉·목표 대화'],
  ['knowledge', '브랜드 지식'],
  ['brief', '확정 방향'],
  ['campaign', '콘텐츠 기획'],
  ['discover', '참고 콘텐츠 찾기'],
  ['executions', '실행 기록'],
] as const;
const channelNames: Record<Platform, string> = {
  instagram: 'Instagram',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};
const channelText = (v: { channels?: Platform[] }) =>
  v.channels === undefined
    ? '제작 채널 미지정'
    : v.channels.length
      ? '선택 채널: ' + v.channels.map(c => channelNames[c]).join(' · ')
      : '선택 채널 없음';
const number = (v: number | null | undefined) =>
  v == null ? '자료 없음' : v.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
async function api<T>(url: string, value?: unknown) {
  const r = await fetch(
      url,
      value
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(value),
          }
        : { cache: 'no-store' }
    ),
    v = await r.json();
  if (!r.ok) throw new Error(v.error ?? '요청 실패');
  return v as T;
}
export function StrategyWorkspace() {
  const aiOff = textAiOff(useTextAi());
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [clearedMaterial, setClearedMaterial] = useState<{
    clientId: string;
    material: StrategyRecovery['material'];
  } | null>(null);
  const [user, setUser] = useState<{ id: string; email: string } | null>(null),
    [ready, setReady] = useState(false),
    [clients, setClients] = useState<AccessibleClient[]>([]),
    [conceptBubble, setConceptBubble] = useState(''),
    [clientId, setClientId] = useState(''),
    [state, setState] = useState<State | null>(null),
    [draft, setDraft] = useState<StrategyDraft>(emptyStrategy()),
    [baseVersion, setBaseVersion] = useState(0),
    [tab, setTab] = useState('overview'),
    [step, setStep] = useState(0),
    [answer, setAnswer] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [signup, setSignup] = useState(true),
    [brandName, setBrandName] = useState(''),
    [recovery, setRecovery] = useState<StrategyRecovery | null>(null),
    [recoverySource, setRecoverySource] = useState(''),
    [checkpointVersion, setCheckpointVersion] = useState(0),
    [recoveryStatus, setRecoveryStatus] = useState(''),
    [material, setMaterial] = useState<StrategyRecovery['material']>({
      title: '',
      text: '',
      url: '',
    }),
    [snapshotText, setSnapshotText] = useState(''),
    [proposalDraft, setProposalDraft] = useState<Proposal | null>(null);
  const actor = useRef<string | undefined>(undefined),
    scope = useRef(''),
    seq = useRef(0),
    readingRecovery = useRef(false),
    protectedInput = useRef({ key: '', fingerprint: '' });
  scope.current = clientId;
  const materialRef = useRef(material);
  materialRef.current = material;
  const proposalDirty = !!state && JSON.stringify(proposalDraft) !== JSON.stringify(state.proposal);
  const inputDirty = Object.values(material).some(Boolean) || !!snapshotText;
  const dirty =
      !!state &&
      (JSON.stringify(draft) !== JSON.stringify(state.profile.draft) ||
        baseVersion !== state.profile.version),
    owner = state?.client.access === 'owner',
    q = questions[step],
    latest = state?.briefs[0],
    key = user && clientId ? `cora-strategy-draft:${user.id}:${clientId}` : '';
  function recoveryPayload(value = draft): StrategyRecovery {
    return {
      version: baseVersion,
      draft: value,
      proposal: proposalDraft,
      expectedProposal: state?.proposal ?? null,
      material,
      snapshotText,
      updatedAt: new Date().toISOString(),
    };
  }
  function cacheRecovery(payload = recoveryPayload()) {
    if (!key) return false;
    try {
      sessionStorage.setItem(key, JSON.stringify(payload));
      protectedInput.current = { key, fingerprint: recoveryFingerprint(payload) };
      setRecoveryStatus('이 탭에 미저장 입력을 보관했습니다. 다른 기기에는 전달되지 않습니다.');
      return true;
    } catch {
      protectedInput.current = { key: '', fingerprint: '' };
      setRecoveryStatus(
        '브라우저 복구함에 저장하지 못했습니다. 서버 임시 보관본을 보관하거나 입력을 따로 복사해 주세요.'
      );
      return false;
    }
  }
  async function readRecovery(saved: State, id = clientId) {
    const identity = actor.current,
      localKey = `cora-strategy-draft:${identity}:${id}`;
    let local: StrategyRecovery | null = null;
    try {
      const raw = sessionStorage.getItem(localKey);
      if (raw) {
        const old = JSON.parse(raw);
        local = validateStrategyRecovery({
          ...old,
          proposal: 'proposal' in old ? old.proposal : saved.proposal,
          expectedProposal: 'expectedProposal' in old ? old.expectedProposal : saved.proposal,
          material: old.material ?? { title: '', text: '', url: '' },
          snapshotText: old.snapshotText ?? '',
          updatedAt: old.updatedAt ?? new Date().toISOString(),
        });
      }
    } catch {
      setRecoveryStatus('이 탭의 복구 기록을 읽지 못했습니다. 서버 임시 보관본을 확인합니다.');
    }
    let remote: { version: number; payload: StrategyRecovery | null } | null = null;
    if (saved.client.access === 'owner')
      remote = await request(
        '/api/cora/strategy?clientId=' + encodeURIComponent(id) + '&checkpoint=1'
      );
    if (identity !== actor.current || id !== scope.current) return;
    setCheckpointVersion(remote?.version ?? 0);
    const pending =
      local && hasRecoveryChanges(local, saved.profile, saved.proposal)
        ? local
        : remote?.payload && hasRecoveryChanges(remote.payload, saved.profile, saved.proposal)
          ? remote.payload
          : null;
    setRecoverySource(pending === local ? '이 탭의 사본' : '서버 사본');
    setRecovery(pending);
    readingRecovery.current = false;
    setRecoveryPending(false);
  }
  function clearIdentity() {
    setRecoveryPending(false);
    setClearedMaterial(null);
    protectedInput.current = { key: '', fingerprint: '' };
    setCheckpointVersion(0);
    setRecoveryStatus('');
    actor.current = undefined;
    ++seq.current;
    setUser(null);
    setClients([]);
    setClientId('');
    setState(null);
    setDraft(emptyStrategy());
    setRecovery(null);
    setAnswer('');
    setMaterial({ title: '', text: '', url: '' });
    setSnapshotText('');
    setProposalDraft(null);
  }
  async function request<T>(url: string, value?: Record<string, unknown>) {
    const id = actor.current;
    if (!id) throw new Error('로그인이 필요합니다.');
    const result = await api<T>(
      value ? url : url + (url.includes('?') ? '&' : '?') + 'actorId=' + encodeURIComponent(id),
      value ? { ...value, actorId: id } : undefined
    ).catch(e => {
      if (
        e instanceof Error &&
        (e.message.includes('로그인 사용자가 바뀌었습니다') ||
          e.message.includes('로그인이 필요합니다'))
      )
        clearIdentity();
      throw e;
    });
    if (id !== actor.current) throw new Error('로그인 사용자가 바뀌었습니다.');
    return result;
  }
  async function list() {
    const v = await request<{ clients: AccessibleClient[] }>('/api/cora/clients');
    setClients(v.clients);
    return v.clients;
  }
  async function refresh(id = clientId, readPending = false) {
    if (readPending) {
      readingRecovery.current = true;
      setRecoveryPending(true);
    }
    const n = ++seq.current;
    const v = await request<State>('/api/cora/strategy?clientId=' + encodeURIComponent(id));
    if (n !== seq.current || scope.current !== id) return;
    setState(v);
    setProposalDraft(v.proposal);
    setDraft(v.profile.draft);
    setBaseVersion(v.profile.version);
    setAnswer(v.profile.draft.answers[questions[step].key]);
    return v;
  }
  async function act(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : '작업 실패');
    } finally {
      setBusy(false);
    }
  }
  async function save(value = draft) {
    if (proposalDirty)
      throw new Error(
        '수정한 시리즈를 먼저 저장하거나 되돌려 주세요. 운영 입력을 저장하면 이전 입력의 제안은 현재 초안에서 분리됩니다.'
      );
    const id = clientId;
    await request('/api/cora/strategy', {
      action: 'save',
      clientId: id,
      version: baseVersion,
      draft: value,
    });
    if (scope.current !== id) return;
    setRecovery(null);
    const saved = await refresh(id);
    if (saved)
      cacheRecovery({
        version: saved.profile.version,
        draft: saved.profile.draft,
        proposal: saved.proposal,
        expectedProposal: saved.proposal,
        material,
        snapshotText,
        updatedAt: new Date().toISOString(),
      });
    setMessage('운영 방향과 자료를 저장했습니다.');
    return saved;
  }
  function update(value: StrategyDraft) {
    setDraft(value);
    cacheRecovery(recoveryPayload(value));
  }
  function change(id: string) {
    if (
      (dirty || proposalDirty || inputDirty) &&
      !window.confirm('미저장 입력은 이 브라우저의 복구함에 남겨 두고 브랜드를 바꿀까요?')
    )
      return;
    ++seq.current;
    setClientId(id);
    setMaterial({ title: '', text: '', url: '' });
    setSnapshotText('');
    setAnswer('');
    setRecovery(null);
    setMessage('');
  }
  useEffect(() => {
    void api<{ user: { id: string; email: string } | null }>('/api/cora/session')
      .then(async v => {
        actor.current = v.user?.id;
        setUser(v.user);
        if (v.user) {
          const rows = await list();
          const entry = workspaceClientEntry(rows, window.location.search);
          setClientId(entry.clientId);
          if (entry.message) setMessage(entry.message);
        }
      })
      .catch(e => setMessage(e.message))
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    setState(null);
    setDraft(emptyStrategy());
    setBaseVersion(0);
    setRecovery(null);
    setCheckpointVersion(0);
    setRecoveryStatus('');
    protectedInput.current = { key: '', fingerprint: '' };
    if (!user || !clientId) return;
    let active = true;
    void refresh(clientId, true)
      .then(async saved => {
        if (active && saved) await readRecovery(saved, clientId);
      })
      .catch(e => {
        if (active) {
          readingRecovery.current = false;
          setRecoveryPending(false);
          setMessage(e.message);
        }
      });
    return () => {
      active = false;
      ++seq.current;
    };
  }, [clientId, user?.id]);
  useEffect(() => {
    const f = (e: BeforeUnloadEvent) => {
      if (
        (dirty || proposalDirty || inputDirty) &&
        (protectedInput.current.key !== key ||
          protectedInput.current.fingerprint !== recoveryFingerprint(recoveryPayload()))
      ) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', f);
    return () => window.removeEventListener('beforeunload', f);
  }, [
    dirty,
    proposalDirty,
    inputDirty,
    key,
    baseVersion,
    draft,
    proposalDraft,
    material,
    snapshotText,
    state,
  ]);
  useEffect(() => {
    if (key && state && owner && !readingRecovery.current && (dirty || proposalDirty || inputDirty))
      cacheRecovery();
  }, [
    key,
    state,
    baseVersion,
    JSON.stringify(draft),
    JSON.stringify(proposalDraft),
    JSON.stringify(material),
    snapshotText,
  ]);
  useCoraNavigationScope({
    clientId: user ? clientId : null,
    name:
      (state?.client.id === clientId
        ? state.client.name
        : clients.find(c => c.id === clientId)?.name) ?? '',
    section:
      tab === 'overview'
        ? 'home'
        : tab === 'reports'
          ? 'results'
          : tab === 'executions'
            ? 'settings'
            : ['knowledge', 'account'].includes(tab)
              ? 'brand'
              : 'plan',
    blocked: busy,
  });
  const reportLink = (params: Record<string, string>) =>
    '/api/cora/strategy?' +
    new URLSearchParams({ clientId, actorId: user?.id ?? '', ...params }).toString();
  function pickStep(i: number) {
    setStep(i);
    setAnswer(draft.answers[questions[i].key]);
  }
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (tabs.some(([id]) => id === requested)) setTab(requested!);
  }, []);
  useEffect(() => {
    if (!clientId || state?.client.id !== clientId) return;
    const query = workspaceClientQuery(window.location.search, clientId);
    window.history.replaceState(
      window.history.state,
      '',
      window.location.pathname + '?' + query + window.location.hash
    );
  }, [clientId, state?.client.id]);
  const link = (view: string) => studioLink({ clientId, view });
  return (
    <main className="cora-ws">
      <style>{`
 .cora-ws{--ink:#16382f;--line:#dce6e0;color:var(--ink);background:#f5f8f6;min-height:calc(100vh - 50px);font-size:15px}.cora-ws *{box-sizing:border-box}.cora-ws h1{font-size:32px;letter-spacing:-1px;font-weight:750}.cora-ws h2{font-size:21px;font-weight:700;margin-bottom:12px}.cora-ws h3{font-size:16px;font-weight:700;margin-bottom:8px}.cora-ws p{line-height:1.65}.cora-ws input,.cora-ws textarea,.cora-ws select{border:1px solid #bdcfc4;border-radius:9px;padding:10px;background:white;max-width:100%;min-width:0;color:var(--ink);width:100%}.cora-ws textarea{min-height:110px}.cora-ws button,.cora-ws .cta{border:1px solid #b6ccbf;padding:9px 15px;border-radius:9px;background:white;display:inline-block;text-align:left}.cora-ws button:disabled{opacity:.45;cursor:not-allowed}.cora-ws .primary{background:#205b4a;color:white;border-color:#205b4a}.cora-ws .shell{display:grid;grid-template-columns:235px minmax(0,1fr);max-width:1480px;margin:auto}.cora-ws aside{padding:28px 18px;border-right:1px solid var(--line);background:#fff}.cora-ws aside button{display:block;width:100%;margin:7px 0;border:0}.cora-ws aside button.active{background:#e7f1eb;font-weight:700}.cora-ws article{padding:34px;min-width:0}.cora-ws section{background:white;border:1px solid var(--line);border-radius:16px;padding:22px;margin:16px 0}.cora-ws .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.cora-ws .muted{color:#60756a;font-size:13px}.cora-ws .row{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.cora-ws .tag{padding:5px 10px;background:#ecf3ee;border-radius:20px;font-size:12px}.cora-ws .metric{font-size:28px;font-weight:750}.cora-ws .chat{max-width:800px}.cora-ws .bubble{background:#edf4ef;padding:16px;border-radius:12px;margin:12px 0;white-space:pre-wrap;overflow-wrap:anywhere}.cora-ws label{display:block;margin:12px 0}.cora-ws pre{overflow-wrap:anywhere;white-space:pre-wrap;font-size:13px}.cora-ws a{color:#205b4a;text-decoration:underline}.cora-ws .notice{background:#fff4d8;border:1px solid #efdb9b;border-radius:10px;padding:12px;margin:12px 0;overflow-wrap:anywhere}.cora-ws .content{overflow-wrap:anywhere}.cora-ws details{margin:14px 0}.cora-ws summary{cursor:pointer;font-weight:650}@media(max-width:760px){.cora-ws .shell{grid-template-columns:1fr}.cora-ws aside{border-right:0;border-bottom:1px solid var(--line);padding:14px}.cora-ws aside .nav{display:flex;flex-wrap:wrap}.cora-ws aside .nav button{width:auto}.cora-ws article{padding:18px}.cora-ws .grid{grid-template-columns:1fr}.cora-ws h1{font-size:27px}}
 `}</style>
      {!ready ? (
        <article>작업공간을 불러오는 중입니다.</article>
      ) : !user ? (
        <article className="mx-auto max-w-xl auth">
          <h1>Cora</h1>
          <p>브랜드 자료로 카드뉴스와 릴스 초안을 만들고, 사람이 승인한 것만 게시해요.</p>
          <section>
            <h2>{signup ? '계정 만들기' : '로그인'}</h2>
            {signup && (
              <p>
                Google·SNS 계정과 따로 쓰는 Cora 전용 계정이에요. 본인 이메일과 새 비밀번호로 만들어
                주세요.
              </p>
            )}
            <form
              onSubmit={e => {
                e.preventDefault();
                if (!busy)
                  act(async () => {
                    const v = await api<{ user: { id: string; email: string } }>(
                      '/api/cora/session',
                      { email, password, mode: signup ? 'signup' : 'login' }
                    );
                    actor.current = v.user.id;
                    setUser(v.user);
                    setPassword('');
                    const rows = await list();
                    const entry = workspaceClientEntry(rows, window.location.search);
                    setClientId(entry.clientId);
                    if (entry.message) setMessage(entry.message);
                  });
              }}
            >
              <label>
                이메일
                <input
                  aria-label="이메일"
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </label>
              <label>
                비밀번호
                <input
                  aria-label="비밀번호"
                  type="password"
                  name="password"
                  aria-describedby="auth-password-hint"
                  autoComplete={signup ? 'new-password' : 'current-password'}
                  maxLength={128}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
                <span id="auth-password-hint" className="muted">
                  {signup ? '10자 이상. 영문·숫자·기호를 섞으면 더 안전해요.' : '10자 이상'}
                </span>
              </label>
              <div className="row">
                <button type="submit" className="primary" disabled={busy}>
                  {signup ? '계정 만들기' : '로그인'}
                </button>
              </div>
            </form>
            <p className="auth-switch">
              {signup ? '이미 계정이 있나요?' : '처음이신가요?'}{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setSignup(!signup);
                  setMessage('');
                }}
              >
                {signup ? '로그인' : '계정 만들기'}
              </button>
            </p>
          </section>
          <p role="status" className={message ? 'notice' : undefined}>
            {message}
          </p>
        </article>
      ) : (
        <div className="shell">
          <aside>
            <h2>브랜드와 기획</h2>
            <label>
              브랜드
              <select
                aria-label="운영 브랜드"
                value={clientId}
                disabled={busy}
                onChange={e => change(e.target.value)}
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
            <details open={!!clientId}>
              <summary>브랜드·기획 세부 도구</summary>
              <div className="nav">
                {tabs.map(([id, title]) => (
                  <button
                    key={id}
                    className={tab === id ? 'active' : ''}
                    aria-current={tab === id ? 'page' : undefined}
                    onClick={() => setTab(id)}
                  >
                    {title}
                  </button>
                ))}
              </div>
            </details>
            <hr className="my-5 aside-extra" />
            <p className="muted aside-extra">
              기획 다음에는 상단의 만들기 메뉴에서 초안을 준비하고 검토하세요.
            </p>
          </aside>
          <article className="content">
            {(dirty || latest) && (
              <div className="row">
                {dirty && <span className="tag">저장하지 않은 변경 있음</span>}
                {latest && <span className="tag">확정 방향 v{latest.version}</span>}
              </div>
            )}
            <h1 className="mt-4">
              {!clientId
                ? clients.length
                  ? tabs.find(t => t[0] === tab)?.[1]
                  : '첫 콘텐츠를 함께 준비해 볼까요?'
                : tabs.find(t => t[0] === tab)?.[1]}
            </h1>
            <p className="muted">
              {!clientId
                ? '브랜드 이름을 정한 다음, 독자와 목표를 알려 주세요. SNS 연결은 나중에 해도 됩니다.'
                : '선택한 브랜드의 자료와 방향을 바탕으로 기획하고, 콘텐츠 메뉴에서 초안을 이어서 준비합니다.'}
            </p>
            {message && (
              <p role="status" className="notice">
                {message}
              </p>
            )}
            {proposalDirty && (
              <p className="notice">
                시리즈 수정 중입니다. 수정한 시리즈를 저장하거나 되돌린 뒤 운영 입력을 저장하세요.
              </p>
            )}
            {tab === 'executions' && (
              <MoneyBudgetPanel key={user.id} actorId={user.id} onIdentityLost={clearIdentity} />
            )}
            {!clientId && clients.length > 0 && (
              <section className="brand-picker" aria-label="브랜드 고르기">
                <h2>{noClientHeading[tab] ?? '브랜드를 골라 주세요'}</h2>
                <div className="brand-picker-list">
                  {clients.map(c => (
                    <button key={c.id} type="button" disabled={busy} onClick={() => change(c.id)}>
                      <b>{c.name}</b>
                      <small>{c.access === 'editor' ? '공유받은 브랜드' : '내 브랜드'}</small>
                    </button>
                  ))}
                </div>
                <p className="muted">새 브랜드를 만들려면 아래에 이름을 적으세요.</p>
              </section>
            )}
            {!clientId ? (
              <section>
                <h2>{clients.length ? '새 브랜드 등록' : '1. 브랜드 이름부터 시작하세요'}</h2>
                <p>운영할 사업·연구실·프로젝트의 이름입니다. 상세 설정은 다음 단계에서 채웁니다.</p>
                <label>
                  브랜드 이름
                  <input
                    aria-label="새 브랜드 이름"
                    value={brandName}
                    onChange={e => setBrandName(e.target.value)}
                  />
                </label>
                <button
                  className="primary"
                  disabled={busy || !brandName.trim()}
                  onClick={() =>
                    act(async () => {
                      const v = await request<{ client: AccessibleClient }>('/api/cora/clients', {
                        name: brandName,
                        audience: '',
                        goal: '',
                        voice: '',
                        visualRules: '',
                        pillars: '',
                        avoid: '',
                        accent: '#205b4a',
                      });
                      await list();
                      change(v.client.id);
                      setBrandName('');
                      setTab('concept');
                      pickStep(0);
                    })
                  }
                >
                  브랜드 등록
                </button>
              </section>
            ) : !state ? (
              <section>브랜드 자료를 불러오는 중입니다.</section>
            ) : (
              <>
                {!owner && (
                  <p className="notice">
                    공유 편집자는 진단과 확정 방향을 볼 수 있습니다. 운영 방향의 변경·확정은
                    소유자가 합니다.
                  </p>
                )}
                {owner && (
                  <details open={!!recovery}>
                    <summary>복구함</summary>
                    <section>
                      <h2>{tab === 'campaign' ? '운영 방향 입력 복구' : '입력 복구'}</h2>
                      <p className="muted">
                        {tab === 'campaign'
                          ? '이 복구 버튼은 운영 방향 입력에 적용됩니다. 아래 기획 편집의 미저장 입력은 탭 사본과 기획 서버 복구함에서 별도로 복구합니다.'
                          : recoveryStatus ||
                            '미저장 입력은 이 탭에 자동 보관합니다. 서버 임시 보관본은 소유자만 볼 수 있고 저장 후 30일 동안 복구할 수 있습니다.'}
                      </p>
                      <div className="row">
                        <button
                          disabled={busy || !(dirty || proposalDirty || inputDirty)}
                          onClick={() =>
                            act(async () => {
                              const id = clientId;
                              const result = await request<{
                                version: number;
                                payload: StrategyRecovery | null;
                              }>('/api/cora/strategy', {
                                action: 'checkpoint',
                                operation: 'put',
                                clientId: id,
                                recoveryVersion: checkpointVersion,
                                recovery: recoveryPayload(),
                              });
                              if (id !== scope.current) return;
                              setCheckpointVersion(result.version);
                              setRecoveryStatus(
                                '서버에 임시 보관본을 보관했습니다. 운영 방향의 저장·확정과는 별개입니다.'
                              );
                            })
                          }
                        >
                          임시 보관본 서버에 보관
                        </button>
                      </div>
                    </section>
                  </details>
                )}
                {recovery && (
                  <section>
                    <h3>미저장 운영 초안이 남아 있습니다</h3>
                    <p>
                      저장 v{recovery.version} 기준 · {recoverySource} · 보관{' '}
                      {new Date(recovery.updatedAt).toLocaleString('ko-KR')}. 서버의 운영 저장본은
                      바뀌지 않습니다.
                    </p>
                    <div className="row">
                      <button
                        disabled={!owner || busy}
                        onClick={() => {
                          try {
                            const restored = validateStrategyRecovery(recovery);
                            if (
                              JSON.stringify(restored.proposal) !==
                                JSON.stringify(restored.expectedProposal) &&
                              JSON.stringify(restored.expectedProposal) !==
                                JSON.stringify(state.proposal)
                            )
                              throw new Error(
                                '제안 저장본이 바뀌었습니다. 다른 수정본을 먼저 확인해 주세요.'
                              );
                            setDraft(restored.draft);
                            setBaseVersion(recoveryRestoreVersion(restored, state.profile));
                            setAnswer(restored.draft.answers[q.key]);
                            setProposalDraft(
                              JSON.stringify(restored.proposal) !==
                                JSON.stringify(restored.expectedProposal)
                                ? restored.proposal
                                : state.proposal
                            );
                            setMaterial(restored.material);
                            setSnapshotText(restored.snapshotText);
                            setRecovery(null);
                            setMessage(
                              '입력을 복구했습니다. 최신 저장 버전과 다르면 충돌을 확인하세요.'
                            );
                          } catch (e) {
                            setMessage(e instanceof Error ? e.message : '복구 입력 확인 필요');
                          }
                        }}
                      >
                        미저장 입력 복구
                      </button>
                      <button
                        disabled={busy || !owner}
                        onClick={() =>
                          act(async () => {
                            if (checkpointVersion) {
                              const r = await request<{ version: number }>('/api/cora/strategy', {
                                action: 'checkpoint',
                                operation: 'clear',
                                clientId,
                                recoveryVersion: checkpointVersion,
                              });
                              setCheckpointVersion(r.version);
                            }
                            try {
                              sessionStorage.removeItem(key);
                            } catch {
                              throw new Error(
                                '서버 사본은 지웠지만 이 탭의 사본은 지우지 못했습니다.'
                              );
                            }
                            setRecovery(null);
                            setMessage(
                              '임시 보관본을 지웠습니다. 현재 입력과 운영 저장본은 유지됩니다.'
                            );
                          })
                        }
                      >
                        복구 기록 지우기
                      </button>
                    </div>
                  </section>
                )}
                {tab === 'overview' && (
                  <>
                    <div className="ws-cols">
                      <div className="ws-col">
                        <FirstUseGuide
                          userId={user.id}
                          hasBrand={clients.length > 0}
                          hasBrief={!!state?.briefs.length}
                        />
                        <StrategyNextPanel
                          key={'next:' + user.id + ':' + clientId}
                          scope={{ actorId: user.id, clientId, saved: state }}
                          tasks={strategyNext({
                            draft,
                            profileVersion: baseVersion,
                            brandVersion: state.client.version,
                            proposal: proposalDraft,
                            brief: latest,
                            unsaved:
                              dirty ||
                              proposalDirty ||
                              inputDirty ||
                              answer !== draft.answers[q.key],
                            recovery: !!recovery,
                          })}
                          inputKey={JSON.stringify([
                            draft,
                            baseVersion,
                            proposalDraft,
                            material,
                            snapshotText,
                            answer,
                            step,
                            recovery,
                            checkpointVersion,
                            seq.current,
                          ])}
                          blocked={
                            busy ||
                            dirty ||
                            proposalDirty ||
                            inputDirty ||
                            answer !== draft.answers[q.key] ||
                            !!recovery ||
                            recoveryPending
                          }
                          onOpen={task => {
                            if (busy || !owner) return;
                            if (task.target === 'prepare') {
                              window.location.assign(
                                '/prepare?clientId=' + encodeURIComponent(clientId)
                              );
                              return;
                            }
                            setTab(task.target);
                            if (task.question !== undefined) {
                              pickStep(task.question);
                              requestAnimationFrame(() =>
                                document
                                  .getElementById('cora-direction-question')
                                  ?.scrollIntoView({ block: 'start' })
                              );
                            }
                          }}
                        />
                      </div>
                      <div className="ws-col">
                        {clientId && (
                          <HomeGallery
                            key={'gallery:' + user.id + ':' + clientId}
                            actorId={user.id}
                            clientId={clientId}
                            blocked={busy}
                          />
                        )}
                        <HomeContent
                          key={user.id + ':' + clientId}
                          actorId={user.id}
                          clientId={clientId}
                          blocked={busy}
                          onIdentityLost={clearIdentity}
                        />
                      </div>
                    </div>
                    <details>
                      <summary>브랜드 준비 현황·전체 과정</summary>
                      <div className="grid">
                        <section>
                          <p className="muted">운영 방향</p>
                          <p className="metric">
                            {questions.filter(q => draft.answers[q.key]).length} / 6
                          </p>
                          <p>독자 · 가치 · 목표 · KPI · 제작 여건 · 경계</p>
                          <button onClick={() => setTab('concept')}>대화 이어가기</button>
                        </section>
                        <section>
                          <p className="muted">선택한 사실 자료</p>
                          <p className="metric">{draft.knowledge.filter(k => k.enabled).length}</p>
                          <p>제작에 사용할 브랜드 지식</p>
                          <button onClick={() => setTab('knowledge')}>자료 관리</button>
                        </section>
                        <section>
                          <p className="muted">계정 진단</p>
                          <p className="metric">
                            {draft.snapshots.length ? '가져온 자료' : '자료 없음'}
                          </p>
                          <p>실연결과 파일 자료를 구분합니다.</p>
                          <button onClick={() => setTab('account')}>계정과 자료 확인</button>
                        </section>
                      </div>
                      <section>
                        <h2>다음 콘텐츠를 준비하는 흐름</h2>
                        <ol className="list-decimal pl-5 space-y-3">
                          <li>
                            계정 자료의 기간과 지표를 확인합니다. 신규 계정은 건너뛰어도 됩니다.
                          </li>
                          <li>여섯 질문으로 컨셉·목표를 정하고, 사실 자료를 선택합니다.</li>
                          <li>AI 시리즈 제안을 검토하고 운영 브리프를 확정합니다.</li>
                          <li>
                            콘텐츠 기획에서 질문·구성·출처를 선택한 뒤 제작하고 결과를 부분
                            수정합니다.
                          </li>
                          <li>검토한 버전만 내보내거나 게시를 준비합니다.</li>
                        </ol>
                        <button className="mt-5" onClick={() => setTab('concept')}>
                          컨셉·목표부터 시작
                        </button>
                      </section>
                      <section>
                        <h2>확정 내용과 현재 초안</h2>
                        <p>
                          {latest
                            ? `최근 확정: v${latest.version} · ${new Date(latest.createdAt).toLocaleString('ko-KR')}`
                            : '아직 확정 방향이 없습니다. 입력과 제안은 언제든 수정할 수 있습니다.'}
                        </p>
                        <p className="muted">
                          다시 확정하기 전까지 초안 변경은 제작에 적용하지 않습니다.
                        </p>
                      </section>
                    </details>
                  </>
                )}
                {tab === 'concept' && (
                  <div className="chat">
                    <section aria-label="제작 채널 선택">
                      <h2>제작에 사용할 채널</h2>
                      <Note>
                        <p>
                          복수 채널을 직접 선택하고 운영 초안을 저장하세요. 다시 확정하면 다음
                          제작의 방향에 반영됩니다. 실제 계정 연결·게시 권한은 계정 연결 화면에서
                          확인합니다.
                        </p>
                      </Note>
                      <fieldset disabled={!owner || busy} style={{ border: 0, padding: 0 }}>
                        <legend>선택 채널</legend>
                        {platforms.map(channel => (
                          <label className="row" style={{ minHeight: 44 }} key={channel}>
                            <input
                              type="checkbox"
                              style={{ width: 'auto' }}
                              aria-label={'제작 채널: ' + channelNames[channel]}
                              checked={draft.channels?.includes(channel) ?? false}
                              onChange={e =>
                                update({
                                  ...draft,
                                  channels: e.target.checked
                                    ? [...(draft.channels ?? []), channel]
                                    : (draft.channels ?? []).filter(c => c !== channel),
                                })
                              }
                            />
                            {channelNames[channel]}
                          </label>
                        ))}
                      </fieldset>
                      <p aria-label="현재 제작 채널">{channelText(draft)}</p>
                      <button
                        disabled={!owner || busy || draft.channels?.length === 0}
                        onClick={() => update({ ...draft, channels: [] })}
                      >
                        채널 선택 비우기
                      </button>
                    </section>
                    <section id="cora-direction-question">
                      <h2>컨셉·목표 대화</h2>
                      <p className="muted">
                        설정 도우미의 구조화 질문입니다. 저장한 답과 자료로 AI에게 시리즈 제안을
                        요청할 수 있습니다.
                      </p>
                      <QuestionCard
                        key={'concept:' + clientId + ':' + baseVersion}
                        pages={conceptPages()}
                        initial={conceptInitial(draft)}
                        disabled={!owner || busy}
                        submitLabel="답변 6개 저장"
                        onChange={answers => {
                          try {
                            const next = applyConceptAnswers(draft, answers);
                            update(next);
                            setAnswer(next.answers[q.key]);
                          } catch {
                            /* KPI 미정은 저장할 때 다시 확인 */
                          }
                        }}
                        onSubmit={(answers, bubble) =>
                          void act(async () => {
                            const next = applyConceptAnswers(draft, answers);
                            update(next);
                            setAnswer(next.answers[q.key]);
                            await save(next);
                            setConceptBubble(bubble);
                            setMessage(
                              '여섯 답을 한 번에 저장했습니다. 브리프를 다시 확정해야 제작 방향에 반영됩니다.'
                            );
                          })
                        }
                      />
                      {conceptBubble && (
                        <div className="bubble answer-bubble" aria-label="저장한 답">
                          <b>내 답변</b>
                          <p className="whitespace-pre-wrap">{conceptBubble}</p>
                        </div>
                      )}
                      <div className="row">
                        <button
                          disabled={busy || !owner || dirty || proposalDirty || !!aiOff}
                          title={aiOff ?? undefined}
                          onClick={() =>
                            act(async () => {
                              await request('/api/cora/strategy', {
                                action: 'propose',
                                clientId,
                                version: baseVersion,
                                requestKey: crypto.randomUUID(),
                              });
                              await refresh();
                              setMessage('AI 제안을 저장했습니다. 사실과 근거를 확인해 주세요.');
                            })
                          }
                        >
                          AI 시리즈 제안 받기
                        </button>
                        {aiOff && (
                          <p role="note" className="muted">
                            {aiOff}
                          </p>
                        )}
                      </div>
                      <p className="muted mt-3">
                        저렴한 테스트 모델·캐시·재시도 없음·하루 공통 10회 한도. 성장 효과는
                        보장하지 않습니다.
                      </p>
                    </section>
                    <details>
                      <summary>AI와 자유롭게 방향 이야기하기</summary>
                      <StrategyChat
                        key={user.id + clientId}
                        actorId={user.id}
                        clientId={clientId}
                        brandVersion={state.client.version}
                        profile={state.profile}
                        owner={!!owner}
                        blocked={dirty || proposalDirty || inputDirty || busy || !!recovery}
                        onApplied={() => refresh(clientId)}
                      />
                    </details>
                    {proposalDraft && (
                      <section>
                        <h2>AI가 제안한 콘텐츠 방향</h2>
                        <label>
                          운영 방향 요약
                          <textarea
                            aria-label="운영 방향 요약"
                            maxLength={2000}
                            value={proposalDraft.summary}
                            disabled={!owner || busy}
                            onChange={e =>
                              setProposalDraft({ ...proposalDraft, summary: e.target.value })
                            }
                          />
                        </label>
                        {proposalDraft.series.map((s, i) => (
                          <div className="bubble" key={i}>
                            {(['title', 'format', 'reason', 'observe'] as const).map(field => (
                              <label key={field}>
                                {
                                  {
                                    title: '시리즈 제목',
                                    format: '제작 형식',
                                    reason: '선택 이유',
                                    observe: '관찰할 지표',
                                  }[field]
                                }
                                <textarea
                                  aria-label={field + ' ' + (i + 1)}
                                  maxLength={
                                    { title: 160, format: 80, reason: 1000, observe: 500 }[field]
                                  }
                                  value={s[field]}
                                  disabled={!owner || busy}
                                  onChange={e =>
                                    setProposalDraft({
                                      ...proposalDraft,
                                      series: proposalDraft.series.map((x, j) =>
                                        j === i ? { ...x, [field]: e.target.value } : x
                                      ),
                                    })
                                  }
                                />
                              </label>
                            ))}
                            <button
                              disabled={!owner || busy || proposalDraft.series.length <= 1}
                              onClick={() =>
                                setProposalDraft({
                                  ...proposalDraft,
                                  series: proposalDraft.series.filter((_, j) => i !== j),
                                })
                              }
                            >
                              이 시리즈 제외
                            </button>
                            <p className="muted">
                              근거:{' '}
                              {s.sourceIds
                                .map(
                                  id => draft.knowledge.find(k => k.id === id)?.title ?? '자료 없음'
                                )
                                .join(', ')}
                            </p>
                          </div>
                        ))}
                        {proposalDraft.questions.map((v, i) => (
                          <p key={i}>추가 확인: {v}</p>
                        ))}
                        <div className="row">
                          <button
                            className="primary"
                            disabled={!owner || busy || !proposalDirty || dirty}
                            onClick={() =>
                              act(async () => {
                                await request('/api/cora/strategy', {
                                  action: 'curate',
                                  clientId,
                                  version: baseVersion,
                                  expectedProposal: state.proposal,
                                  proposal: proposalDraft,
                                });
                                await refresh();
                                setMessage(
                                  '수정·선택한 시리즈를 저장했습니다. 브리프를 다시 확정하면 제작에 반영됩니다.'
                                );
                              })
                            }
                          >
                            수정한 시리즈 저장
                          </button>
                          <button
                            disabled={!proposalDirty || busy}
                            onClick={() => setProposalDraft(state.proposal)}
                          >
                            시리즈 수정 되돌리기
                          </button>
                          <button disabled={proposalDirty} onClick={() => setTab('brief')}>
                            브리프 검토
                          </button>
                        </div>
                      </section>
                    )}
                  </div>
                )}
                {tab === 'knowledge' && (
                  <>
                    <div className="ws-cols">
                      <div className="ws-col">
                        <BrandChannels
                          key={'channels:' + user.id + ':' + clientId}
                          clientId={clientId}
                          brandName={state.client.name}
                          blocked={busy}
                        />
                        <BrandReviewPanel
                          key={user.id + clientId}
                          actorId={user.id}
                          client={state.client}
                          profile={state.profile}
                          blocked={dirty || proposalDirty || inputDirty || busy || !!recovery}
                          onApplied={async () => {
                            await refresh(clientId);
                            await list();
                          }}
                        />
                      </div>
                      <div className="ws-col">
                        <section>
                          <h2>브랜드의 확인된 사실</h2>
                          <SourceImport
                            key={user.id + clientId}
                            actorId={user.id}
                            clientId={clientId}
                            version={baseVersion}
                            inputKey={JSON.stringify([
                              draft,
                              proposalDraft,
                              material,
                              snapshotText,
                              answer,
                              recovery,
                              seq.current,
                            ])}
                            disabled={
                              !owner || busy || dirty || proposalDirty || inputDirty || !!recovery
                            }
                            onPreview={v => {
                              if (
                                scope.current !== clientId ||
                                Object.values(materialRef.current).some(Boolean)
                              )
                                throw new Error(
                                  '자료를 읽는 동안 입력이 바뀌었습니다. 기존 입력을 먼저 확인해 주세요.'
                                );
                              setMaterial({
                                title: v.title,
                                text: v.text,
                                url: v.url,
                                origin: v.origin,
                              });
                            }}
                          />
                          <p className="muted">
                            AI 제안과 성과 수치는 사실 자료로 자동 등록하지 않습니다. 원문과 출처를
                            확인하세요.
                          </p>
                          <label>
                            자료 제목
                            <input
                              aria-label="자료 제목"
                              maxLength={160}
                              value={material.title}
                              onChange={e => setMaterial({ ...material, title: e.target.value })}
                            />
                          </label>
                          <label>
                            확인된 원문
                            <textarea
                              aria-label="확인된 원문"
                              maxLength={6000}
                              value={material.text}
                              onChange={e => setMaterial({ ...material, text: e.target.value })}
                            />
                          </label>
                          <label>
                            출처 URL (선택)
                            <input
                              aria-label="출처 URL"
                              maxLength={1000}
                              value={material.url}
                              onChange={e => setMaterial({ ...material, url: e.target.value })}
                            />
                          </label>
                          <button
                            className="primary"
                            disabled={
                              busy || !owner || !material.title.trim() || !material.text.trim()
                            }
                            onClick={() =>
                              act(async () => {
                                const next = {
                                  ...draft,
                                  knowledge: [
                                    ...draft.knowledge,
                                    { ...material, id: crypto.randomUUID(), enabled: true },
                                  ],
                                };
                                update(next);
                                const saved = await save(next);
                                setMaterial({ title: '', text: '', url: '' });
                                if (saved)
                                  cacheRecovery({
                                    version: saved.profile.version,
                                    draft: saved.profile.draft,
                                    proposal: saved.proposal,
                                    expectedProposal: saved.proposal,
                                    material: { title: '', text: '', url: '' },
                                    snapshotText,
                                    updatedAt: new Date().toISOString(),
                                  });
                              })
                            }
                          >
                            자료 추가·저장
                          </button>
                          <button
                            className="ml-3"
                            disabled={busy || !owner || !Object.values(material).some(Boolean)}
                            onClick={() => {
                              setClearedMaterial({ clientId, material });
                              setMaterial({ title: '', text: '', url: '' });
                              cacheRecovery({
                                ...recoveryPayload(),
                                material: { title: '', text: '', url: '' },
                              });
                            }}
                          >
                            자료 입력 비우기
                          </button>
                          {clearedMaterial?.clientId === clientId && (
                            <button
                              className="ml-3"
                              disabled={busy || !owner || Object.values(material).some(Boolean)}
                              onClick={() => {
                                setMaterial(clearedMaterial.material);
                                cacheRecovery({
                                  ...recoveryPayload(),
                                  material: clearedMaterial.material,
                                });
                                setClearedMaterial(null);
                              }}
                            >
                              이 화면에서 비운 입력 되돌리기
                            </button>
                          )}
                        </section>
                        {draft.knowledge.map(k => (
                          <section key={k.id}>
                            <label className="row">
                              <input
                                style={{ width: 'auto' }}
                                type="checkbox"
                                aria-label={'제작에 사용: ' + k.title}
                                checked={k.enabled}
                                disabled={!owner || busy}
                                onChange={e =>
                                  update({
                                    ...draft,
                                    knowledge: draft.knowledge.map(x =>
                                      x.id === k.id ? { ...x, enabled: e.target.checked } : x
                                    ),
                                  })
                                }
                              />
                              <b>{k.title}</b>
                            </label>
                            {k.origin && (
                              <p className="muted">
                                가져오기: {sourceOriginLabel(k.origin.kind)} · {k.origin.importedAt}
                                {k.origin.truncated ? ' · 일부 발췌' : ''}
                              </p>
                            )}
                            {k.url && (
                              <a href={k.url} target="_blank" rel="noreferrer">
                                원문 확인 ↗
                              </a>
                            )}
                            <details>
                              <summary>원문 보기</summary>
                              <p className="whitespace-pre-wrap mt-3">{k.text}</p>
                            </details>
                            <button
                              disabled={!owner || busy}
                              onClick={() =>
                                update({
                                  ...draft,
                                  knowledge: draft.knowledge.filter(x => x.id !== k.id),
                                })
                              }
                            >
                              현재 초안에서 제외
                            </button>
                            <p className="muted">이전 확정 방향의 원문은 보존됩니다.</p>
                          </section>
                        ))}
                      </div>
                    </div>
                  </>
                )}
                {tab === 'account' && (
                  <>
                    <AccountSupport />
                    <InstagramSnapshotImport
                      key={user.id + clientId}
                      actorId={user.id}
                      clientId={clientId}
                      version={baseVersion}
                      blocked={dirty || proposalDirty || inputDirty || busy || !!recovery}
                      owner={!!owner}
                      onSaved={() => refresh(clientId)}
                    />
                    <section>
                      <h2>SNS 계정 연결</h2>
                      <p>
                        Instagram · YouTube · TikTok의 자료 계약을 지원합니다. OAuth 연결과 가져온
                        파일은 다른 경로입니다.
                      </p>
                      <div className="row mt-3">
                        <a className="cta" href={link('connections')}>
                          Instagram 연결 상태·권한 확인
                        </a>
                        <span className="tag">YouTube OAuth 연결 대기</span>
                        <span className="tag">TikTok OAuth 연결 대기</span>
                      </div>
                      <p className="muted mt-3">
                        일반형 계정의 공개 자료로 비공개 인사이트를 볼 수는 없습니다. 가져온 파일은
                        연결 성공 증거가 아닙니다.
                      </p>
                    </section>
                    <AccountSnapshotForm
                      disabled={!owner || busy}
                      onSave={async value => {
                        const next = { ...draft, snapshots: [...draft.snapshots, value] };
                        update(next);
                        const saved = await save(next);
                        if (saved)
                          cacheRecovery({
                            version: saved.profile.version,
                            draft: saved.profile.draft,
                            proposal: saved.proposal,
                            expectedProposal: saved.proposal,
                            material,
                            snapshotText,
                            updatedAt: new Date().toISOString(),
                          });
                        setMessage('계정 자료를 저장했습니다. 아래 진단을 확인해 주세요.');
                      }}
                    />
                    <details className="mt-3">
                      <summary>
                        고급: 내보낸 계정 자료 파일 내용 붙여 넣기(개발·이전 자료용)
                      </summary>
                      <p>
                        소유자 내보내기 또는 공개 관찰 자료를 JSON으로 등록하세요. 첫 번째 계정이
                        진단 대상이며 다른 계정은 비교 후보입니다.
                      </p>
                      <details>
                        <summary>빈 입력 양식 보기</summary>
                        <pre>
                          {JSON.stringify(
                            {
                              platform: 'instagram',
                              handle: '여기에 계정명',
                              accountType: 'creator',
                              source: 'owner_export',
                              observedAt: '2026-10-09T00:00:00Z',
                              periodStart: '2026-09-01T00:00:00Z',
                              periodEnd: '2026-09-30T23:59:59Z',
                              timezone: 'Asia/Seoul',
                              theme: '주제 입력',
                              followers: null,
                              posts: [
                                {
                                  id: '게시물 ID',
                                  url: 'https://www.instagram.com/p/게시물ID/',
                                  publishedAt: '2026-09-10T00:00:00Z',
                                  format: 'carousel',
                                  topic: '직접 입력한 주제 (선택)',
                                  likes: null,
                                  comments: null,
                                  shares: null,
                                  saves: null,
                                  views: null,
                                  reach: null,
                                },
                              ],
                            },
                            null,
                            2
                          )}
                        </pre>
                      </details>
                      <label>
                        계정 자료 JSON
                        <textarea
                          aria-label="계정 자료 JSON"
                          maxLength={1000000}
                          className="font-mono"
                          value={snapshotText}
                          onChange={e => setSnapshotText(e.target.value)}
                        />
                      </label>
                      <button
                        className="primary"
                        disabled={!owner || busy || !snapshotText.trim()}
                        onClick={() =>
                          act(async () => {
                            const value = validateSnapshot(JSON.parse(snapshotText));
                            const next = { ...draft, snapshots: [...draft.snapshots, value] };
                            update(next);
                            const saved = await save(next);
                            setSnapshotText('');
                            if (saved)
                              cacheRecovery({
                                version: saved.profile.version,
                                draft: saved.profile.draft,
                                proposal: saved.proposal,
                                expectedProposal: saved.proposal,
                                material,
                                snapshotText: '',
                                updatedAt: new Date().toISOString(),
                              });
                          })
                        }
                      >
                        파일 내용으로 저장
                      </button>
                    </details>
                    {draft.snapshots.length > 0 && (
                      <section>
                        <h2>진단 대상 선택</h2>
                        <select
                          aria-label="진단 대상"
                          disabled={!owner || busy}
                          value="0"
                          onChange={e => {
                            const i = Number(e.target.value);
                            update({
                              ...draft,
                              snapshots: [
                                draft.snapshots[i],
                                ...draft.snapshots.filter((_, n) => n !== i),
                              ],
                            });
                          }}
                        >
                          {draft.snapshots.map((s, i) => (
                            <option value={i} key={i}>
                              {s.handle} · {s.platform} · {s.periodStart.slice(0, 10)}
                            </option>
                          ))}
                        </select>
                        <p className="muted">선택을 저장하면 보고서가 갱신됩니다.</p>
                      </section>
                    )}
                    {draft.snapshots[0] && (
                      <SnapshotTopics
                        notes={draft.postTopicNotes}
                        onNotesChange={postTopicNotes => update({ ...draft, postTopicNotes })}
                        snapshot={draft.snapshots[0]}
                        disabled={!owner || busy || !!recovery}
                        onChange={snapshot =>
                          update({ ...draft, snapshots: [snapshot, ...draft.snapshots.slice(1)] })
                        }
                      />
                    )}
                    {state.diagnosis && (
                      <AccountDiagnosis
                        key={clientId + ':' + state.profile.version}
                        snapshots={state.profile.draft.snapshots.map(s =>
                          applyPostTopicNotes(s, state.profile.draft.postTopicNotes)
                        )}
                        reportLink={q =>
                          reportLink({
                            ...q,
                            profileVersion: String(state.profile.version),
                            brandVersion: String(state.client!.version),
                          })
                        }
                      />
                    )}
                  </>
                )}
                {tab === 'discover' && clientId && (
                  <DiscoverPanel
                    key={'discover:' + user.id + ':' + clientId}
                    clientId={clientId}
                    brandName={
                      state?.client.id === clientId
                        ? state.client.name
                        : (clients.find(c => c.id === clientId)?.name ?? '')
                    }
                  />
                )}
                {tab === 'reports' && clientId && (
                  <ReportsPanel
                    key={'reports:' + user.id + ':' + clientId}
                    clientId={clientId}
                    onGoAccount={() => setTab('account')}
                  />
                )}
                {tab === 'executions' && (
                  <WorkflowHistory
                    key={user.id + ':' + clientId}
                    actorId={user.id}
                    clientId={clientId}
                  />
                )}
                {tab === 'campaign' && (
                  <>
                    {latest ? (
                      <p className="muted">
                        확정 방향 v{latest.version} · {channelText(latest)}
                      </p>
                    ) : (
                      <div className="ui-empty">
                        <p className="ui-empty-title">확정 방향이 아직 없어요</p>
                        <p>운영 방향을 정하고 확정하면 그 방향으로 콘텐츠 후보를 만들 수 있어요.</p>
                        <button className="primary" onClick={() => setTab('brief')}>
                          확정 방향으로 ›
                        </button>
                      </div>
                    )}
                    <CampaignPlanner
                      key={user.id + ':' + clientId}
                      actorId={user.id}
                      clientId={clientId}
                      brief={latest}
                      owner={!!owner}
                      blocked={dirty || proposalDirty || inputDirty}
                    />
                  </>
                )}
                {tab === 'brief' && (
                  <>
                    <section>
                      <h2>제작 전에 운영 방향을 확정하세요</h2>
                      <p>{channelText(draft)}</p>
                      {(() => {
                        const answered = questions.filter(q => draft.answers[q.key]),
                          left = questions.length - answered.length;
                        return (
                          <>
                            {answered.length === 0 ? (
                              <div className="ui-empty">
                                <p className="ui-empty-title">아직 답한 질문이 없어요</p>
                                <p>
                                  {questions.length}개 질문에 답하면 그 내용으로 운영 방향을 확정할
                                  수 있어요.
                                </p>
                                <button className="primary" onClick={() => setTab('concept')}>
                                  컨셉·목표 대화로 ›
                                </button>
                              </div>
                            ) : (
                              <div className="ui-list">
                                {answered.map(q => (
                                  <article className="ui-row" key={q.key}>
                                    <div className="ui-row-main">
                                      <div className="ui-row-title">
                                        <h3>{q.title}</h3>
                                      </div>
                                      <p className="whitespace-pre-wrap">{draft.answers[q.key]}</p>
                                    </div>
                                  </article>
                                ))}
                              </div>
                            )}
                            {answered.length > 0 && left > 0 && (
                              <p className="muted">
                                답하지 않은 질문 {left}개 ·{' '}
                                <button className="text-link" onClick={() => setTab('concept')}>
                                  컨셉·목표 대화에서 답하기 ›
                                </button>
                              </p>
                            )}
                          </>
                        );
                      })()}
                      <p>
                        선택한 사실 자료:{' '}
                        {draft.knowledge
                          .filter(k => k.enabled)
                          .map(k => k.title)
                          .join(', ') || '없음'}
                      </p>
                      <div className="row mt-5">
                        <button
                          className={questions.some(q => draft.answers[q.key]) ? 'primary' : ''}
                          disabled={busy || !owner || dirty || proposalDirty}
                          onClick={() =>
                            act(async () => {
                              await request('/api/cora/strategy', {
                                action: 'confirm',
                                clientId,
                                version: baseVersion,
                                brandVersion: state.client.version,
                              });
                              await refresh();
                              setMessage(
                                '운영 브리프를 확정했습니다. 다음 제작에 이 버전의 방향·자료를 전달합니다.'
                              );
                            })
                          }
                        >
                          이 버전 확정
                        </button>
                        <a className="cta" href={'/prepare?clientId=' + clientId}>
                          확정 방향으로 제작하기 →
                        </a>
                      </div>
                      <Note>
                        <p>
                          확정은 게시 승인이 아닙니다. 자동 호출·게시가 켜지지 않습니다. 이후 수정은
                          다시 확정해야 합니다.
                        </p>
                      </Note>
                    </section>
                    {state.briefs.map(b => (
                      <section key={b.id}>
                        <h3>확정 방향 v{b.version}</h3>
                        <p className="muted">
                          {b.createdAt} · 브랜드 규칙 v{b.brandVersion} · 운영 입력 v
                          {b.profileVersion}
                        </p>
                        <p>{b.answers.promise}</p>
                        <p>{channelText(b)}</p>
                        <details>
                          <summary>이 버전의 목표·자료·제안 보기</summary>
                          <pre>{JSON.stringify(b, null, 2)}</pre>
                        </details>
                        <a
                          className="cta mt-3"
                          download
                          href={reportLink({ export: 'brief', briefId: b.id })}
                        >
                          브리프 JSON 내보내기
                        </a>
                      </section>
                    ))}
                  </>
                )}
                <div className="row my-5">
                  <button
                    className="primary"
                    disabled={!owner || busy || !dirty || proposalDirty}
                    onClick={() => act(() => save())}
                  >
                    운영 초안 저장
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        if ((dirty || proposalDirty || inputDirty) && !cacheRecovery())
                          throw new Error('임시 보관본을 저장하지 못해 현재 입력을 유지합니다.');
                        try {
                          const saved = await refresh(clientId, true);
                          setMaterial({ title: '', text: '', url: '' });
                          setSnapshotText('');
                          if (saved) await readRecovery(saved);
                        } finally {
                          readingRecovery.current = false;
                          setRecoveryPending(false);
                        }
                        setMessage(
                          '서버 저장본을 불러왔습니다. 남겨 둔 입력은 복구함에서 확인하세요.'
                        );
                      })
                    }
                  >
                    저장본 새로고침
                  </button>
                </div>
              </>
            )}
          </article>
        </div>
      )}
    </main>
  );
}
