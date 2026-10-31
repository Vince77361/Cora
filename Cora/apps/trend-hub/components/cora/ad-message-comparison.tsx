'use client';
import React from 'react';
import type { AdMessageView } from '@/lib/cora/ad-message-request';
const location = (path: string) => {
  if (path === 'caption') return '편집 캡션';
  if (path === 'concept.hook') return '제안 첫 장 문구';
  if (path === 'concept.caption') return '제안 캡션';
  const card = path.match(/^(concept\.)?slides\[(\d+)\]\.(.+)$/);
  if (!card) return '문안';
  const field = card[3],
    layer = field.match(/^textLayers\[(\d+)\]\.text$/);
  return (
    (card[1] ? '제안 ' : '편집 ') +
    (Number(card[2]) + 1) +
    '장 · ' +
    (layer
      ? '추가 글자 ' + (Number(layer[1]) + 1)
      : (({ headline: '제목', body: '본문', subtitle: '자막' } as Record<string, string>)[field] ??
        '문안'))
  );
};
export function AdMessageComparison({
  view,
  onClose,
}: {
  view: AdMessageView;
  onClose: () => void;
}) {
  return (
    <section aria-label="저장 광고 문안 비교">
      <h3>저장 광고안의 문안 차이</h3>
      <p>{view.limit}</p>
      <p>
        이름이 달라도 문안이 같을 수 있습니다. 숨김·투명 글자도 저장 원문에 포함합니다. 성과와 A/B
        결과는 이 비교에서 검수하지 않습니다.
      </p>
      <button style={{ minHeight: 44 }} onClick={onClose}>
        문안 비교 닫기
      </button>
      {view.pairs.map(pair => (
        <article key={pair.beforeIndex + '-' + pair.afterIndex}>
          <h4>
            {pair.beforeIndex + 1}안 ↔ {pair.afterIndex + 1}안
          </h4>
          <p>
            이름: {pair.labels.before} ↔ {pair.labels.after} ·{' '}
            {pair.labels.changed ? '다른 이름' : '같은 이름'}
          </p>
          <p>
            {pair.literalTextEqual ? '저장 문안이 같습니다.' : '저장 문안이 다릅니다.'} 비율:{' '}
            {pair.ratio.before} ↔ {pair.ratio.after} ·{' '}
            {pair.ratio.changed ? '비율도 다름' : '같은 비율'}
          </p>
          {pair.differences.map(diff => (
            <details key={diff.path}>
              <summary>{location(diff.path)}</summary>
              <p style={{ whiteSpace: 'pre-wrap' }}>
                앞 안:{' '}
                {diff.before === null
                  ? '해당 위치 없음'
                  : diff.before === ''
                    ? '빈 문안'
                    : diff.before}
              </p>
              <p style={{ whiteSpace: 'pre-wrap' }}>
                뒤 안:{' '}
                {diff.after === null
                  ? '해당 위치 없음'
                  : diff.after === ''
                    ? '빈 문안'
                    : diff.after}
              </p>
            </details>
          ))}
        </article>
      ))}
    </section>
  );
}
