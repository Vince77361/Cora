'use client';
import { Note } from './note';
import { useEffect, useRef, useState } from 'react';
import type { AccessibleClient } from '@/lib/cora/clients';
import type { StrategyProfile } from '@/lib/cora/strategy-model';
import {
  brandFields,
  validateBrandChoices,
  validateManualMemory,
  type BrandChoice,
  type BrandReview,
  type ReviewSource,
  type BrandField,
} from '@/lib/cora/brand-review-model';
import { BrandSourceDraft } from './brand-source-draft';
type Props = {
  actorId: string;
  client: AccessibleClient;
  profile: StrategyProfile;
  blocked: boolean;
  onApplied: () => Promise<unknown>;
};
export function BrandReviewPanel({ actorId, client, profile, blocked, onApplied }: Props) {
  const [dialogueSources, setDialogueSources] = useState<ReviewSource[]>([]),
    [manualSource, setManualSource] = useState(''),
    [manualField, setManualField] = useState<BrandField>('avoid'),
    [manualQuote, setManualQuote] = useState(''),
    [manualValue, setManualValue] = useState('');
  const [reviews, setReviews] = useState<BrandReview[]>([]),
    [choices, setChoices] = useState<Record<string, BrandChoice[]>>({}),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [note, setNote] = useState(''),
    [cacheError, setCacheError] = useState(false);
  const live = useRef(true),
    seq = useRef(0),
    saved = useRef(''),
    key = `cora-brand-review:${actorId}:${client.id}`,
    local = JSON.stringify(choices),
    owner = client.access === 'owner';
  useEffect(() => {
    live.current = true;
    try {
      const m = sessionStorage.getItem(key + ':manual');
      if (m) {
        const v = validateManualMemory(JSON.parse(m));
        setManualSource(v.sourceId);
        setManualField(v.field);
        setManualQuote(v.quote);
        setManualValue(v.value);
      }
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const v = validateBrandChoices(JSON.parse(raw));
        setChoices(v);
        saved.current = JSON.stringify(v);
      }
    } catch {
      setCacheError(true);
    }
    setReady(true);
    return () => {
      live.current = false;
      ++seq.current;
    };
  }, [key]);
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(key, local);
      saved.current = local;
      setCacheError(false);
    } catch {
      setCacheError(true);
    }
  }, [key, ready, local]);
  useEffect(() => {
    if (!ready) return;
    try {
      sessionStorage.setItem(
        key + ':manual',
        JSON.stringify({
          sourceId: manualSource,
          field: manualField,
          quote: manualQuote,
          value: manualValue,
        })
      );
    } catch {
      setCacheError(true);
    }
  }, [ready, key, manualSource, manualField, manualQuote, manualValue]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if ((Object.keys(choices).length && saved.current !== local) || (manualValue && cacheError)) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [local, choices, manualValue, cacheError]);
  async function request<T>(body?: Record<string, unknown>) {
    const r = await fetch(
      body
        ? '/api/cora/strategy'
        : '/api/cora/strategy?' +
            new URLSearchParams({ actorId, clientId: client.id, brandReview: '1' }),
      body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...body, actorId, clientId: client.id }),
          }
        : { cache: 'no-store' }
    );
    const v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '브랜드 검수 요청 실패');
    return v as T;
  }
  async function reload() {
    const n = ++seq.current,
      v = await request<{ reviews: BrandReview[]; dialogueSources: ReviewSource[] }>();
    if (!live.current || n !== seq.current) return;
    setReviews(v.reviews);
    setDialogueSources(v.dialogueSources);
    return v.reviews;
  }
  useEffect(() => {
    if (owner)
      void reload().catch(e => {
        if (live.current) setNote(e.message);
      });
  }, [actorId, client.id, client.version, profile.version, owner]);
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setNote('');
    try {
      await fn();
    } catch (e) {
      if (live.current) setNote(e instanceof Error ? e.message : '요청 실패');
    } finally {
      if (live.current) setBusy(false);
    }
  }
  const pending = reviews.some(t => t.status === 'running');
  useEffect(() => {
    if (!owner || !pending) return;
    const timer = setInterval(() => {
      void reload().catch(e => {
        if (live.current) setNote(e.message);
      });
    }, 3000);
    return () => clearInterval(timer);
  }, [owner, pending, actorId, client.id]);
  function rows(t: BrandReview) {
    return (t.result?.changes ?? []).map(c => {
      const applied = t.applied.find(x => x.field === c.field),
        cached = choices[t.id]?.find(x => x.field === c.field);
      return {
        field: c.field,
        value: applied?.after ?? cached?.value ?? c.value,
        selected: !!applied || (cached?.selected ?? false),
      };
    });
  }
  function change(t: BrandReview, i: number, v: Partial<BrandChoice>) {
    const values = rows(t).map((r, n) => (n === i ? { ...r, ...v } : r));
    setChoices(current =>
      Object.fromEntries(
        Object.entries({ ...current, [t.id]: values }).filter(([id]) =>
          reviews.some(t => t.id === id)
        )
      )
    );
  }
  function discard(id: string) {
    setChoices(current => Object.fromEntries(Object.entries(current).filter(([k]) => id !== k)));
  }
  return (
    <section aria-label="브랜드 프로필과 기억 검수">
      <h2>브랜드 소개 다듬기</h2>
      {owner && (
        <a
          href={
            '/api/cora/strategy?' +
            new URLSearchParams({ actorId, clientId: client.id, export: 'brand-review' })
          }
          download
        >
          바꾼 기록 내려받기(JSON)
        </a>
      )}
      <p>
        올린 자료나 AI와 나눈 대화에서 브랜드의 말투·주제·피할 말을 뽑아 <b>제안</b>으로 만들어요.
        제안 가운데 체크한 항목만 브랜드 규칙에 들어가요. 브랜드 이름을 바꿔도 새 브랜드가 생기지는
        않아요.
      </p>
      {!owner ? (
        <p className="notice">브랜드 규칙은 이 브랜드를 만든 사람만 바꿀 수 있어요.</p>
      ) : (
        <>
          {blocked && (
            <p className="notice">미저장 운영 입력·자료·시리즈·임시 보관본을 먼저 확인하세요.</p>
          )}
          {cacheError && (
            <p role="status" className="notice">
              미저장 브랜드 수정안을 이 탭에 보관하지 못했습니다. 입력을 따로 복사해 주세요.
            </p>
          )}
          {note && (
            <p role="status" className="notice">
              {note}
            </p>
          )}
          <BrandSourceDraft
            key={actorId + ':' + client.id}
            actorId={actorId}
            client={client}
            sources={profile.draft.knowledge.filter(x => x.enabled)}
            disabled={busy || pending || blocked}
            onSave={v =>
              run(async () => {
                await request({
                  action: 'brand-from-knowledge',
                  requestKey: crypto.randomUUID(),
                  ...v,
                  version: profile.version,
                  brandVersion: client.version,
                });
                if (live.current) {
                  await reload();
                  setNote(
                    '자료에서 직접 작성한 브랜드 후보를 저장했습니다. 아래에서 검토한 뒤 선택 반영하세요.'
                  );
                }
              })
            }
          />
          <details className="action-disclosure">
            <summary>직접 쓰기: 대화에서 내가 한 말을 골라 규칙으로 남기기 (AI 안 씀)</summary>
            <p>
              AI가 실패해도 직접 할 수 있어요. 대화에서 내가 한 말을 고르고, 브랜드 규칙으로 남길
              글을 적으세요. 저장하면 아래 제안 목록에 들어가고, 거기서 '넣기'를 눌러야 규칙이
              바뀌어요.
            </p>
            <label>
              대화 원문
              <select
                aria-label="기억할 대화 원문"
                value={manualSource}
                disabled={busy || blocked}
                onChange={e => {
                  setManualSource(e.target.value);
                  setManualQuote(
                    dialogueSources.find(s => s.id === e.target.value)?.text.slice(0, 700) ?? ''
                  );
                }}
              >
                <option value="">대화를 선택하세요</option>
                {dialogueSources.map(s => (
                  <option key={s.id} value={s.id}>
                    {s.text.slice(0, 60)}
                  </option>
                ))}
              </select>
            </label>
            {manualSource && (
              <blockquote>{dialogueSources.find(s => s.id === manualSource)?.text}</blockquote>
            )}
            <label>
              기억할 규칙
              <select
                aria-label="직접 기억할 브랜드 필드"
                value={manualField}
                disabled={busy || blocked}
                onChange={e => setManualField(e.target.value as BrandField)}
              >
                {(['voice', 'pillars', 'avoid', 'visualRules'] as const).map(f => (
                  <option value={f} key={f}>
                    {brandFields[f].label}
                  </option>
                ))}
              </select>
            </label>
            <p>현재 규칙: {client[manualField] || '입력 없음'}</p>
            <label>
              대화에서 고른 내 말(그대로 복사)
              <textarea
                aria-label="직접 기억의 원문 인용"
                maxLength={700}
                value={manualQuote}
                disabled={busy || blocked}
                onChange={e => setManualQuote(e.target.value)}
              />
            </label>
            <label>
              규칙으로 남길 글(지금 규칙에서 남길 내용도 함께)
              <textarea
                aria-label="직접 기억할 규칙"
                maxLength={brandFields[manualField].max}
                value={manualValue}
                disabled={busy || blocked}
                onChange={e => setManualValue(e.target.value)}
              />
            </label>
            <button
              disabled={
                busy ||
                pending ||
                blocked ||
                !manualSource ||
                manualQuote.trim().length < 5 ||
                !manualValue.trim()
              }
              onClick={() =>
                run(async () => {
                  await request({
                    action: 'brand-from-dialogue',
                    requestKey: crypto.randomUUID(),
                    sourceId: manualSource,
                    quote: manualQuote,
                    field: manualField,
                    value: manualValue,
                    version: profile.version,
                    brandVersion: client.version,
                  });
                  if (live.current) {
                    await reload();
                    setManualValue('');
                    setNote(
                      "직접 쓴 규칙을 제안 목록에 저장했어요. 아래에서 체크하고 '브랜드 규칙에 넣기'를 눌러 주세요."
                    );
                  }
                })
              }
            >
              직접 쓴 규칙을 제안으로 저장
            </button>
          </details>
          <div className="row">
            <button
              disabled={
                !ready ||
                busy ||
                pending ||
                blocked ||
                !profile.draft.knowledge.some(x => x.enabled)
              }
              onClick={() =>
                run(async () => {
                  await request({
                    action: 'brand-propose',
                    kind: 'profile',
                    version: profile.version,
                    brandVersion: client.version,
                    requestKey: crypto.randomUUID(),
                  });
                  if (live.current) await reload();
                })
              }
            >
              AI: 올린 자료로 브랜드 소개 제안 받기
            </button>
            <button
              disabled={!ready || busy || pending || blocked}
              onClick={() =>
                run(async () => {
                  await request({
                    action: 'brand-propose',
                    kind: 'memory',
                    version: profile.version,
                    brandVersion: client.version,
                    requestKey: crypto.randomUUID(),
                  });
                  if (live.current) await reload();
                })
              }
            >
              AI: 대화에서 내 취향 찾아 제안 받기
            </button>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await reload();
                  setNote('제안 목록을 다시 불러왔어요. 고치던 글은 그대로예요.');
                })
              }
            >
              제안 목록 새로고침
            </button>
          </div>
          <p>
            AI는 대화에서 <b>내가 직접 한 말</b>만 골라 지금 규칙 뒤에 붙여요. 제안을 받기만 해서는
            규칙이 바뀌지 않아요. 서로 부딪히는 말은 직접 정리해 주세요.
          </p>
          <Note>
            <p>
              AI 제안 받기는 누를 때마다 AI를 1회 써요(하루 한도 안, 실패해도 다시 보내지 않아요).
              규칙에 넣으면 브랜드 규칙이 새 버전이 되고, 이미 만든 콘텐츠·확정한 운영 방향은 바뀌지
              않아요. 다음 콘텐츠를 만들기 전에 운영 방향을 다시 확정해 주세요.
            </p>
          </Note>
          {!reviews.length && (
            <p className="bubble">
              아직 제안이 없어요. 운영 방향에서 자료를 올려 선택하거나, AI 대화에서 브랜드 이야기를
              하면 여기서 제안을 받을 수 있어요. AI가 한 말은 내 취향으로 남기지 않아요.
            </p>
          )}
          {reviews.map(t => (
            <details key={t.id} open={t.decision === 'pending'}>
              <summary>
                {t.method === 'human'
                  ? t.kind === 'profile'
                    ? '직접 쓴 브랜드 소개'
                    : '직접 쓴 취향 규칙'
                  : t.kind === 'profile'
                    ? 'AI 브랜드 소개 제안'
                    : 'AI 취향 제안'}{' '}
                · 브랜드 v{t.brandVersion} · {new Date(t.createdAt).toLocaleString('ko-KR')} ·{' '}
                {t.status === 'succeeded'
                  ? t.decision === 'applied'
                    ? '규칙에 넣음'
                    : t.decision === 'dismissed'
                      ? '버림'
                      : '고르기 전'
                  : t.status === 'running'
                    ? '만드는 중'
                    : t.errorCode === 'USER_STOPPED'
                      ? '멈춤'
                      : '만들지 못함'}
              </summary>
              {t.status === 'running' ? (
                <p className="notice">
                  AI가 제안을 만드는 중이에요. 잠시 뒤 '제안 목록 새로고침'을 눌러 주세요.
                </p>
              ) : !t.result ? (
                <p className="notice">
                  {t.errorCode === 'USER_STOPPED'
                    ? '결과 반영을 중지했습니다. 늦은 제안은 저장·반영하지 않습니다. 기존 자료 사본은 보존하며 공급사 처리·과금은 별도로 확인하세요.'
                    : '실패 기록과 자료 사본은 보존했습니다. 새 요청은 별도 실행입니다.'}{' '}
                  {t.errorDetail && <span>검수 사유: {t.errorDetail}</span>}
                </p>
              ) : (
                <>
                  <p className="bubble">{t.result.summary}</p>
                  {t.contract === 'extractive-memory-v1' && (
                    <p className="notice">
                      대화에서 내가 한 말을 지금 규칙 뒤에 붙인 글이에요. 뜻이 맞는지 확인해 주세요.
                      체크하지 않은 항목은 바뀌지 않아요.
                    </p>
                  )}
                  {t.result.questions.map((q, i) => (
                    <p key={i}>확인할 점: {q}</p>
                  ))}
                  {rows(t).map((c, i) => (
                    <div className="bubble" key={c.field}>
                      <label className="row">
                        <input
                          style={{ width: 'auto' }}
                          type="checkbox"
                          aria-label={'브랜드 선택 ' + t.id + ' ' + c.field}
                          checked={c.selected}
                          disabled={busy || t.decision !== 'pending'}
                          onChange={e => change(t, i, { selected: e.target.checked })}
                        />
                        <b>{brandFields[c.field].label}</b>
                        <span className="tag">
                          {t.contract === 'extractive-memory-v1'
                            ? '내가 한 말 · 확인해 주세요'
                            : t.result!.changes[i].basis === 'source'
                              ? '자료에서 뽑음 · 확인해 주세요'
                              : 'AI 아이디어 · 자료에 없음'}
                        </span>
                      </label>
                      <p>현재 규칙: {client[c.field] || '입력 없음'}</p>
                      <label>
                        넣을 글(고칠 수 있어요)
                        <textarea
                          aria-label={'브랜드 값 ' + t.id + ' ' + c.field}
                          maxLength={brandFields[c.field].max}
                          value={c.value}
                          disabled={busy || t.decision !== 'pending'}
                          onChange={e => change(t, i, { value: e.target.value })}
                        />
                      </label>
                      <p>이유: {t.result!.changes[i].reason}</p>
                      {t.result!.changes[i].citations.map((citation, j) => {
                        const source = t.sources.find(s => s.id === citation.sourceId)!;
                        return (
                          <div key={j}>
                            <b>근거: {source.title}</b>
                            <blockquote className="pl-3">{citation.quote}</blockquote>
                            {source.url && (
                              <a href={source.url} target="_blank" rel="noreferrer">
                                출처 원문 확인 ↗
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  {t.decision === 'pending' && (
                    <>
                      <Note>
                        <p>
                          체크한 항목은 지금 규칙을 이 글로 <b>통째로</b> 바꿔요. 남길 내용은 글에
                          같이 넣어 주세요. 자료에 그 말이 있는지만 확인했고, 내용이 사실인지는
                          확인하지 않았어요.
                        </p>
                      </Note>
                      {(t.brandVersion !== client.version ||
                        t.profileVersion !== profile.version) && (
                        <p className="notice">
                          이 제안을 받은 뒤 브랜드나 자료가 바뀌었어요. 새로 제안을 받아 주세요.
                        </p>
                      )}
                      <div className="row">
                        <button
                          className="primary"
                          disabled={
                            busy ||
                            pending ||
                            blocked ||
                            t.brandVersion !== client.version ||
                            t.profileVersion !== profile.version ||
                            !rows(t).some(c => c.selected)
                          }
                          onClick={() =>
                            run(async () => {
                              await request({
                                action: 'brand-apply',
                                reviewId: t.id,
                                revision: t.revision,
                                brandVersion: client.version,
                                changes: rows(t)
                                  .filter(c => c.selected)
                                  .map(({ field, value }) => ({ field, value })),
                              });
                              if (!live.current) return;
                              discard(t.id);
                              await onApplied();
                              if (live.current) {
                                await reload();
                                setNote(
                                  '브랜드 규칙에 넣었어요(새 버전). 다음 콘텐츠 전에 운영 방향을 다시 확정해 주세요.'
                                );
                              }
                            })
                          }
                        >
                          체크한 항목을 브랜드 규칙에 넣기
                        </button>
                        <button
                          disabled={busy || pending}
                          onClick={() =>
                            run(async () => {
                              await request({
                                action: 'brand-dismiss',
                                reviewId: t.id,
                                revision: t.revision,
                              });
                              if (live.current) {
                                discard(t.id);
                                await reload();
                              }
                            })
                          }
                        >
                          이 제안 버리기
                        </button>
                      </div>
                    </>
                  )}
                  {t.applied.length > 0 && (
                    <div>
                      <h3>규칙에 넣은 것 · 브랜드 v{t.appliedVersion}</h3>
                      {t.applied.map(x => (
                        <p key={x.field}>
                          {brandFields[x.field].label}
                          <br />
                          이전: {x.before || '입력 없음'}
                          <br />
                          바꾼 뒤: {x.after}
                        </p>
                      ))}
                    </div>
                  )}
                  <details>
                    <summary>AI가 본 자료 보기</summary>
                    {t.sources.map(s => (
                      <div key={s.id}>
                        <h3>{s.title}</h3>
                        <pre>{s.text}</pre>
                      </div>
                    ))}
                  </details>
                </>
              )}
            </details>
          ))}
        </>
      )}
    </section>
  );
}
