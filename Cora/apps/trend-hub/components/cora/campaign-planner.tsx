'use client';
import { GenerationProgress, type GenerationPreview } from './generation-progress';
import { GatedButton, firstGate } from './gated-button';
import { OWNER_ONLY_NOTE } from '@/lib/cora/limit-notice';
import { Note } from './note';
import { QuestionCard } from './question-card';
import { selectedCopyContract } from '@/lib/cora/selected-copy-contract';
import { useEffect, useRef, useState } from 'react';
import { CampaignContentFeedbackPicker } from './campaign-content-feedback';
import type { ContentFeedbackRef } from '@/lib/cora/campaign-content-feedback';
import { CampaignResultLinks } from './campaign-results';
import { CampaignCandidateContext } from './campaign-candidate-context';
import { ProductionRequestQueue } from './production-request-queue';
import {
  planSeed,
  type CampaignEntry,
  type ContentPlan,
  type PlanStage,
} from '@/lib/cora/campaign-model';
import type { StrategyBrief } from '@/lib/cora/strategy-model';
import type { PreparationRun } from '@/lib/cora/preparation';
import {
  validateCampaignDraft,
  type CampaignDraft,
  type CampaignCheckpoint,
} from '@/lib/cora/campaign-recovery-model';

type State = {
  brandMemory: { version: 1; count: number; hash: string };
  entries: CampaignEntry[];
  history: CampaignEntry[];
  view: CampaignEntry | null;
  briefs: StrategyBrief[];
  proposals: PreparationRun[];
  calls: number;
  callLimit: number;
};
/** D38: 후보 카드 머리의 기획 의도 한 줄(첫 문장, 60자 이내). */
export const planAngleLine = (angle: string) => {
  const first = angle.trim().split(/(?<=[.!?。])\s|\n/)[0] ?? '';
  return Array.from(first).length > 60 ? Array.from(first).slice(0, 59).join('') + '…' : first;
};
const labels: Record<PlanStage, string> = {
  candidate: '후보',
  selected: '선택',
  held: '보류',
  excluded: '제외',
};
type LocalDraft = CampaignDraft;
async function api<T>(url: string, payload?: unknown): Promise<T> {
  const r = await fetch(
      url,
      payload
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        : { cache: 'no-store' }
    ),
    v = await r.json();
  if (!r.ok)
    throw Object.assign(new Error(v.error ?? '요청을 처리하지 못했습니다.'), { next: v.next });
  return v;
}
export function CampaignPlanner({
  actorId,
  clientId,
  brief,
  owner,
  blocked,
}: {
  actorId: string;
  clientId: string;
  brief: StrategyBrief | undefined;
  owner: boolean;
  blocked: boolean;
}) {
  const [state, setState] = useState<State | null>(null),
    [form, setForm] = useState<LocalDraft | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [recovery, setRecovery] = useState<LocalDraft | null>(null);
  type PendingChange =
    | { kind: 'restore'; draft: LocalDraft; source: string }
    | { kind: 'clear'; version: number }
    | { kind: 'current'; entry: CampaignEntry };
  const [pendingChange, setPendingChange] = useState<PendingChange | null>(null),
    [confirmDraft, setConfirmDraft] = useState(false),
    [messageNext, setMessageNext] = useState<{ label: string; href: string } | null>(null),
    [progress, setProgress] = useState<{ since: number; preview: GenerationPreview | null } | null>(
      null
    );
  const [checkpoint, setCheckpoint] = useState<CampaignCheckpoint | null>(null);
  const [contentFeedback, setContentFeedback] = useState<ContentFeedbackRef[]>([]);
  const [requireSourceQuotes, setRequireSourceQuotes] = useState(true);
  const [proposalCount, setProposalCount] = useState(2),
    [proposalSources, setProposalSources] = useState<string[]>([]),
    [proposalFeedback, setProposalFeedback] = useState<{ id: string; version: number }[]>([]);
  const [viewVersion, setViewVersion] = useState<number | null>(null),
    [search, setSearch] = useState(''),
    [stageFilter, setStageFilter] = useState<PlanStage | 'all'>('all');
  const mounted = useRef(false),
    inflight = useRef(false),
    sequence = useRef(0),
    key = `cora-campaign-draft:${actorId}:${clientId}`;
  async function request<T>(payload: Record<string, unknown>, url = '/api/cora/campaign') {
    return api<T>(url, { ...payload, actorId, clientId });
  }
  async function refresh(history = '', version?: number) {
    const seq = ++sequence.current,
      v = await api<State>(
        '/api/cora/campaign?' +
          new URLSearchParams({
            actorId,
            clientId,
            ...(history ? { history } : {}),
            ...(version ? { version: String(version) } : {}),
          })
      );
    if (mounted.current && seq === sequence.current) setState(v);
    return v;
  }
  async function readCheckpoint() {
    const v = await api<CampaignCheckpoint>(
      '/api/cora/campaign?' + new URLSearchParams({ actorId, clientId, recovery: '1' })
    );
    if (mounted.current) setCheckpoint(v);
    return v;
  }
  useEffect(() => {
    mounted.current = true;
    if (owner)
      readCheckpoint().catch(e => {
        if (mounted.current) setMessage('기획 서버 복구함을 읽지 못했습니다. ' + e.message);
      });
    const params = new URLSearchParams(window.location.search),
      planId = params.get('planId'),
      raw = params.get('planVersion');
    const wanted =
      raw && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : undefined;
    refresh(
      params.get('clientId') === clientId && planId ? planId : '',
      params.get('clientId') === clientId && planId ? wanted : undefined
    )
      .then(v => {
        if (mounted.current && v.view) showSnapshot(v.view);
      })
      .catch(e => {
        if (mounted.current) setMessage(e.message);
      });
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const v = JSON.parse(raw);
        setRecovery(validateCampaignDraft(v));
      }
    } catch {
      setMessage('이 탭의 복구 기록을 읽지 못했습니다.');
    }
    return () => {
      mounted.current = false;
      sequence.current++;
    };
  }, [actorId, clientId]); // Parent keys this component by identity + client.
  useEffect(() => {
    setProposalSources(brief?.knowledge.map(k => k.id) ?? []);
    setProposalFeedback([]);
    setContentFeedback([]);
  }, [brief?.id]);
  function edit(next: LocalDraft) {
    if (viewVersion !== null) return;
    setForm(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      setMessage(
        '미저장 기획을 이 탭에 보관하지 못했습니다. 저장하거나 입력을 따로 보관해 주세요.'
      );
    }
  }
  function clearCache() {
    try {
      sessionStorage.removeItem(key);
      setRecovery(null);
    } catch {
      setMessage('서버 저장은 완료했지만 이 탭의 임시 보관본을 지우지 못했습니다.');
    }
  }
  async function act(fn: () => Promise<void>) {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setMessage('');
    setMessageNext(null);
    try {
      await fn();
    } catch (e) {
      if (mounted.current) {
        setMessage(e instanceof Error ? e.message : '작업 실패');
        setMessageNext((e as { next?: { label: string; href: string } }).next ?? null);
      }
    } finally {
      inflight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  function open(v: CampaignEntry) {
    if (dirty) {
      setMessage(
        '현재 기획 입력을 먼저 저장한 뒤 다른 후보를 열어 주세요. 미저장 입력은 이 탭에 보관됩니다.'
      );
      return;
    }
    setViewVersion(null);
    // Do not overwrite the previous candidate's recovery until the new one is edited.
    setForm({
      id: v.id,
      version: v.version,
      briefId: v.briefId,
      plan: v.plan,
      decision: v.decision,
    });
    act(async () => {
      await refresh(v.id);
    });
  }
  function showSnapshot(v: CampaignEntry) {
    setViewVersion(v.version);
    setForm({
      id: v.id,
      version: v.version,
      briefId: v.briefId,
      plan: v.plan,
      decision: v.decision,
    });
  }
  function viewPast(v: CampaignEntry) {
    if (dirty) {
      setMessage('미저장 입력을 먼저 저장한 뒤 기획 이력을 열어 주세요.');
      return;
    }
    showSnapshot(v);
  }
  function newPlan(index?: number) {
    if (!brief) return;
    if (dirty) {
      setMessage('현재 기획 입력을 먼저 저장한 뒤 새 후보를 작성해 주세요.');
      return;
    }
    setViewVersion(null);
    setForm({ id: '', version: 0, briefId: brief.id, plan: planSeed(brief, index), decision: '' });
  }
  const formBrief =
    state?.briefs.find(b => b.id === form?.briefId) ??
    (brief?.id === form?.briefId ? brief : undefined);
  const current = state?.entries.find(e => e.id === form?.id);
  const viewedStage =
    viewVersion === null
      ? current?.version === form?.version
        ? current?.stage
        : undefined
      : state?.history.find(h => h.id === form?.id && h.version === viewVersion)?.stage;
  const dirty =
    viewVersion === null &&
    !!form &&
    (!current ||
      JSON.stringify(form.plan) !== JSON.stringify(current.plan) ||
      form.decision !== current.decision ||
      form.version !== current.version);
  const update = (patch: Partial<ContentPlan>) => {
    if (form) edit({ ...form, plan: { ...form.plan, ...patch } });
  };
  const feedbackStale = proposalFeedback.some(
    ref =>
      !state?.entries.some(
        v =>
          v.id === ref.id &&
          v.version === ref.version &&
          v.briefId === brief?.id &&
          v.stage !== 'candidate'
      )
  );
  const term = search.normalize('NFC').trim().toLowerCase();
  const visible = state?.entries.filter(
    v =>
      (stageFilter === 'all' || v.stage === stageFilter) &&
      (!term ||
        [v.plan.title, v.plan.readerQuestion, v.plan.angle, v.decision].some(text =>
          text.normalize('NFC').toLowerCase().includes(term)
        ))
  );
  function applyRecoveredDraft(v: LocalDraft, source: string) {
    setViewVersion(null);
    setForm(v);
    let cached = true;
    try {
      sessionStorage.setItem(key, JSON.stringify(v));
    } catch {
      cached = false;
    }
    setRecovery(null);
    setMessage(
      (cached ? '' : '이 탭에 보관하지 못했습니다. 서버 사본을 유지하세요. ') +
        source +
        ' 입력을 복구했습니다. 원래 기획·브리프 버전을 유지하며 서버 저장본은 바꾸지 않습니다. 버전이 달라졌으면 저장 시 충돌을 알립니다.'
    );
  }
  function restoreDraft(v: LocalDraft, source: string) {
    if (form) {
      setPendingChange({ kind: 'restore', draft: v, source });
      return;
    }
    applyRecoveredDraft(v, source);
  }
  async function confirmChange() {
    const change = pendingChange;
    if (!change) return;
    if (change.kind === 'restore') {
      applyRecoveredDraft(change.draft, change.source);
      setPendingChange(null);
      return;
    }
    if (change.kind === 'clear') {
      const v = await request<CampaignCheckpoint>({
        action: 'checkpoint',
        operation: 'clear',
        recoveryVersion: change.version,
      });
      if (mounted.current) {
        setCheckpoint(v);
        setPendingChange(null);
        setMessage('서버 임시 보관본만 삭제했습니다. 현재 입력과 저장한 기획은 유지했습니다.');
      }
      return;
    }
    const v = change.entry;
    setForm({
      id: v.id,
      version: v.version,
      briefId: v.briefId,
      plan: v.plan,
      decision: v.decision,
    });
    setViewVersion(null);
    setPendingChange(null);
    await refresh(v.id);
    setMessage('현재 저장본을 열었습니다. 기존 임시 보관본은 유지합니다.');
  }
  /** 초안 생성 전 확인(질문 카드)을 통과한 뒤에만 AI를 부른다. */
  async function makeDraft(current: CampaignEntry) {
    // D40: 시작 직후 진행 패널에 적용 중인 규칙·자료를 보인다(실행 기록과 같은 함수로 고른 목록).
    setProgress({ since: Date.now(), preview: null });
    void fetch(
      '/api/cora/preparation?' +
        new URLSearchParams({
          preview: '1',
          clientId,
          campaignId: current.id,
          campaignVersion: String(current.version),
        })
    )
      .then(r => (r.ok ? r.json() : null))
      .then(p => {
        if (mounted.current && p) setProgress(x => x && { ...x, preview: p });
      })
      .catch(() => {});
    try {
      await makeDraftRun(current);
    } finally {
      if (mounted.current) setProgress(null);
    }
  }
  async function makeDraftRun(current: CampaignEntry) {
    const v = await request<{ run?: { id: string; state: string; error: string } }>(
      {
        action: 'generate',
        requestKey: `campaign:${current.id}:${current.version}`,
        campaign: { id: current.id, version: current.version },
      },
      '/api/cora/preparation'
    );
    if (v.run?.state !== 'succeeded')
      throw new Error(
        `제작 상태: ${v.run?.state ?? '확인 필요'}. ${v.run?.error ?? ''} 동일 버전은 자동 재호출하지 않습니다. 실행 이력을 확인하고 필요한 수정 후 새 버전으로 선택해 주세요.`
      );
    if (mounted.current)
      setMessage(
        `선택한 기획 v${current.version} 제작 ${v.run?.state === 'succeeded' ? '완료' : '상태 확인 필요'}. 아래 결과함에서 카드와 캡션을 검수하세요.`
      );
  }
  async function save(stage: PlanStage, decisionText?: string) {
    if (viewVersion !== null)
      throw new Error('이전 버전은 읽기 전용입니다. 현재 버전을 열어 수정해 주세요.');
    if (!form) throw new Error('후보를 먼저 작성해 주세요.');
    if (!form.id && stage !== 'candidate') throw new Error('먼저 후보를 저장해 주세요.');
    const decision = decisionText ?? form.decision;
    const v = await request<{ entry: CampaignEntry }>(
      form.id
        ? { action: 'update', id: form.id, version: form.version, plan: form.plan, stage, decision }
        : {
            action: 'create',
            briefId: form.briefId,
            requestKey: crypto.randomUUID(),
            plan: form.plan,
          }
    );
    if (!mounted.current) return;
    clearCache();
    setForm({
      id: v.entry.id,
      version: v.entry.version,
      briefId: v.entry.briefId,
      plan: v.entry.plan,
      decision: v.entry.decision,
    });
    await refresh(v.entry.id);
    setMessage(
      `기획 v${v.entry.version}을 ${labels[v.entry.stage]} 상태로 저장했습니다. 자동 실행·게시 승인이 아닙니다.` +
        (checkpoint?.payload
          ? ' 서버 임시 보관본은 별도로 남아 있습니다. 필요 없으면 직접 삭제하세요.'
          : '')
    );
  }
  return (
    <>
      <section>
        <h2>어떤 콘텐츠를 만들지 먼저 고르세요</h2>
        {!owner && (
          <p className="notice" role="note">
            {OWNER_ONLY_NOTE.campaign}
          </p>
        )}
        <p>
          확정한 시리즈에서 후보를 만들고 독자 질문·메시지·구성·출처를 다듬습니다. 선택한 버전만
          제작기에 전달하며 기존 반복 제작 설정은 바뀌지 않습니다.
        </p>
        {blocked && (
          <p className="notice">
            운영 입력의 미저장 변경을 먼저 저장·확정하세요. 현재 기획은 기존 확정 방향을 사용합니다.
          </p>
        )}
        {!brief ? null : (
          <>
            <p className="muted">
              확정 방향 v{brief.version} · {brief.createdAt}
            </p>
            <div className="row">
              <button disabled={!owner || busy || blocked} onClick={() => newPlan()}>
                직접 콘텐츠 후보 작성
              </button>
              {brief.proposal?.series.map((s, i) => (
                <button key={i} disabled={!owner || busy || blocked} onClick={() => newPlan(i)}>
                  {s.title}에서 후보 작성
                </button>
              ))}
            </div>
          </>
        )}
        {brief && (
          <details>
            <summary>AI가 콘텐츠 후보를 먼저 제안하게 하기</summary>
            <p>
              선택한 자료로 독자 질문·제목·메시지·구성·CTA 후보를 만듭니다. 카드나 영상 파일을
              만드는 호출과는 별개이며, 선택·수정 후 제작합니다.
            </p>
            <p className="muted">
              현재 활성 브랜드 기억 {state?.brandMemory.count ?? '확인 중'}개를 편집 취향으로
              반영합니다. 현재 브랜드 규칙이 우선이고, 콘텐츠 피드백은 아래에서 직접 선택한 것만
              이번 제안에 참고하고, 해제한 브랜드 기억은 포함하지 않습니다. 기억은 사실 출처가
              아닙니다.
            </p>
            <p className="muted">
              기획·준비·부분 수정 공통 호출: {state?.calls ?? '확인 중'} /{' '}
              {state?.callLimit ?? '확인 중'} · 동일 브리프·자료·제안 수·원문 인용 조건·브랜드
              기억은 기존 실행을 재사용합니다. 실패한 실행은 자동으로 재호출하지 않습니다.
            </p>
            <fieldset disabled={!owner || busy || blocked}>
              <label>
                <input
                  style={{ width: 'auto' }}
                  type="checkbox"
                  checked={requireSourceQuotes}
                  onChange={e => setRequireSourceQuotes(e.target.checked)}
                />{' '}
                모든 사용 출처의 정확 원문 인용 필수
              </label>
              <Note>
                <p>
                  기본으로 켜져 있습니다. 사용한 출처마다 원문 인용이 없거나 일치하지 않으면 후보
                  전체를 저장하지 않습니다. 원문 일치는 모든 주장에 대한 사실 검증이나 게시 승인이
                  아닙니다.
                </p>
              </Note>
              <label>
                AI 후보 수
                <select
                  aria-label="AI 기획 후보 수"
                  value={proposalCount}
                  onChange={e => setProposalCount(Number(e.target.value))}
                >
                  {[1, 2, 3].map(n => (
                    <option value={n} key={n}>
                      {n}개
                    </option>
                  ))}
                </select>
              </label>
              {brief.knowledge.map(k => (
                <label className="row" key={k.id}>
                  <input
                    style={{ width: 'auto' }}
                    type="checkbox"
                    aria-label={'기획 제안 자료 ' + k.title}
                    checked={proposalSources.includes(k.id)}
                    onChange={e =>
                      setProposalSources(
                        e.target.checked
                          ? [...proposalSources, k.id]
                          : proposalSources.filter(id => id !== k.id)
                      )
                    }
                  />
                  {k.title}
                </label>
              ))}
            </fieldset>
            <fieldset disabled={!owner || busy || blocked}>
              <legend>이번 제안에 참고할 이전 판단 · 선택 사항</legend>
              <p>
                선택한 기획의 판단 이유만 이번 제안에 전달합니다. 브랜드 영구 규칙이나 실제 성과로
                저장하지 않습니다. 최대 5개를 선택할 수 있습니다.
              </p>
              {state?.entries
                .filter(v => v.briefId === brief.id && v.stage !== 'candidate' && v.decision)
                .map(v => (
                  <label className="row" key={v.id}>
                    <input
                      style={{ width: 'auto' }}
                      type="checkbox"
                      aria-label={'다음 제안 판단 ' + v.plan.title}
                      checked={proposalFeedback.some(ref => ref.id === v.id)}
                      disabled={
                        !proposalFeedback.some(ref => ref.id === v.id) &&
                        proposalFeedback.length >= 5
                      }
                      onChange={e =>
                        setProposalFeedback(
                          e.target.checked
                            ? [...proposalFeedback, { id: v.id, version: v.version }]
                            : proposalFeedback.filter(ref => ref.id !== v.id)
                        )
                      }
                    />
                    <span>
                      {labels[v.stage]} · v{v.version} · {v.plan.title}
                      <small className="block">{v.decision}</small>
                    </span>
                  </label>
                ))}
              {!state?.entries.some(
                v => v.briefId === brief.id && v.stage !== 'candidate' && v.decision
              ) && (
                <p>판단 이유를 저장한 기획이 아직 없습니다. 이전 판단 없이도 제안할 수 있습니다.</p>
              )}
              {feedbackStale && (
                <p className="notice">
                  선택한 판단 버전이 바뀌었습니다. 이전 선택을 해제하고 최신 판단을 확인하세요.{' '}
                  <button onClick={() => setProposalFeedback([])}>판단 선택 비우기</button>
                </p>
              )}
            </fieldset>
            <CampaignContentFeedbackPicker
              key={actorId + ':' + clientId + ':' + brief.id}
              actorId={actorId}
              clientId={clientId}
              disabled={!owner || busy || blocked}
              selected={contentFeedback}
              onChange={setContentFeedback}
            />
            <button
              className="primary"
              disabled={
                !owner || busy || blocked || dirty || feedbackStale || !proposalSources.length
              }
              onClick={() =>
                act(async () => {
                  if (!state?.brandMemory)
                    throw new Error('현재 브랜드 기억 조건을 새로고침해 주세요.');
                  const brandMemoryHash = state.brandMemory.hash,
                    sourceIds = [...proposalSources].sort(),
                    bytes = await crypto.subtle.digest(
                      'SHA-256',
                      new TextEncoder().encode(
                        JSON.stringify({
                          count: proposalCount,
                          sourceIds,
                          requireSourceQuotes,
                          brandMemoryHash,
                          ...(contentFeedback.length
                            ? {
                                contentFeedback: [...contentFeedback].sort((a, b) =>
                                  a.id.localeCompare(b.id)
                                ),
                              }
                            : {}),
                          ...(proposalFeedback.length
                            ? {
                                feedback: [...proposalFeedback].sort((a, b) =>
                                  a.id.localeCompare(b.id)
                                ),
                              }
                            : {}),
                        })
                      )
                    ),
                    digest = Array.from(new Uint8Array(bytes))
                      .map(x => x.toString(16).padStart(2, '0'))
                      .join('')
                      .slice(0, 24);
                  const v = await request<{ run?: PreparationRun }>({
                    action: 'propose',
                    briefId: brief.id,
                    count: proposalCount,
                    sourceIds,
                    requireSourceQuotes,
                    brandMemoryHash,
                    feedback: proposalFeedback,
                    ...(contentFeedback.length ? { contentFeedback } : {}),
                    requestKey: `ideas:${brief.id}:${digest}`,
                  });
                  if (!mounted.current) return;
                  await refresh();
                  if (v.run?.state !== 'succeeded')
                    throw new Error(
                      `기획 제안 상태: ${v.run?.state ?? '확인 필요'}. ${v.run?.error ?? ''} 기존 후보는 유지하고 자동 재호출하지 않습니다.`
                    );
                  setMessage(
                    'AI 콘텐츠 후보를 저장했습니다. 아래 목록에서 기획을 열고 검수·수정한 뒤 선택하세요.'
                  );
                })
              }
            >
              AI 콘텐츠 기획 후보 제안 · 호출 1회
            </button>
          </details>
        )}
        {message && (
          <p role="status" className="notice">
            {message}
            {messageNext && (
              <>
                {' '}
                <a href={messageNext.href}>{messageNext.label}</a>
              </>
            )}
          </p>
        )}
        {pendingChange && (
          <div className="notice" role="region" aria-label="기획 입력 변경 확인">
            <h3>기획 입력 변경 확인</h3>
            <p>
              {pendingChange.kind === 'clear'
                ? '서버 임시 보관본만 삭제합니다. 현재 입력과 저장한 기획은 유지합니다.'
                : '편집기의 현재 입력을 교체합니다. 자동으로 합쳐지지 않으므로 필요한 내용은 먼저 따로 보관하세요. 서버 임시 보관본과 저장한 기획은 유지합니다.'}
            </p>
            <div className="row">
              <button disabled={busy} onClick={() => act(confirmChange)}>
                확인 후 진행
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setPendingChange(null);
                  setMessage('변경을 취소했습니다. 현재 입력과 서버 사본을 유지했습니다.');
                }}
              >
                현재 입력 유지
              </button>
            </div>
          </div>
        )}

        {owner && (
          <div className="notice" aria-label="기획 서버 복구함">
            <p>기획 서버 복구함 · {checkpoint ? '사본 v' + checkpoint.version : '확인 전'}</p>
            <p>
              이 브랜드의 미저장 입력을 직접 보관하면 같은 로그인으로 다른 기기에서도 복구할 수
              있습니다. 소유자만 접근하며 사본은 30일간 보관합니다. 기획 선택·브랜드 규칙·자동 제작
              설정은 바뀌지 않습니다.
            </p>
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await readCheckpoint();
                  setMessage('서버 복구함을 확인했습니다. 현재 입력은 유지했습니다.');
                })
              }
            >
              기획 서버 사본 확인
            </button>
            {checkpoint?.payload && (
              <>
                <p>
                  {checkpoint.payload.plan.title || '제목 작성 중'} · 원래 기획 v
                  {checkpoint.payload.version} · {checkpoint.updatedAt}
                </p>
                <div className="row">
                  <button
                    disabled={busy}
                    onClick={() => restoreDraft(checkpoint.payload!, '서버 사본의')}
                  >
                    서버 미저장 기획 복구
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => setPendingChange({ kind: 'clear', version: checkpoint.version })}
                  >
                    기획 서버 사본 삭제
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {recovery && (
          <div className="notice">
            <p>
              미저장 기획 입력이 이 탭에 남아 있습니다. 서버 사본과 별개이며 다른 기기에는 전달되지
              않습니다.
            </p>
            <button disabled={!owner || busy} onClick={() => restoreDraft(recovery, '이 탭의')}>
              미저장 기획 복구
            </button>
          </div>
        )}
      </section>
      {form && (
        <section aria-label="콘텐츠 기획 편집">
          <h2>
            {viewVersion !== null
              ? '저장된 기획 버전 · 읽기 전용'
              : form.id
                ? '기획 수정'
                : '새 콘텐츠 후보'}
          </h2>
          <p className="muted">
            기획 v{form.version} ·{' '}
            {viewedStage ? labels[viewedStage] : form.id ? '저장본 상태 확인 필요' : '미저장'}
            {dirty ? ' · 미저장 변경 있음' : ''} · 출처 브리프 v{formBrief?.version ?? '확인 필요'}
          </p>
          <CampaignCandidateContext
            entry={{
              briefId: form.briefId,
              brandVersion: current?.brandVersion ?? formBrief?.brandVersion ?? 0,
              plan: form.plan,
            }}
            briefs={state?.briefs ?? []}
          />
          {viewVersion === null && current && form.version !== current.version && (
            <div className="notice">
              <p>
                복구 입력의 원래 기획은 v{form.version}입니다. 현재 저장본 v{current.version}과 달라
                그대로 덮어쓸 수 없습니다. 필요한 입력은 먼저 서버 사본으로 보관하거나 따로
                복사하세요.
              </p>
              <details>
                <summary>현재 저장본과 비교</summary>
                <p>
                  {current.plan.title} · {labels[current.stage]}
                </p>
                <p className="whitespace-pre-wrap">{current.plan.readerQuestion}</p>
                <p className="whitespace-pre-wrap">{current.plan.angle}</p>
                <p className="whitespace-pre-wrap">{current.plan.outline}</p>
                <p className="whitespace-pre-wrap">{current.plan.captionNotes}</p>
                <p className="whitespace-pre-wrap">{current.decision}</p>
              </details>
              <button
                disabled={busy}
                onClick={() => setPendingChange({ kind: 'current', entry: current })}
              >
                현재 저장본으로 교체
              </button>
            </div>
          )}
          <fieldset disabled={!owner || busy || viewVersion !== null || !!pendingChange}>
            <label>
              제목
              <input
                aria-label="기획 제목"
                maxLength={80}
                value={form.plan.title}
                onChange={e => update({ title: e.target.value })}
              />
            </label>
            <label>
              독자가 해결하려는 질문
              <textarea
                aria-label="독자 질문"
                maxLength={500}
                value={form.plan.readerQuestion}
                onChange={e => update({ readerQuestion: e.target.value })}
              />
            </label>
            <label>
              핵심 메시지·관점
              <textarea
                aria-label="핵심 메시지"
                maxLength={1000}
                value={form.plan.angle}
                onChange={e => update({ angle: e.target.value })}
              />
            </label>
            <label>
              장별 구성 또는 장면 순서
              <textarea
                aria-label="기획 구성"
                maxLength={3000}
                value={form.plan.outline}
                onChange={e => update({ outline: e.target.value })}
              />
            </label>
            <label>
              캡션·CTA·확인할 반응
              <textarea
                aria-label="캡션 지시"
                maxLength={1000}
                value={form.plan.captionNotes}
                onChange={e => update({ captionNotes: e.target.value })}
              />
            </label>
            <div className="row">
              <label>
                형식
                <select
                  aria-label="기획 형식"
                  value={form.plan.format}
                  onChange={e => update({ format: e.target.value as ContentPlan['format'] })}
                >
                  <option value="carousel">카드뉴스·캐러셀</option>
                  <option value="short_video">숏폼 영상 · 제작 연결 대기</option>
                </select>
              </label>
              <label>
                제작 수량
                <input
                  aria-label="기획 제작 수량"
                  type="number"
                  min={1}
                  max={3}
                  value={form.plan.count}
                  onChange={e => update({ count: Number(e.target.value) })}
                />
              </label>
              {form.plan.format === 'carousel' && (
                <label>
                  카드 장수
                  <input
                    aria-label="기획 카드 장수"
                    type="number"
                    min={2}
                    max={8}
                    value={form.plan.slideCount}
                    onChange={e => update({ slideCount: Number(e.target.value) })}
                  />
                </label>
              )}
            </div>
            <h3>제작에 쓸 사실 자료</h3>
            {formBrief?.knowledge.map(k => (
              <label key={k.id} className="row">
                <input
                  style={{ width: 'auto' }}
                  type="checkbox"
                  checked={form.plan.sourceIds.includes(k.id)}
                  onChange={e =>
                    update({
                      sourceIds: e.target.checked
                        ? [...form.plan.sourceIds, k.id]
                        : form.plan.sourceIds.filter(id => id !== k.id),
                      ...(!e.target.checked
                        ? {
                            sourceQuotes: (form.plan.sourceQuotes ?? []).filter(
                              q => q.sourceId !== k.id
                            ),
                          }
                        : {}),
                    })
                  }
                />
                {k.title}
                <details>
                  <summary>원문과 출처</summary>
                  <p className="whitespace-pre-wrap">{k.text}</p>
                  {k.url && (
                    <a href={k.url} target="_blank" rel="noreferrer">
                      원문 확인 ↗
                    </a>
                  )}
                </details>
              </label>
            ))}
            <details>
              <summary>
                기획 근거로 사용할 원문 인용 ({form.plan.sourceQuotes?.length ?? 0}개)
              </summary>
              <p>
                선택한 확정 자료의 문장을 그대로 붙여 넣으세요. 출처당 1000자 이내이며 빈 입력은
                인용 제거입니다. 저장 시 원문 일치를 확인합니다. 인용이 일치해도 주장의
                사실성·기획의 적합성이나 성과를 검증한 것은 아닙니다.
              </p>
              {formBrief?.knowledge
                .filter(k => form.plan.sourceIds.includes(k.id))
                .map(k => (
                  <label key={k.id}>
                    {k.title} · 원문 인용
                    <textarea
                      aria-label={k.title + ' 원문 인용'}
                      maxLength={1000}
                      value={form.plan.sourceQuotes?.find(q => q.sourceId === k.id)?.quote ?? ''}
                      onChange={e =>
                        update({
                          sourceQuotes: [
                            ...(form.plan.sourceQuotes ?? []).filter(q => q.sourceId !== k.id),
                            ...(e.target.value.trim()
                              ? [{ sourceId: k.id, quote: e.target.value }]
                              : []),
                          ],
                        })
                      }
                    />
                  </label>
                ))}
              {!form.plan.sourceQuotes?.length && (
                <p className="muted">
                  원문 인용이 아직 없습니다. 기존 기획은 자동 채우지 않습니다.
                </p>
              )}
            </details>
            <p className="muted">
              제목·메시지·구성은 편집 지시입니다. 사실로 사용할 수 있는 자료는 위에서 선택한
              출처뿐입니다.
            </p>
          </fieldset>
          {viewVersion === null && (
            <div className="row">
              <button
                disabled={!owner || busy || !checkpoint || !formBrief}
                onClick={() =>
                  act(async () => {
                    const v = await request<CampaignCheckpoint>({
                      action: 'checkpoint',
                      operation: 'put',
                      recoveryVersion: checkpoint!.version,
                      recovery: form,
                    });
                    if (mounted.current) {
                      setCheckpoint(v);
                      setMessage(
                        '미저장 기획을 서버 사본으로 보관했습니다. 후보 저장·선택·제작은 실행하지 않았습니다.'
                      );
                    }
                  })
                }
              >
                미저장 기획 서버에 보관
              </button>
              <span className="muted">
                제목·수량·출처 선택이 미완성이어도 입력 사본은 보관할 수 있습니다.
              </span>
            </div>
          )}
          <div className="row">
            <button
              disabled={!owner || busy || viewVersion !== null || (!form.id && blocked)}
              onClick={() => act(() => save('candidate'))}
            >
              후보로 저장
            </button>
          </div>
          {/* D26: 선택·보류·제외는 질문 카드로. 고르기 전에는 '정하기'가 꺼져 있고, 선택과 이유는 한 기록(판단 이유)으로 남는다. */}
          {form.id &&
            viewVersion === null &&
            (() => {
              const unverified = [
                ...(!form.plan.sourceIds.length ? ['사실 자료 없음'] : []),
                ...(!form.plan.sourceQuotes?.length ? ['원문 인용 없음'] : []),
                ...(dirty ? ['저장 안 된 수정'] : []),
              ];
              return (
                <QuestionCard
                  key={form.id + ':' + form.version}
                  disabled={!owner || busy}
                  submitLabel="정하기"
                  onSubmit={answers =>
                    act(async () => {
                      const a = answers[0];
                      if (a.value === 'selected' && blocked)
                        throw new Error(
                          '운영 입력의 미저장 변경을 먼저 저장·확정한 뒤 선택해 주세요.'
                        );
                      await save(a.value as PlanStage, a.text.trim() || form.decision);
                    })
                  }
                  pages={[
                    {
                      question: '이 후보를 어떻게 할까요?',
                      options: [
                        {
                          value: 'selected',
                          label: '이 기획 선택',
                          recommended: !unverified.length,
                          unverified,
                          hint: '선택한 버전만 제작에 넘어가요',
                        },
                        { value: 'held', label: '보류', hint: '나중에 다시 볼게요' },
                        { value: 'excluded', label: '제외', hint: '이번 방향과 맞지 않아요' },
                      ],
                      freeText: {
                        label: '이유 (선택) · 다음 기획 제안에 참고할 수 있어요',
                        placeholder: form.decision || '예: 독자 질문이 구체적이라 선택',
                        max: 1000,
                      },
                    },
                  ]}
                />
              );
            })()}
          {viewVersion === null &&
            current?.stage === 'selected' &&
            confirmDraft &&
            current.plan.format === 'carousel' && (
              <div className="mt-4">
                <QuestionCard
                  key={'draft:' + current.id + ':' + current.version}
                  disabled={!owner || busy}
                  submitLabel="카드·캡션 만들기 · AI 1회"
                  onSkip={() => setConfirmDraft(false)}
                  skipLabel="취소"
                  pages={[
                    {
                      question: `카드 ${current.plan.slideCount}장 · ${current.plan.count}묶음으로 만들까요?`,
                      options: [
                        { value: 'ok', label: '이대로 만들기', recommended: true },
                        { value: 'change', label: '장수·수량 먼저 바꾸기' },
                      ],
                    },
                    {
                      question: `사실 자료 ${current.plan.sourceIds.length}개만 근거로 씁니다. 맞나요?`,
                      options: [
                        {
                          value: 'ok',
                          label: '맞아요',
                          recommended: !!current.plan.sourceQuotes?.length,
                          unverified: current.plan.sourceQuotes?.length ? [] : ['원문 인용 없음'],
                        },
                        { value: 'change', label: '자료 다시 고르기' },
                      ],
                    },
                  ]}
                  onSubmit={answers => {
                    setConfirmDraft(false);
                    if (answers.some(a => a.value === 'change')) {
                      setMessage(
                        '위 기획에서 장수·자료를 고친 뒤 후보로 저장하고 다시 선택해 주세요. AI는 부르지 않았습니다.'
                      );
                      return;
                    }
                    void act(async () => {
                      await makeDraft(current);
                    });
                  }}
                />
              </div>
            )}
          {progress && <GenerationProgress since={progress.since} preview={progress.preview} />}
          {viewVersion === null && current?.stage === 'selected' && (
            <div className="row mt-4">
              {current.plan.format === 'carousel' && (
                <p className="muted" style={{ width: '100%' }}>
                  AI 카드 문안: 제목 {selectedCopyContract.headlineMax}자, 첫 장 본문{' '}
                  {selectedCopyContract.firstBodyMax}자, 이후 본문 {selectedCopyContract.bodyMax}자,
                  캡션 {selectedCopyContract.captionMax}자 이내. 같은 카드 반복이나 길이 초과가
                  있으면 전체 묶음을 저장하지 않습니다. 기존 결과를 고치거나 자동 재시도하지
                  않습니다. 사실·브랜드 적합성은 따로 검토하세요.
                </p>
              )}
              <GatedButton
                className="primary"
                busy={busy || confirmDraft}
                onClick={() => setConfirmDraft(true)}
                gate={firstGate([
                  [!owner, { reason: '브랜드 소유자만 카드·캡션 제작을 요청할 수 있어요.' }],
                  [
                    current.plan.format !== 'carousel',
                    { reason: '카드 형식 기획만 카드·캡션으로 만들 수 있어요.' },
                  ],
                  [
                    dirty,
                    {
                      reason:
                        '저장하지 않은 기획 수정이 있어요. 후보로 저장한 뒤 다시 선택해 주세요.',
                    },
                  ],
                  [
                    blocked,
                    {
                      reason: '운영 입력에 저장하지 않은 변경이 있어요.',
                      next: { label: '운영 입력으로', href: '/workspace?tab=campaign' },
                    },
                  ],
                  [
                    current.briefId !== brief?.id,
                    {
                      reason:
                        '최신 전략 브리프로 만든 기획이 아니에요. 최신 브리프로 후보를 다시 만들어 주세요.',
                    },
                  ],
                ])}
              >
                선택한 버전으로 카드·캡션 만들기
              </GatedButton>
              {!dirty && !busy && (
                <a
                  href={
                    '/api/cora/campaign?' +
                    new URLSearchParams({
                      actorId,
                      clientId,
                      history: current.id,
                      version: String(current.version),
                      download: '1',
                    })
                  }
                >
                  제작 요청 JSON 내보내기
                </a>
              )}
              <a href={'/prepare?clientId=' + encodeURIComponent(clientId)}>콘텐츠 결과함 열기 →</a>
              <a href={'/workspace?tab=executions&clientId=' + encodeURIComponent(clientId)}>
                실행 기록·실패 상태 확인 →
              </a>
            </div>
          )}
          {form.id && (
            <CampaignResultLinks
              key={actorId + ':' + clientId + ':' + form.id + ':' + form.version}
              actorId={actorId}
              clientId={clientId}
              planId={form.id}
              version={form.version}
              blocked={busy || blocked || dirty}
            />
          )}
          {viewVersion !== null && (
            <div className="notice">
              <p>
                저장된 기획 버전의 원문입니다. 현재 수정본이나 현재 승인 상태와 구분해서 확인하세요.
              </p>
              {current && (
                <button disabled={busy} onClick={() => open(current)}>
                  현재 기획 버전 열기
                </button>
              )}
            </div>
          )}
          {state && state.history.length > 0 && (
            <details className="mt-4">
              <summary>기획 수정·판단 이력 ({state.history.length})</summary>
              {state.history
                .filter(h => h.id === form.id)
                .map(h => (
                  <div className="bubble" key={h.version}>
                    <b>
                      v{h.version} · {labels[h.stage]} · {h.plan.title}
                    </b>
                    <p>
                      {h.updatedAt} · {h.decision || '최초 후보'}
                    </p>
                    <p className="whitespace-pre-wrap">{h.plan.outline}</p>
                    <button disabled={busy} onClick={() => viewPast(h)}>
                      v{h.version} 원문 열기
                    </button>
                  </div>
                ))}
            </details>
          )}
        </section>
      )}
      {/* 레이아웃 리뉴얼(10/31): 후보 목록과 제작 요청함은 이어지는 일이라 나란히 */}
      <div className="ws-cols">
        <div className="ws-col">
          <section>
            <h2>콘텐츠 후보 목록</h2>
            {!!state?.entries.length && (
              <>
                <div className="row">
                  <label>
                    후보 검색
                    <input
                      aria-label="콘텐츠 후보 검색"
                      value={search}
                      onChange={e => setSearch(e.target.value)}
                      placeholder="제목·질문·메시지·판단 이유"
                    />
                  </label>
                  <label>
                    판단 상태
                    <select
                      aria-label="콘텐츠 후보 상태"
                      value={stageFilter}
                      onChange={e => setStageFilter(e.target.value as PlanStage | 'all')}
                    >
                      <option value="all">전체</option>
                      {Object.entries(labels).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="muted">
                  최근 저장 기획 최대 200개 중 {visible?.length ?? 0}개 표시 · 자동 순위나 성과
                  평가가 아닙니다.
                </p>
                <button
                  disabled={busy}
                  onClick={() =>
                    act(async () => {
                      await refresh(form?.id, viewVersion ?? undefined);
                    })
                  }
                >
                  기획 저장본 새로고침
                </button>
              </>
            )}
            {state && !state.entries.length && (
              <div className="ui-empty">
                <p className="ui-empty-title">아직 콘텐츠 후보가 없어요</p>
                <p>확정 방향에서 첫 후보를 작성하면 여기에 모여요.</p>
              </div>
            )}
            {state && state.entries.length > 0 && !visible?.length && (
              <p>검색과 상태에 맞는 기획이 없습니다.</p>
            )}
            {visible?.map(v => (
              <div className="bubble" key={v.id}>
                <span className="tag">
                  {labels[v.stage]} · v{v.version} ·{' '}
                  {v.plan.format === 'carousel' ? '캐러셀' : '숏폼'} ·{' '}
                  {state?.proposals.some(
                    r => Array.isArray(r.data.planIds) && r.data.planIds.includes(v.id)
                  )
                    ? 'AI 초안'
                    : '기획'}
                </span>
                <p className="plan-angle">{planAngleLine(v.plan.angle) || '기획 의도 미작성'}</p>
                <h3 className="mt-3">{v.plan.title}</h3>
                <CampaignCandidateContext entry={v} briefs={state?.briefs ?? []} />
                <details>
                  <summary>독자 질문·메시지 전체</summary>
                  <p>독자 질문: {v.plan.readerQuestion || '작성되지 않음'}</p>
                  <p>메시지·추천 근거: {v.plan.angle || '작성되지 않음'}</p>
                </details>
                <p className="muted">
                  {v.decision || '아직 선택하지 않음'}
                  {v.briefId !== brief?.id ? ' · 이전 브리프, 새 방향으로 재기획 필요' : ''}
                </p>
                <button disabled={busy} onClick={() => open(v)}>
                  기획 열기
                </button>
              </div>
            ))}
            {!!state?.proposals.length && (
              <details>
                <summary>AI 기획 제안 실행 기록</summary>
                {state.proposals.map(r => (
                  <div className="bubble" key={r.id}>
                    <p>
                      {r.createdAt} ·{' '}
                      {r.state === 'succeeded'
                        ? '후보 저장'
                        : r.state === 'failed'
                          ? '실패'
                          : r.state === 'running'
                            ? '처리 중'
                            : '확인 필요'}
                      {r.error ? ' · ' + r.error : ''}
                    </p>
                    <p>
                      이번 실행에 선택한 콘텐츠 피드백{' '}
                      {Array.isArray(r.data.contentFeedbackRefs)
                        ? r.data.contentFeedbackRefs.length
                        : 0}
                      개 · 원문은 실행 기록에 복사하지 않습니다.
                    </p>
                    <p>
                      실행 당시 원문 인용 필수:{' '}
                      {r.data.requireSourceQuotes === true ? '사용' : '미사용 또는 과거 기록 없음'}
                    </p>
                    {r.data.brandMemorySnapshot &&
                    typeof r.data.brandMemorySnapshot === 'object' &&
                    Number.isSafeInteger(
                      (r.data.brandMemorySnapshot as { count?: number }).count
                    ) ? (
                      <p>
                        실행 당시 활성 브랜드 기억{' '}
                        {(r.data.brandMemorySnapshot as { count: number }).count}개 · 원문은 실행
                        기록에 저장하지 않습니다.
                      </p>
                    ) : (
                      <p>
                        당시 브랜드 기억 반영 수는 기록되지 않았습니다. 현재 기억으로 채우지
                        않습니다.
                      </p>
                    )}
                    {Array.isArray(r.data.editorialFeedback) &&
                      r.data.editorialFeedback.length > 0 && (
                        <details>
                          <summary>
                            이번 제안에 전달한 판단 ({r.data.editorialFeedback.length})
                          </summary>
                          {(
                            r.data.editorialFeedback as {
                              id: string;
                              version: number;
                              stage: PlanStage;
                              title: string;
                              decision: string;
                            }[]
                          ).map(v => (
                            <p key={v.id}>
                              v{v.version} · {labels[v.stage]} · {v.title}
                              <br />
                              {v.decision}
                            </p>
                          ))}
                        </details>
                      )}
                  </div>
                ))}
              </details>
            )}
          </section>
        </div>
        <div className="ws-col">
          <ProductionRequestQueue
            key={actorId + ':' + clientId}
            actorId={actorId}
            clientId={clientId}
            owner={owner}
            selected={viewVersion === null && current?.stage === 'selected' ? current : null}
            blocked={blocked || dirty || busy}
          />
        </div>
      </div>
    </>
  );
}
