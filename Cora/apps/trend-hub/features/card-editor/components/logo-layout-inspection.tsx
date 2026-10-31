'use client';
import { useEffect, useRef, useState } from 'react';
import type { Draft, Project } from '@/features/card-editor/utils/model';
import { orderedLayers } from '@/features/card-editor/utils/layers';
import {
  requestLogoLayout,
  type LogoLayoutReport,
} from '@/features/card-editor/utils/logo-layout-request';
import styles from './studio.module.css';

export function LogoLayoutInspection({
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
    report: LogoLayoutReport;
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
      const report = await requestLogoLayout(actorId, draft, project, {
        signal: ac.signal,
        current,
      });
      if (report && current()) setResult({ key, generation, report });
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : '로고 배치를 확인하지 못했습니다.');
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
  const name = (card: number, id: string) => {
    const layers = draft.slides[card] ? orderedLayers(draft.slides[card]) : [],
      i = layers.findIndex(l => l.id === id);
    const kind = { logo: '로고', text: '텍스트', image: '이미지', shape: '도형' }[
      layers[i]?.type ?? 'shape'
    ];
    return kind + ' 요소 ' + (i + 1);
  };
  return (
    <section aria-label="저장 로고 배치 확인">
      <h4>저장본 전체 카드의 로고 배치</h4>
      <p className={styles.hint}>
        추가한 로고와 다른 요소의 회전된 상자가 겹치는지, 캔버스 밖인지 확인합니다. 기본 카드
        문안·사진과 실제 픽셀·한국어 글리프는 별도로 확인해 주세요. 이미지의 빈 영역도 상자에
        포함됩니다.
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
            ? '저장본 확인 중…'
            : project
              ? '저장본 v' + project.version + ' 로고 배치 확인'
              : '저장 후 로고 배치 확인'}
        </button>
        {(report || busy || error) && (
          <button
            type="button"
            className={styles.secondary}
            style={{ minHeight: 44 }}
            onClick={close}
          >
            로고 배치 결과 닫기
          </button>
        )}
      </div>
      {dirty && (
        <p className={styles.hint}>
          편집 내용을 먼저 저장해 주세요. 입력이 바뀌면 이전 조회 결과가 닫힙니다.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {report && (
        <div role="status">
          <p>
            저장본 v{report.projectVersion} · {report.inspection.ratio} · 모든 카드의 추가 로고를
            확인했습니다. 승인이나 실제 가림 판정은 포함하지 않습니다.
          </p>
          {report.inspection.cards.map(card => (
            <div key={card.slideId}>
              <strong>카드 {card.index + 1}</strong>
              {!card.logos.length ? (
                <p>추가한 로고 없음</p>
              ) : (
                <ul>
                  {card.logos.map(logo => (
                    <li key={logo.layerId}>
                      {name(card.index, logo.layerId)}
                      {logo.locked ? ' · 잠금' : ''}:{' '}
                      {!logo.visible ? (
                        '숨김 또는 투명 · 겹침 경고 제외'
                      ) : (
                        <>
                          {logo.canvasOverflow ? '캔버스 밖 배치 · ' : ''}
                          {logo.overlapIds.length
                            ? '상자 겹침: ' +
                              logo.overlapIds.map(id => name(card.index, id)).join(', ')
                            : '다른 추가 요소와 상자 겹침 없음'}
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
    </section>
  );
}
