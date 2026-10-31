'use client';
// 전환에 걸리는 시간(유비 10/29): 빠르게·보통·느긋하게 단추와 0.1초 단위 막대. 장면 칸에서는 '영상 기본값'을 따를 수 있다.
import s from './nle.module.css';
import { TRANSITION_MIN, TRANSITION_MAX } from '@/features/video/utils/scene-doc';
import { TRANSITION_SECONDS } from '@/features/video/utils/playback';

export const SPEED_PRESETS: [number, string][] = [
  [0.15, '빠르게'],
  [TRANSITION_SECONDS, '보통'],
  [0.6, '느긋하게'],
];

/** value가 없으면 fallback(영상 기본값 또는 0.3초)을 쓰는 중. allowDefault면 '영상 기본값' 단추가 생긴다. */
export function TransitionSpeed({
  label,
  value,
  fallback,
  allowDefault,
  onChange,
}: {
  label: string;
  value: number | undefined;
  fallback: number;
  allowDefault?: boolean;
  onChange: (v: number | undefined) => void;
}) {
  const shown = value ?? fallback;
  return (
    <div className={s.field}>
      <span>
        {label} · {shown}초
      </span>
      <div className={s.seg} role="radiogroup" aria-label={label}>
        {allowDefault && (
          <button
            type="button"
            role="radio"
            aria-checked={value === undefined}
            onClick={() => onChange(undefined)}
          >
            영상 기본값
          </button>
        )}
        {SPEED_PRESETS.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value !== undefined || !allowDefault ? shown === v : false}
            onClick={() => onChange(v)}
          >
            {l}
          </button>
        ))}
      </div>
      <input
        type="range"
        aria-label={`${label}(초)`}
        min={TRANSITION_MIN}
        max={TRANSITION_MAX}
        step={0.05}
        value={shown}
        onChange={e => onChange(Math.round(+e.target.value * 100) / 100)}
      />
    </div>
  );
}
