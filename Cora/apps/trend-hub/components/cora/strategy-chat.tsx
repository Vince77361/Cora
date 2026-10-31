'use client';
import { Note } from './note';
import React, { useEffect, useRef, useState } from 'react';
import { ChatPromptTemplates } from './chat-prompt-templates';
import { draftsIn, QUICK_QUESTIONS, CHAT_DRAFT_KEY } from '@/lib/cora/chat-drafts';
import { questions, type StrategyProfile } from '@/lib/cora/strategy-model';
import {
  validateChatLocal,
  type ChatChoice,
  type ChatState,
  type ChatTurn,
} from '@/lib/cora/strategy-chat-model';
type Props = {
  actorId: string;
  clientId: string;
  brandVersion: number;
  profile: StrategyProfile;
  owner: boolean;
  blocked: boolean;
  onApplied: () => Promise<unknown>;
};
const title = (key: string) => questions.find(q => q.key === key)?.title ?? key;
export function StrategyChat({
  actorId,
  clientId,
  brandVersion,
  profile,
  owner,
  blocked,
  onApplied,
}: Props) {
  const [chat, setChat] = useState<ChatState | null>(null),
    [input, setInput] = useState(''),
    [choices, setChoices] = useState<Record<string, ChatChoice[]>>({}),
    [busy, setBusy] = useState(false),
    [note, setNote] = useState(''),
    [ready, setReady] = useState(false),
    [cacheError, setCacheError] = useState(false),
    [failed, setFailed] = useState<{ message: string; error: string } | null>(null);
  const mounted = useRef(true),
    sequence = useRef(0),
    saved = useRef('');
  const key = `cora-concept-chat:${actorId}:${clientId}`;
  const local = JSON.stringify({ input, choices });
  useEffect(() => {
    mounted.current = true;
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const v = validateChatLocal(JSON.parse(raw));
        setInput(v.input);
        setChoices(v.choices);
        saved.current = JSON.stringify(v);
      }
    } catch {
      setCacheError(true);
    }
    setReady(true);
    return () => {
      mounted.current = false;
      ++sequence.current;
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
  }, [key, local, ready]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if ((input || Object.keys(choices).length) && saved.current !== local) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [input, local, choices]);
  async function request<T>(payload?: Record<string, unknown>) {
    const url =
      '/api/cora/strategy?' + new URLSearchParams({ clientId, actorId, conversation: '1' });
    const r = await fetch(
      payload ? '/api/cora/strategy' : url,
      payload
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...payload, actorId, clientId }),
          }
        : { cache: 'no-store' }
    );
    const v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '대화 요청에 실패했습니다.');
    return v as T;
  }
  async function reload() {
    const n = ++sequence.current,
      v = await request<ChatState>();
    if (!mounted.current || n !== sequence.current) return;
    setChat(v);
    return v;
  }
  useEffect(() => {
    if (!owner) return;
    void reload().catch(e => {
      if (mounted.current) setNote(e.message);
    });
  }, [actorId, clientId, profile.version, brandVersion, owner]);
  async function run(fn: () => Promise<void>) {
    if (busy || !mounted.current) return;
    setBusy(true);
    setNote('');
    try {
      await fn();
    } catch (e) {
      if (mounted.current) setNote(e instanceof Error ? e.message : '대화 작업에 실패했습니다.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function send(message: string) {
    return run(async () => {
      const key = crypto.randomUUID();
      let failure: unknown;
      try {
        await request({
          action: 'chat',
          message,
          requestKey: key,
          version: profile.version,
          conversationVersion: chat!.version,
        });
      } catch (e) {
        failure = e;
      }
      if (!mounted.current) return;
      let sent = false;
      try {
        const saved = await reload();
        sent = !!saved?.turns.some(t => t.requestKey === key);
        if (sent) {
          setInput('');
          setFailed(null);
        }
      } catch (e) {
        if (!failure) failure = e;
      }
      if (failure && !sent) {
        setFailed({
          message,
          error: failure instanceof Error ? failure.message : '대화 요청에 실패했습니다.',
        });
        throw failure;
      }
      setNote('대화를 저장했습니다. 변경안의 이유를 확인하고 반영할 항목을 선택하세요.');
    });
  }
  function rows(t: ChatTurn) {
    const offered = t.reply?.changes ?? [];
    return offered.map(c => {
      const applied = t.appliedChanges.find(x => x.key === c.key),
        cached = choices[t.id]?.find(x => x.key === c.key);
      return {
        key: c.key,
        value: applied?.after ?? cached?.value ?? c.value,
        selected: !!applied || (cached?.selected ?? false),
      };
    });
  }
  function change(t: ChatTurn, i: number, value: Partial<ChatChoice>) {
    const values = rows(t).map((v, n) => (n === i ? { ...v, ...value } : v));
    setChoices(current =>
      Object.fromEntries(
        Object.entries({ ...current, [t.id]: values }).filter(([id]) =>
          chat?.turns.some(turn => turn.id === id)
        )
      )
    );
  }
  function discardChoices(id: string) {
    setChoices(current => Object.fromEntries(Object.entries(current).filter(([k]) => k !== id)));
  }
  const pending = chat?.turns.some(t => t.status === 'running');
  return (
    <section aria-label="컨셉 자유 대화">
      <h2>AI와 컨셉을 함께 정하기</h2>
      <p>
        원하는 방향이나 고민을 자유롭게 말하세요. AI가 추가 질문과 운영 답변 변경안을 제시합니다.
        선택한 항목만 초안에 반영하고, 브리프를 다시 확정해야 다음 제작에 적용됩니다.
      </p>
      {!owner ? (
        <p className="notice">
          컨셉 대화 원문은 소유자만 볼 수 있습니다. 공유 편집자는 확정 방향을 확인하세요.
        </p>
      ) : (
        <>
          {cacheError && (
            <p role="status" className="notice">
              이 탭의 미저장 대화를 보관하지 못했습니다. 입력과 수정안을 따로 복사해 주세요. 전송한
              메시지는 서버 대화 기록에 남습니다.
            </p>
          )}
          {blocked && (
            <p className="notice">
              현재 미저장 운영 입력·시리즈 수정·임시 보관본을 먼저 확인하세요. 대화 요청과 변경안
              반영에는 저장된 운영 입력을 사용합니다.
            </p>
          )}
          {note && (
            <p role="status" className="notice">
              {note}
            </p>
          )}
          <div className="row">
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await reload();
                  setNote(
                    '대화 기록을 새로 불러왔습니다. 미전송 입력과 수정 중인 변경안은 유지됩니다.'
                  );
                })
              }
            >
              대화 기록 새로고침
            </button>
            {!!chat?.turns.length && (
              <a
                className="cta"
                download
                href={
                  '/api/cora/strategy?' +
                  new URLSearchParams({ actorId, clientId, export: 'conversation' })
                }
              >
                대화 기록 JSON 내보내기
              </a>
            )}
          </div>
          {!chat ? (
            <p className="muted">대화 기록을 불러오는 중입니다.</p>
          ) : chat.turns.length === 0 ? (
            <div className="bubble">
              <p>
                “누구에게 어떤 도움을 주는 계정으로 만들고 싶은지, 아직 정하지 못한 부분은
                무엇인지”부터 이야기해 주세요. 계정 연결이나 과거 게시물이 없어도 시작할 수
                있습니다.
              </p>
              <p className="muted">
                목표와 제작 여건에 관한 상담입니다. 성과 예측이나 사실 자료 검증을 대신하지
                않습니다.
              </p>
            </div>
          ) : (
            chat.turns.map(t => (
              <div key={t.id} className="my-5">
                <h3>내 이야기</h3>
                <p className="bubble">{t.message}</p>
                <p className="muted">
                  운영 입력 v{t.profileVersion} · {new Date(t.createdAt).toLocaleString('ko-KR')}
                </p>
                {t.status === 'running' ? (
                  <p className="notice">
                    AI 응답을 기다리고 있습니다. 새로고침해도 입력 기록은 유지됩니다. 같은 메시지를
                    자동 재전송하지 않습니다.
                  </p>
                ) : t.status === 'failed' || t.status === 'stale' ? (
                  <p className="notice">
                    {t.errorCode === 'USER_STOPPED'
                      ? '결과 반영을 중지했습니다. 늦은 답변은 저장하지 않습니다. 공급사 처리·과금은 별도로 확인하세요.'
                      : t.status === 'stale'
                        ? '대화 중 운영 설정이 바뀌어 답변을 적용하지 않았습니다.'
                        : '응답 생성에 실패했습니다. 입력은 보관했습니다.'}{' '}
                    현재 설정을 확인한 뒤 새 대화를 보낼 수 있습니다. 자동 재시도하지 않습니다.
                  </p>
                ) : (
                  t.reply && (
                    <>
                      <h3>AI의 제안</h3>
                      <div className="bubble">
                        {t.reply.reply}
                        {t.reply.questions.map((q, i) => (
                          <p key={i} className="mt-3">
                            추가 질문: {q}
                          </p>
                        ))}
                      </div>
                      {/* D114 */}
                      {draftsIn(t.reply.reply).map((d, i) => (
                        <div className="chat-draft" key={i}>
                          <p>“{d}”</p>
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                sessionStorage.setItem(
                                  CHAT_DRAFT_KEY,
                                  JSON.stringify({ text: d, clientId })
                                );
                              } catch {}
                              location.href = '/studio';
                            }}
                          >
                            편집 화면으로
                          </button>
                        </div>
                      ))}
                      <div className="row quick-questions" aria-label="빠른 질문">
                        {QUICK_QUESTIONS.map(q => (
                          <button
                            type="button"
                            key={q.id}
                            disabled={busy}
                            onClick={() => setInput(q.text(t.reply!.reply))}
                          >
                            {q.label}
                          </button>
                        ))}
                      </div>
                      {t.reply.changes.length > 0 && (
                        <div>
                          <h3>검토할 운영 방향 변경안</h3>
                          <p className="muted">
                            AI 제안을 사실 자료나 브랜드 영구 규칙으로 자동 등록하지 않습니다.
                          </p>
                          {rows(t).map((c, i) => (
                            <div className="bubble" key={c.key}>
                              <label className="row">
                                <input
                                  type="checkbox"
                                  style={{ width: 'auto' }}
                                  aria-label={'변경 선택 ' + t.id + ' ' + c.key}
                                  checked={c.selected}
                                  disabled={busy || t.decision !== 'pending'}
                                  onChange={e => change(t, i, { selected: e.target.checked })}
                                />
                                <b>{title(c.key)}</b>
                              </label>
                              <p className="muted">
                                현재 저장: {profile.draft.answers[c.key] || '아직 입력 없음'}
                              </p>
                              <label>
                                제안 내용 · 직접 수정 가능
                                <textarea
                                  maxLength={2000}
                                  aria-label={'변경 내용 ' + t.id + ' ' + c.key}
                                  value={c.value}
                                  disabled={busy || t.decision !== 'pending'}
                                  onChange={e => change(t, i, { value: e.target.value })}
                                />
                              </label>
                              <p>이유: {t.reply!.changes[i].reason}</p>
                            </div>
                          ))}
                          {t.decision === 'pending' ? (
                            <>
                              <Note>
                                <p>
                                  선택 반영은 운영 초안 저장입니다. 확정·제작·게시 승인이 아닙니다.
                                  이전 방향의 시리즈는 새 초안과 분리됩니다.
                                </p>
                              </Note>
                              {(t.profileVersion !== profile.version ||
                                t.brandVersion !== brandVersion) && (
                                <p className="notice">
                                  이 변경안 이후 운영 입력 또는 브랜드 규칙이 바뀌었습니다. 새
                                  대화로 현재 방향을 다시 확인하세요.
                                </p>
                              )}
                              <div className="row">
                                <button
                                  className="primary"
                                  disabled={
                                    busy ||
                                    blocked ||
                                    pending ||
                                    t.profileVersion !== profile.version ||
                                    t.brandVersion !== brandVersion ||
                                    !rows(t).some(c => c.selected)
                                  }
                                  onClick={() =>
                                    run(async () => {
                                      await request({
                                        action: 'chat-apply',
                                        turnId: t.id,
                                        revision: t.revision,
                                        version: profile.version,
                                        changes: rows(t)
                                          .filter(c => c.selected)
                                          .map(({ key, value }) => ({ key, value })),
                                      });
                                      if (!mounted.current) return;
                                      discardChoices(t.id);
                                      await onApplied();
                                      if (!mounted.current) return;
                                      await reload();
                                      setNote(
                                        '선택한 항목을 운영 초안에 저장했습니다. 브리프를 다시 확정하면 다음 제작에 반영됩니다.'
                                      );
                                    })
                                  }
                                >
                                  선택한 변경을 초안에 반영
                                </button>
                                <button
                                  disabled={busy || pending}
                                  onClick={() =>
                                    run(async () => {
                                      await request({
                                        action: 'chat-dismiss',
                                        turnId: t.id,
                                        revision: t.revision,
                                      });
                                      if (!mounted.current) return;
                                      discardChoices(t.id);
                                      await reload();
                                      setNote(
                                        '변경안을 사용하지 않기로 기록했습니다. 운영 입력은 그대로입니다.'
                                      );
                                    })
                                  }
                                >
                                  이 변경안 사용하지 않기
                                </button>
                              </div>
                            </>
                          ) : (
                            <p className="tag">
                              {t.decision === 'applied'
                                ? `선택 반영 완료 · 운영 입력 v${t.appliedVersion}`
                                : '사용하지 않은 변경안'}
                            </p>
                          )}
                          {t.appliedChanges.length > 0 && (
                            <details>
                              <summary>실제로 바꾼 내용 보기</summary>
                              {t.appliedChanges.map(c => (
                                <div className="my-3" key={c.key}>
                                  <b>{title(c.key)}</b>
                                  <p>이전: {c.before || '입력 없음'}</p>
                                  <p>반영: {c.after || '입력 없음'}</p>
                                </div>
                              ))}
                            </details>
                          )}
                        </div>
                      )}
                    </>
                  )
                )}
              </div>
            ))
          )}
          <ChatPromptTemplates
            input={input}
            disabled={!ready || !chat || busy || blocked || !!pending}
            onSelect={setInput}
          />
          <label>
            AI에게 이야기하기
            <textarea
              aria-label="컨셉 자유 대화 입력"
              maxLength={3000}
              value={input}
              disabled={busy}
              onChange={e => setInput(e.target.value)}
              placeholder="예: Cora를 알리고 싶지만 도구 광고만 하는 계정은 싫어요. 다음 소재를 고르는 방법을 알려주는 계정으로 만들고 싶어요."
            />
          </label>
          <button
            className="primary"
            disabled={!ready || !chat || busy || blocked || pending || !input.trim()}
            onClick={() => send(input)}
          >
            {busy ? '대화 처리 중…' : '대화 보내기'}
          </button>
          {/* D42: 전송이 실패하면 입력을 남기고, 오류 카드 안에서 같은 글을 다시 보낸다. 성공하면 카드를 바로 지운다. */}
          {failed && (
            <div className="send-failed" role="alert">
              <b>보내지 못했어요</b>
              <p>{failed.error}</p>
              <p className="muted">
                보낼 글(입력칸에 그대로 남아 있어요):{' '}
                {failed.message.length > 80 ? failed.message.slice(0, 80) + '…' : failed.message}
              </p>
              <button
                type="button"
                disabled={busy || blocked || !!pending}
                onClick={() => send(failed.message)}
              >
                다시 보내기
              </button>
            </div>
          )}
          <p className="muted mt-3">
            저렴한 테스트 모델 · 캐시 유지 · 자동 재시도/고급 모델 전환 없음 · 시리즈/제작과 하루
            호출 한도 공유. 최신50개 대화를 표시하며 브랜드당200개 기록을 보관합니다.
          </p>
        </>
      )}
    </section>
  );
}
