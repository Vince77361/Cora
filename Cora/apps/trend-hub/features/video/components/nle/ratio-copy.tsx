'use client';
// 다른 비율로 만들기(MP4 내보내기 메뉴 안): 저장본을 새 비율 복사본으로 만들고 그 문서를 연다. 고친 곳이 있으면 먼저 저장한다.
import React from 'react';
import s from './nle.module.css';
import { RATIO_LABELS } from '../../utils/reframe';
import type { VideoDoc } from '../../utils/scene-doc';

export function RatioCopy({
  ratio,
  busy,
  dirty,
  onCopy,
}: {
  ratio: VideoDoc['ratio'];
  busy: string;
  dirty: number;
  onCopy: (r: VideoDoc['ratio']) => void;
}) {
  return (
    <div
      role="group"
      aria-label="다른 비율로 만들기"
      style={{
        display: 'grid',
        gap: 6,
        marginTop: 10,
        paddingTop: 10,
        borderTop: '1px solid #e5e8eb',
      }}
    >
      <b style={{ fontSize: 13 }}>다른 비율로 만들기</b>
      <p className={s.note} style={{ margin: 0 }}>
        지금 {RATIO_LABELS[ratio]}. 복사본을 만들어 열어요(이 영상은 그대로).
        {dirty > 0 ? ' 고친 곳은 먼저 저장해요.' : ''}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {(Object.keys(RATIO_LABELS) as VideoDoc['ratio'][])
          .filter(r => r !== ratio)
          .map(r => (
            <button
              key={r}
              type="button"
              className={s.btn}
              disabled={!!busy}
              onClick={() => onCopy(r)}
            >
              {busy === 'ratio' ? '만드는 중…' : RATIO_LABELS[r]}
            </button>
          ))}
      </div>
    </div>
  );
}
