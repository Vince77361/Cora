'use client';
import { useEffect, useRef, useState } from 'react';
import { reviewRequest, type Review } from '@/features/library/services/review-request';
import { ReviewMedia } from './review-media';
import { ReviewVideo } from '@/features/video';
import { artwork } from '@/features/card-editor';
import { CopyButton } from '@/components/ui/copy-button';
import { PostMockup } from '@/features/card-editor';
import {
  reviewStatusText,
  filterReviews,
  REVIEW_FILTERS,
  reviewLabels as labels,
} from '@/features/library/services/review-status';
import { Select } from '@/components/ui/select';
export function ReviewInbox({ userId, clientId = '' }: { userId: string; clientId?: string }) {
  const [items, setItems] = useState<Review[]>([]),
    [selected, setSelected] = useState<Review | null>(null),
    [comment, setComment] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [cancelId, setCancelId] = useState(''),
    [cancelChecked, setCancelChecked] = useState(false),
    [box, setBox] = useState<'received' | 'sent'>('received'),
    [mockup, setMockup] = useState(false),
    [statusFilter, setStatusFilter] = useState('all'),
    [brandFilter, setBrandFilter] = useState('');
  const key = JSON.stringify([userId, clientId]),
    live = useRef(key),
    mounted = useRef(false),
    controller = useRef<AbortController | null>(null);
  live.current = key;
  async function api(data?: Record<string, unknown>, id?: string) {
    const pending = controller.current;
    if (!pending) return null;
    return reviewRequest(
      { actorId: userId, clientId },
      {
        current: () => mounted.current && live.current === key && controller.current === pending,
        signal: pending.signal,
      },
      data,
      id
    );
  }
  async function refresh() {
    const v = await api();
    if (v) setItems(v.reviews ?? []);
  }
  async function run(f: () => Promise<void>) {
    if (controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setBusy(true);
    setError('');
    try {
      await f();
    } catch (e) {
      if (mounted.current && live.current === key && controller.current === pending) {
        setSelected(null);
        setItems([]);
        setCancelId('');
        setCancelChecked(false);
        setError((e as Error).message);
      }
    } finally {
      if (controller.current === pending) {
        controller.current = null;
        if (mounted.current && live.current === key) setBusy(false);
      }
    }
  }
  useEffect(() => {
    mounted.current = true;
    setItems([]);
    setSelected(null);
    setComment('');
    setError('');
    setCancelId('');
    setCancelChecked(false);
    setBusy(false);
    void run(refresh);
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, [key]);
  async function open(id: string) {
    setCancelId('');
    setCancelChecked(false);
    setSelected(null);
    const r = (await api(undefined, id))?.review;
    if (r) {
      setSelected(r);
      setComment(r.comment);
    }
  }
  return (
    <div className="desk-root">
      <h1>콘텐츠 검토함</h1>
      <p>
        요청한 저장 버전의 카드·캡션·원문 자료·영상 설정을 공유합니다. 검토자는 원본을 직접 수정할
        수 없습니다. 이메일은 발송하지 않습니다.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        disabled={busy}
        onClick={() =>
          void run(async () => {
            await refresh();
            if (selected) await open(selected.id);
          })
        }
      >
        검토 목록 새로고침
      </button>
      <div className="desk-grid">
        <section className="desk-panel">
          <h2>검토 요청</h2>
          <div role="tablist" aria-label="받은·보낸 검토" style={{ display: 'flex', gap: 6 }}>
            {(
              [
                ['received', '내가 검토할 것'],
                ['sent', '내가 보낸 것'],
              ] as const
            ).map(([v, l]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={box === v}
                className={box === v ? 'primary' : undefined}
                onClick={() => setBox(v)}
              >
                {l}{' '}
                {
                  items.filter(r =>
                    v === 'received' ? r.reviewer_id === userId : r.owner_id === userId
                  ).length
                }
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <label>
              상태
              <Select
                aria-label="검토 상태 필터"
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value)}
              >
                {REVIEW_FILTERS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              브랜드
              <Select
                aria-label="검토 브랜드 필터"
                value={brandFilter}
                onChange={e => setBrandFilter(e.target.value)}
              >
                <option value="">전체</option>
                {[...new Set(items.map(r => r.brand).filter(Boolean))].map(b => (
                  <option key={String(b)} value={String(b)}>
                    {b}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          {filterReviews(items, userId, box, statusFilter, brandFilter).map(r => (
            <article className="desk-row" key={r.id}>
              <h3>
                {r.brand} · {r.title}
              </h3>
              <p>
                {r.owner_id === userId ? '보낸 요청' : '받은 요청'} · v{r.version} ·{' '}
                {reviewStatusText(r)}
              </p>
              <small>
                {r.owner_email} → {r.reviewer_email}
              </small>
              <button disabled={busy} onClick={() => void run(() => open(r.id))}>
                검토 열기
              </button>
            </article>
          ))}
          {!filterReviews(items, userId, box, statusFilter, brandFilter).length && (
            <p>
              {busy
                ? '검토 요청을 확인 중입니다.'
                : items.length
                  ? '이 조건의 검토 요청이 없습니다.'
                  : box === 'received'
                    ? '받은 검토 요청이 없습니다.'
                    : '보낸 검토 요청이 없습니다. 제작실에서 작업을 저장한 뒤 검토자를 지정하세요.'}
            </p>
          )}
        </section>
        <section className="desk-panel">
          {selected?.snapshot ? (
            <>
              <h2>
                {selected.snapshot.brief.brand} · 저장본 v{selected.version}
              </h2>
              <p role="status">
                {reviewStatusText(selected)} · 현재 원본 v{selected.current_version}
              </p>
              {selected.effectiveStatus === 'stale' && (
                <p>
                  원본이 변경되어 이 요청으로 승인할 수 없습니다. 제작자가 새 버전으로 다시 요청해야
                  합니다.
                </p>
              )}
              <div>
                {selected.snapshot.slides.map((slide, i) => (
                  <img
                    key={slide.id}
                    src={artwork(slide, selected.snapshot!, i).url}
                    alt={`검토 카드 ${i + 1}`}
                    style={{ width: '45%', height: 'auto', margin: '2%' }}
                  />
                ))}
              </div>
              <ReviewMedia
                key={selected.id + ':' + selected.version}
                project={selected.snapshot}
                blocked={busy}
              />
              {selected.status !== 'cancelled' && (
                <ReviewVideo
                  key={JSON.stringify([userId, clientId, selected.id, selected.version])}
                  scope={{
                    actorId: userId,
                    clientId: selected.snapshot.clientId!,
                    reviewId: selected.id,
                    version: selected.version,
                  }}
                  blocked={busy}
                />
              )}
              <h3>게시 캡션</h3>
              <p style={{ whiteSpace: 'pre-wrap' }}>{selected.snapshot.caption}</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <CopyButton text={selected.snapshot.caption} label="캡션 복사" />
                <button type="button" aria-pressed={mockup} onClick={() => setMockup(!mockup)}>
                  게시물 모형 보기
                </button>
              </div>
              {mockup && (
                <PostMockup
                  image={
                    selected.snapshot.slides[0]
                      ? artwork(selected.snapshot.slides[0], selected.snapshot, 0).url
                      : undefined
                  }
                  caption={selected.snapshot.caption}
                  handle={selected.snapshot.brief.brand}
                />
              )}
              <details>
                <summary>공유된 근거 자료</summary>
                <p style={{ whiteSpace: 'pre-wrap' }}>{selected.snapshot.brief.material}</p>
                <p>{selected.snapshot.brief.sourceUrl}</p>
              </details>
              <p>검토 의견: {selected.comment || '아직 없음'}</p>
              {selected.reviewer_id === userId && selected.effectiveStatus === 'pending' && (
                <>
                  <label>
                    검토 의견
                    <textarea
                      aria-label="검토 의견"
                      rows={4}
                      maxLength={3000}
                      value={comment}
                      onChange={e => setComment(e.target.value)}
                    />
                  </label>
                  {[
                    ['approved', '이 버전 승인'],
                    ['changes_requested', '수정 요청'],
                  ].map(([status, title]) => (
                    <button
                      disabled={busy}
                      key={status}
                      onClick={() =>
                        void run(async () => {
                          const r = await api({
                            action: 'decide',
                            id: selected.id,
                            status,
                            comment,
                          });
                          if (r?.review) setSelected(r.review);
                          await refresh();
                        })
                      }
                    >
                      {title}
                    </button>
                  ))}
                </>
              )}
              {selected.owner_id === userId &&
                selected.status !== 'cancelled' &&
                (cancelId === selected.id ? (
                  <section aria-label="검토 공유 회수 확인">
                    <h3>저장본 v{selected.version}의 공유를 회수할까요?</h3>
                    <p>
                      {selected.owner_email} → {selected.reviewer_email}
                    </p>
                    <p>
                      검토자는 이 요청을 다시 열거나 승인할 수 없게 됩니다. 원본 콘텐츠·저장
                      버전·검토 기록은 남습니다. 이미 전달받은 파일이나 브라우저에 열린 내용은
                      회수하지 못합니다.
                    </p>
                    <label>
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={cancelChecked}
                        onChange={e => setCancelChecked(e.target.checked)}
                      />
                      이 검토 요청의 접근을 회수할 내용을 확인했습니다.
                    </label>
                    <div>
                      <button
                        disabled={busy}
                        onClick={() => {
                          setCancelId('');
                          setCancelChecked(false);
                        }}
                      >
                        회수하지 않기
                      </button>
                      <button
                        disabled={busy || !cancelChecked}
                        onClick={() => {
                          if (!cancelChecked || cancelId !== selected.id) return;
                          const target = selected;
                          setCancelId('');
                          setCancelChecked(false);
                          void run(async () => {
                            try {
                              const r = await api({ action: 'cancel', id: target.id });
                              if (r?.cancelled) {
                                await open(target.id);
                                await refresh();
                              }
                            } catch (e) {
                              throw new Error(
                                '공유 회수 결과를 확인하지 못했습니다. 자동으로 다시 요청하지 않습니다. 목록을 새로고침해 현재 상태를 확인해 주세요. ' +
                                  (e as Error).message
                              );
                            }
                          });
                        }}
                      >
                        이 검토 공유 회수
                      </button>
                    </div>
                  </section>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() => {
                      setCancelId(selected.id);
                      setCancelChecked(false);
                    }}
                  >
                    검토 공유 회수
                  </button>
                ))}
            </>
          ) : (
            <>
              <h2>검토 내용</h2>
              <p>요청을 열면 공유한 버전의 카드·캡션과 영상 설정이 표시됩니다.</p>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
