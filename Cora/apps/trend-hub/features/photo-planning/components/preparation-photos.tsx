'use client';
// /prepare 에서 편집 중인 콘텐츠의 카드 사진 계획·묶음 생성·글자 검사·카드 적용 화면.
import React, { useEffect, useRef, useState } from 'react';
import type { Project } from '@/lib/cora/model';
import type { ImageJob, ImageState, ImageCapabilities } from '../services/prepared-images';
import { PHOTO_STYLES, type PhotoPlan } from '../utils/photo-plan';

type State = { jobs: ImageJob[]; capabilities: ImageCapabilities };
type Props = {
  actorId: string;
  clientId: string;
  owner: boolean;
  project: Project;
  itemId: string;
  dirty: boolean;
  onApplied: () => unknown;
};
const stateLabels: Record<ImageState, string> = {
  queued: '실행 대기',
  running: '생성 중',
  ready: '결과 준비 · 확인 대기',
  applied: '카드 적용 완료',
  failed: '실패',
  unknown: '결과 확인 중',
  cancelled: '취소',
  stale: '저장본 변경',
};
const checkLabels = {
  clean: '글자 없음',
  text: '글자 있음 · 적용 불가',
  unchecked: '자동 검사 못 함 · 적용 전 직접 확인',
};

export function PreparationPhotos({
  actorId,
  clientId,
  owner,
  project,
  itemId,
  dirty,
  onApplied,
}: Props) {
  const [state, setState] = useState<State | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const [plan, setPlan] = useState<PhotoPlan | null>(null),
    [planNote, setPlanNote] = useState(''),
    [card, setCard] = useState(1);
  const [confirm, setConfirm] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [noText, setNoText] = useState<Record<string, boolean>>({});
  // 늦게 온 응답이 다른 저장본·다른 화면에 쓰이지 않도록 저장본이 바뀔 때마다 세대를 올린다.
  const alive = useRef(true),
    generation = useRef(0),
    versionKey = project.id + ':' + project.version;
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    generation.current++;
    setPlan(null);
    setPlanNote('');
    setConfirm(false);
    setUncertain(false);
    setNoText({});
  }, [versionKey]);
  async function call<T>(data?: Record<string, unknown>): Promise<T> {
    const r = await fetch(
      '/api/cora/preparation-images' +
        (data ? '' : '?' + new URLSearchParams({ clientId, actorId })),
      data
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...data, clientId, actorId }),
          }
        : { cache: 'no-store' }
    );
    const v = await r.json();
    if (!r.ok) throw new Error(v.error ?? '사진 작업 실패');
    return v as T;
  }
  async function load() {
    const v = await call<State>();
    if (alive.current) setState(v);
  }
  useEffect(() => {
    void load().catch(e => {
      if (alive.current) setMessage(e.message);
    });
  }, [actorId, clientId, versionKey]);
  const running = !!state?.jobs.some(j => j.state === 'running');
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load().catch(() => {}), 1500);
    return () => clearInterval(timer);
  }, [running]);
  async function act(fn: (current: () => boolean) => Promise<void>) {
    if (busy) return;
    const mine = generation.current,
      current = () => alive.current && generation.current === mine;
    setBusy(true);
    setMessage('');
    try {
      await fn(current);
    } catch (e) {
      if (current()) setMessage(e instanceof Error ? e.message : '사진 작업 실패');
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const cap = state?.capabilities,
    jobs = state?.jobs.filter(j => j.projectId === project.id) ?? [];
  const cardOf = (j: ImageJob) => project.slides.findIndex(s => s.id === j.slideId) + 1;
  const hasCurrent = jobs.some(
    j => j.version === project.version || j.appliedVersion === project.version
  );
  const queued = jobs.filter(j => j.state === 'queued' && j.version === project.version),
    batchId = queued.find(j => j.batchId)?.batchId;
  const locked = busy || dirty || !owner;
  const missing = project.slides.filter(s => !s.image).length;
  // 확인을 마친(글자 없음) 결과만 한꺼번에 적용한다.
  const applicable = jobs.filter(
    j =>
      j.state === 'ready' &&
      j.textCheck?.status !== 'text' &&
      (j.textCheck?.status === 'clean' || noText[j.id])
  );
  return (
    <section aria-label="카드 사진 계획">
      <h2>카드 사진 계획</h2>
      <p className="text-sm">{cap?.reason ?? '사진 생성 설정 확인 중'}</p>
      <p className="mb-3 text-xs">
        {cap?.simulation
          ? '무료 합성 이미지로 만들며 유료 공급사를 부르지 않습니다.'
          : '외부 실행에는 소유자 동의와 운영자가 확인한 비용 상한이 필요합니다.'}{' '}
        사진 계획 1회는 AI 호출 예약 1회를 씁니다. 그림 안에 글자가 보이는 사진은 카드에 붙이지
        않습니다.
      </p>
      {!owner && (
        <p className="text-sm">
          사진 계획·생성·적용은 소유자만 할 수 있습니다. 결과는 볼 수 있습니다.
        </p>
      )}
      {dirty && (
        <p className="text-sm">저장하지 않은 편집이 있습니다. 저장한 뒤 사진 작업을 이어가세요.</p>
      )}
      <p role="status" className="text-sm">
        {message}
      </p>
      {!hasCurrent && (
        <div aria-label="사진 계획" className="my-3 grid gap-2 rounded border p-3">
          <button
            disabled={locked}
            onClick={() =>
              void act(async current => {
                const v = await call<{
                  plan: PhotoPlan | null;
                  dropped: { card: number; reason: string }[];
                  reason: string;
                }>({ action: 'plan', itemId, version: project.version });
                if (!current()) return;
                setPlan(v.plan);
                setPlanNote(
                  v.plan
                    ? v.dropped.length
                      ? '규칙에 걸려 뺀 카드: ' +
                        v.dropped.map(d => d.card + '번(' + d.reason + ')').join(', ')
                      : ''
                    : '계획을 쓰지 못했습니다: ' +
                        v.reason +
                        ' · 계획 없이 한 장씩 요청할 수 있습니다.'
                );
              })
            }
          >
            사진 계획 만들기
          </button>
          {planNote && <p className="text-xs">{planNote}</p>}
          {plan && (
            <>
              <p className="text-sm">
                화풍: {PHOTO_STYLES.find(s => s.id === plan.style)?.name}
                {plan.characters && ' · 등장인물: ' + plan.characters}
              </p>
              {plan.slots.map((slot, i) => (
                <label key={slot.card} className="grid gap-1 text-sm">
                  카드 {slot.card} 장면
                  <textarea
                    aria-label={'카드 ' + slot.card + ' 장면'}
                    value={slot.scene}
                    disabled={busy}
                    onChange={e =>
                      setPlan({
                        ...plan,
                        slots: plan.slots.map((x, k) =>
                          k === i ? { card: x.card, scene: e.target.value } : x
                        ),
                      })
                    }
                  />
                  {slot.card !== 1 && (
                    <button
                      disabled={busy || plan.slots.length <= 2}
                      onClick={() =>
                        setPlan({ ...plan, slots: plan.slots.filter((_, k) => k !== i) })
                      }
                    >
                      이 카드 빼기
                    </button>
                  )}
                </label>
              ))}
              <p className="text-xs">
                예상 이미지 예약{' '}
                {cap?.unitCapKRW != null
                  ? (cap.unitCapKRW * plan.slots.length).toLocaleString() + '원'
                  : '설정 확인 필요'}{' '}
                · {plan.slots.length}장
              </p>
              <button
                disabled={locked || !cap?.enabled}
                onClick={() =>
                  void act(async current => {
                    const v = await call<{ dropped: { card: number }[] }>({
                      action: 'batch',
                      itemId,
                      version: project.version,
                      plan,
                    });
                    if (!current()) return;
                    setPlan(null);
                    setPlanNote(
                      v.dropped.length
                        ? '규칙에 걸려 뺀 카드: ' + v.dropped.map(d => d.card + '번').join(', ')
                        : ''
                    );
                    await load();
                  })
                }
              >
                묶음 사진 요청 만들기
              </button>
            </>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="사진 1장 넣을 카드"
              value={card}
              disabled={locked}
              onChange={e => setCard(Number(e.target.value))}
            >
              {project.slides.map((s, i) => (
                <option key={s.id} value={i + 1}>
                  카드 {i + 1}
                </option>
              ))}
            </select>
            <button
              disabled={locked || !cap?.enabled}
              onClick={() =>
                void act(async current => {
                  await call({ action: 'enqueue', itemId, version: project.version, card });
                  if (current()) await load();
                })
              }
            >
              이 카드 사진 1장 요청
            </button>
          </div>
          {missing > 0 && (
            <button
              disabled={locked || !cap?.enabled}
              onClick={() =>
                void act(async current => {
                  const v = await call<{ note?: string }>({
                    action: 'batch-missing',
                    itemId,
                    version: project.version,
                  });
                  if (!current()) return;
                  if (v.note) setMessage(v.note);
                  await load();
                })
              }
            >
              사진 없는 카드 {missing}장 모두 요청 · 예약{' '}
              {cap?.unitCapKRW != null
                ? (cap.unitCapKRW * missing).toLocaleString() + '원'
                : '설정 확인 필요'}
            </button>
          )}
        </div>
      )}
      {owner && queued.length > 0 && (
        <div className="my-3 grid gap-2">
          <label className="flex items-start gap-2">
            <input
              aria-label="사진 실행·비용 예약 동의"
              type="checkbox"
              checked={confirm}
              disabled={busy}
              onChange={e => setConfirm(e.target.checked)}
            />
            대기 중인 사진의 생성 실행과 비용 예약에 동의합니다.
          </label>
          {batchId && (
            <button
              disabled={locked || !confirm || !cap?.enabled}
              onClick={() =>
                void act(async current => {
                  // 한 요청에 1장씩: 남은 장이 없거나 한도·권한으로 멈출 때까지 다시 부른다(요청마다 시간 제한 안에 끝남).
                  try {
                    const failed: { id: string; error: string }[] = [];
                    for (let guard = 0; guard < 20 && current(); guard++) {
                      const v = await call<{
                        jobs: ImageJob[];
                        failed: { id: string; error: string }[];
                        stopped: boolean;
                        remaining: number;
                      }>({ action: 'run-all', batchId, confirm });
                      failed.push(...v.failed);
                      if (current())
                        setState(st =>
                          st
                            ? {
                                ...st,
                                jobs: st.jobs.map(j => v.jobs.find(x => x.id === j.id) ?? j),
                              }
                            : st
                        );
                      if (v.stopped || v.remaining === 0) break;
                    }
                    if (current() && failed.length)
                      setMessage(
                        '일부 카드 실패 · ' +
                          failed
                            .map(
                              f => '카드 ' + cardOf(jobs.find(j => j.id === f.id)!) + ': ' + f.error
                            )
                            .join(' / ')
                      );
                  } finally {
                    setConfirm(false);
                    if (current()) await load();
                  }
                })
              }
            >
              묶음 사진 모두 실행
            </button>
          )}
        </div>
      )}
      {owner && jobs.some(j => j.uncertain) && (
        <label className="flex items-start gap-2 text-sm">
          <input
            aria-label="응답 불명 추가 호출 동의"
            type="checkbox"
            checked={uncertain}
            onChange={e => setUncertain(e.target.checked)}
          />
          이전 응답·비용이 불명인 작업의 추가 호출에 동의합니다.
        </label>
      )}
      {owner && applicable.length > 1 && (
        <button
          disabled={locked}
          onClick={() =>
            void act(async () => {
              // 같은 묶음은 한 장 적용할 때마다 나머지가 새 저장본으로 옮겨진다. 다 적용한 뒤 한 번만 다시 불러온다.
              const done: number[] = [];
              try {
                for (const j of applicable) {
                  await call({ action: 'apply', id: j.id, confirmNoText: !!noText[j.id] });
                  done.push(cardOf(j));
                }
              } finally {
                if (done.length) {
                  setMessage('확인한 생성 사진을 카드 ' + done.join(', ') + '에 저장했습니다.');
                  await onApplied();
                }
              }
            })
          }
        >
          확인한 사진 {applicable.length}장 모두 카드에 적용
        </button>
      )}
      <div className="grid gap-3">
        {jobs.map(j => {
          const n = cardOf(j),
            check = j.textCheck?.status;
          return (
            <article key={j.id} className="grid gap-2 rounded border p-3">
              <p>
                {'카드 ' +
                  n +
                  ' · 저장본 v' +
                  j.version +
                  ' · ' +
                  stateLabels[j.state] +
                  ' · 시도 ' +
                  j.attempt}
              </p>
              {j.error && <p className="text-xs">{j.error}</p>}
              {j.plan && <p className="text-xs">장면: {j.plan.scene}</p>}
              {check && (
                <p className="text-xs">
                  그림 속 글자 검사: {checkLabels[check]}
                  {check === 'text' && j.textCheck?.text ? ' (' + j.textCheck.text + ')' : ''}
                </p>
              )}
              {j.image && (
                <img
                  src={j.image}
                  alt={'카드 ' + n + ' 생성 사진'}
                  className="h-40 w-40 rounded object-cover"
                />
              )}
              {j.provider && (
                <p className="text-xs">
                  출처:{' '}
                  {j.provider === 'synthetic' ? '합성 이미지(무료)' : j.provider + ' · ' + j.model}{' '}
                  · AI 생성 결과, 사실·권리 검토 필요
                </p>
              )}
              {owner && j.state === 'ready' && check === 'unchecked' && (
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    aria-label={'카드 ' + n + ' 그림 속 글자 없음 확인'}
                    checked={!!noText[j.id]}
                    onChange={e => setNoText({ ...noText, [j.id]: e.target.checked })}
                  />
                  그림 안에 글자·숫자가 없음을 확인했습니다.
                </label>
              )}
              {owner && (
                <div className="flex flex-wrap gap-2">
                  {j.state === 'queued' && (
                    <button
                      disabled={locked || !confirm || !cap?.enabled}
                      onClick={() =>
                        void act(async current => {
                          try {
                            await call({ action: 'run', id: j.id, confirm });
                          } finally {
                            setConfirm(false);
                            if (current()) await load();
                          }
                        })
                      }
                    >
                      이 사진 실행
                    </button>
                  )}
                  {(j.state === 'queued' || j.state === 'running') && (
                    <button
                      disabled={!owner}
                      onClick={() =>
                        void call({ action: 'change', change: 'cancel', id: j.id })
                          .then(() => load())
                          .catch(e => setMessage(e.message))
                      }
                    >
                      사진 결과 저장 취소
                    </button>
                  )}
                  {(['failed', 'unknown', 'cancelled'].includes(j.state) ||
                    (check === 'text' && j.state === 'ready')) && (
                    <button
                      disabled={locked || (!!j.uncertain && !uncertain)}
                      onClick={() =>
                        void act(async current => {
                          await call({
                            action: 'change',
                            change: 'retry',
                            id: j.id,
                            confirmUncertain: uncertain,
                          });
                          setUncertain(false);
                          if (current()) await load();
                        })
                      }
                    >
                      다시 시도 준비
                    </button>
                  )}
                  {j.state === 'ready' && (
                    <button
                      disabled={locked || check === 'text' || (check !== 'clean' && !noText[j.id])}
                      onClick={() =>
                        void act(async current => {
                          await call({ action: 'apply', id: j.id, confirmNoText: !!noText[j.id] });
                          if (!current()) return;
                          setMessage('확인한 생성 사진을 카드 ' + n + '에 저장했습니다.');
                          await onApplied();
                        })
                      }
                    >
                      확인한 생성 사진을 카드에 적용
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {!jobs.length && state && <p className="text-sm">이 콘텐츠의 사진 작업이 아직 없습니다.</p>}
    </section>
  );
}
