'use client';
import { useEffect, useRef, useState } from 'react';
import type { Draft, Project } from '@/features/card-editor/utils/model';
import { artwork } from '@/features/card-editor/services/artwork';
import { orderedLayers } from '@/features/card-editor/utils/layers';
import {
  requestDraftTextMeasurement,
  type DraftTextReport,
} from '@/features/card-editor/utils/draft-text-measure-request';
import styles from './studio.module.css';

export function DraftTextInspection({
  actorId,
  draft,
  project,
  scopeKey,
  dirty,
  blocked,
}: {
  actorId: string;
  draft: Draft;
  project: Project | null;
  scopeKey: string;
  dirty: boolean;
  blocked: boolean;
}) {
  const key = JSON.stringify([actorId, project, draft, scopeKey, dirty, blocked]);
  const context = useRef({ key, generation: 0 });
  if (context.current.key !== key)
    context.current = { key, generation: context.current.generation + 1 };
  const live = useRef(false),
    controller = useRef<AbortController | null>(null);
  const [result, setResult] = useState<{
    key: string;
    generation: number;
    report: DraftTextReport;
  } | null>(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    controller.current?.abort();
    controller.current = null;
    setResult(null);
    setError('');
    setBusy(false);
  }, [key]);
  const close = () => {
    controller.current?.abort();
    controller.current = null;
    setResult(null);
    setError('');
    setBusy(false);
  };
  const read = async () => {
    if (!project || dirty || blocked || controller.current) return;
    const ac = new AbortController();
    controller.current = ac;
    const generation = context.current.generation;
    const current = () =>
      live.current &&
      context.current.key === key &&
      context.current.generation === generation &&
      controller.current === ac;
    setBusy(true);
    setResult(null);
    setError('');
    try {
      const report = await requestDraftTextMeasurement(
        actorId,
        draft,
        project,
        (s, d, i) => artwork(s, d, i).svg,
        { signal: ac.signal, current }
      );
      if (report && current()) setResult({ key, generation, report });
    } catch (e) {
      if (current())
        setError(e instanceof Error ? e.message : '전체 글자 영역을 확인하지 못했습니다.');
    } finally {
      if (current()) {
        controller.current = null;
        setBusy(false);
      }
    }
  };
  const report =
    !dirty && !blocked && result?.key === key && result.generation === context.current.generation
      ? result.report
      : null;
  const name = (index: number, id: string) => {
    const layers = orderedLayers(draft.slides[index]),
      position = layers.findIndex(l => l.id === id);
    return (
      { text: '텍스트', image: '이미지', logo: '로고', shape: '도형' }[
        layers[position]?.type ?? 'shape'
      ] +
      ' 요소 ' +
      (position + 1)
    );
  };
  return (
    <section aria-label="저장본 전체 글자 확인">
      <h4>저장본 전체 카드의 추가 글자</h4>
      <p className={styles.hint}>
        추가한 텍스트의 현재 브라우저 글자 영역을 상자·캔버스와 비교합니다. 기본 문안 전체 넘침,
        사진 내용·실제 가림, 글리프와 의미 품질은 별도로 확인해 주세요.
      </p>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.secondary}
          style={{ minHeight: 44 }}
          disabled={!project || dirty || blocked || busy}
          onClick={read}
        >
          {busy
            ? '전체 글자 확인 중…'
            : project
              ? '저장본 v' + project.version + ' 전체 글자 확인'
              : '저장 후 전체 글자 확인'}
        </button>
        {(report || busy || error) && (
          <button
            type="button"
            className={styles.secondary}
            style={{ minHeight: 44 }}
            onClick={close}
          >
            전체 글자 결과 닫기
          </button>
        )}
      </div>
      {dirty && (
        <p className={styles.hint}>
          편집 내용을 먼저 저장해 주세요. 입력이나 선택이 바뀌면 이전 결과가 닫힙니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <div role="status" aria-label="전체 카드 글자 영역 결과">
          <p>
            저장본 v{report.projectVersion} · 추가 텍스트를 카드 순서대로 확인했습니다. 크기나
            문안을 자동으로 바꾸지 않습니다.
          </p>
          {report.inspection.cards.map(card => (
            <div key={card.slideId}>
              <strong>카드 {card.index + 1}</strong>
              {!card.texts.length ? (
                <p>추가한 텍스트 없음</p>
              ) : (
                <ul>
                  {card.texts.map(row => (
                    <li key={row.layerId}>
                      텍스트 요소 {row.layerIndex}
                      {row.locked ? ' · 잠금' : ''}:{' '}
                      {!row.visible
                        ? '숨김·투명·빈 문구 · 실측과 경고 제외'
                        : row.measurement && (
                            <>
                              <span>
                                {row.measurement.bounds.width.toFixed(1)} ×{' '}
                                {row.measurement.bounds.height.toFixed(1)}px
                              </span>
                              <p>
                                {row.measurement.boxOverflow
                                  ? '글자 상자 경계 넘침'
                                  : '글자 상자 안'}{' '}
                                ·{' '}
                                {row.measurement.canvasOverflow
                                  ? '회전한 글자 영역 캔버스 밖'
                                  : '회전한 글자 영역 캔버스 안'}
                              </p>
                              <p>
                                {row.measurement.overlapIds.length
                                  ? '다른 추가 요소와 영역 겹침: ' +
                                    row.measurement.overlapIds
                                      .map(id => name(card.index, id))
                                      .join(', ')
                                  : '다른 추가 요소와 영역 겹침 없음'}{' '}
                                · 기본 사진 상자 {row.measurement.baseOverlapCounts.photo}개 / 기본
                                글자 영역 {row.measurement.baseOverlapCounts.text}개 겹침 참고
                              </p>
                            </>
                          )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
      <small>
        사각 영역 겹침 참고이며 사진 픽셀·회전 다각형·서버 서체 품질 판정은 아닙니다. 잠긴 글자도
        검사하고 숨김·투명·빈 글자는 제외합니다.
      </small>
    </section>
  );
}
