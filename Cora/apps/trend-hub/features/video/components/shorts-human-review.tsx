'use client';
import { useEffect, useRef, useState } from 'react';
import {
  requestShortsHumanReview,
  type HumanReviewScope,
  type HumanReviewState,
  type ShortsHumanFields,
} from '@/features/video/services/shorts-human-review-request';
import { Select } from '@/components/ui/select';
const blank = (): ShortsHumanFields => ({
  sentence: 'unreviewed',
  context: 'unreviewed',
  goal: 'unreviewed',
  note: '',
});
const labels = {
  sentence: '한국어 문장 완결성',
  context: '앞뒤 맥락 없이 이해',
  goal: '선택한 목적에 맞음',
} as const;
const ratingLabels = {
  unreviewed: '아직 확인하지 않음',
  good: '확인함 · 적합',
  needs_work: '확인함 · 보완 필요',
};
export function ShortsHumanReviewPanel({
  scope,
  blocked,
  onGuardChange,
  onClose,
}: {
  scope: HumanReviewScope;
  blocked: boolean;
  onGuardChange: (guard: boolean) => void;
  onClose: () => void;
}) {
  const [ctx, setCtx] = useState<HumanReviewState | null>(null),
    [fields, setFields] = useState<ShortsHumanFields>(blank),
    [baseline, setBaseline] = useState(JSON.stringify(blank())),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const dirty = JSON.stringify(fields) !== baseline,
    live = useRef(true),
    pending = useRef(false),
    controller = useRef<AbortController | null>(null),
    generation = useRef(0),
    key = useRef('');
  const next = JSON.stringify({ scope, blocked });
  if (key.current !== next) {
    key.current = next;
    generation.current++;
  }
  const guardRef = useRef(onGuardChange);
  guardRef.current = onGuardChange;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      controller.current?.abort();
      guardRef.current(false);
    };
  }, []);
  useEffect(() => {
    controller.current?.abort();
    setCtx(null);
    setError('');
    setNotice('');
  }, [next]);
  useEffect(() => {
    guardRef.current(dirty || busy);
  }, [dirty, busy]);
  function edit(v: Partial<ShortsHumanFields>) {
    generation.current++;
    guardRef.current(true);
    setFields(f => ({ ...f, ...v }));
  }
  async function execute(kind: 'read' | 'save') {
    if (
      pending.current ||
      busy ||
      blocked ||
      (kind === 'read' && dirty) ||
      (kind === 'save' && !ctx)
    )
      return;
    pending.current = true;
    guardRef.current(true);
    setBusy(true);
    setError('');
    setNotice('');
    const expected = generation.current,
      c = new AbortController();
    controller.current = c;
    const current = () => live.current && !blocked && generation.current === expected;
    try {
      const result = await requestShortsHumanReview(
        scope,
        kind === 'read' ? { kind: 'read' } : { kind: 'save', expected: ctx!, fields },
        { current, signal: c.signal }
      );
      if (!result || !current()) return;
      setCtx(result);
      if (kind === 'save') {
        setBaseline(JSON.stringify(fields));
        setNotice('사람 평가를 새 버전으로 저장했습니다. 추천 점수와 구간은 그대로입니다.');
      } else setNotice('저장된 원래 구간과 평가 이력을 읽었습니다. 새 평가는 직접 입력해 주세요.');
    } catch (e) {
      if (current() && !c.signal.aborted) setError((e as Error).message);
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
  }
  const canSave =
    !!ctx?.sourceCurrent &&
    dirty &&
    !!fields.note.trim() &&
    fields.note.length <= 2000 &&
    [fields.sentence, fields.context, fields.goal].some(x => x !== 'unreviewed');
  return (
    <section className="desk-panel" aria-label="숏츠 사람 평가">
      <h3>저장 구간 {scope.candidateIndex + 1} · 사람 평가</h3>
      <p>
        저장 당시의 원래 구간 {scope.candidate.start}~{scope.candidate.end}초 ·{' '}
        {scope.candidate.title}
      </p>
      <p>
        원문 자막과 영상을 사람이 확인한 뒤 아래 기준과 근거를 기록합니다. 평가 저장은 추천 구간
        수정·생성·검토 승인·게시를 실행하지 않습니다.
      </p>
      {dirty && (
        <p role="status">
          저장하지 않은 사람 평가가 있습니다. 저장하거나 입력을 버린 뒤 다른 작업으로 이동하세요.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <button
        style={{ minHeight: 44 }}
        disabled={busy || blocked || dirty}
        onClick={() => void execute('read')}
      >
        이 구간의 저장 평가 읽기
      </button>
      {ctx && (
        <>
          <p>{ctx.scoreDefinition}</p>
          <p>{ctx.scoreUncertainty}</p>
          {!ctx.sourceCurrent && (
            <p role="alert">
              추천 당시 원본이 바뀌었거나 확인되지 않습니다. 이력만 읽으며 새 평가를 저장할 수
              없습니다.
            </p>
          )}
          <fieldset
            disabled={busy || blocked || !ctx.sourceCurrent}
            style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
          >
            {(Object.keys(labels) as (keyof typeof labels)[]).map(k => (
              <label key={k}>
                {labels[k]}
                <Select
                  aria-label={labels[k]}
                  value={fields[k]}
                  onChange={e => edit({ [k]: e.target.value })}
                >
                  {Object.entries(ratingLabels).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
            <label>
              사람이 확인한 근거
              <textarea
                aria-label="숏츠 사람 평가 근거"
                rows={4}
                maxLength={2000}
                value={fields.note}
                onChange={e => edit({ note: e.target.value })}
              />
            </label>
            <button
              style={{ minHeight: 44 }}
              disabled={!canSave}
              onClick={() => void execute('save')}
            >
              사람 평가를 새 버전으로 저장
            </button>
          </fieldset>
          <h4>저장 평가 이력 · {ctx.version}개 버전</h4>
          {ctx.reviews.length === 0 ? (
            <p>아직 사람이 저장한 평가가 없습니다.</p>
          ) : (
            ctx.reviews.map(r => (
              <article key={r.id} className="desk-row">
                <b>
                  평가 v{r.version} ·{' '}
                  {r.current
                    ? '현재 저장 추천 원본과 일치'
                    : '당시 원본의 기록 · 현재성 확인 안 됨'}
                </b>
                <p>
                  {r.createdAt} · {r.candidate.start}~{r.candidate.end}초 · {r.candidate.title}
                </p>
                <p>
                  {Object.keys(labels)
                    .map(
                      k =>
                        labels[k as keyof typeof labels] +
                        ': ' +
                        ratingLabels[r[k as keyof typeof labels]]
                    )
                    .join(' / ')}
                </p>
                <p style={{ whiteSpace: 'pre-wrap' }}>{r.note}</p>
              </article>
            ))
          )}
        </>
      )}
      <button
        style={{ minHeight: 44 }}
        disabled={busy}
        onClick={() => {
          generation.current++;
          controller.current?.abort();
          setFields(blank());
          setBaseline(JSON.stringify(blank()));
          guardRef.current(false);
          onClose();
        }}
      >
        입력 버리고 평가 닫기
      </button>
    </section>
  );
}
