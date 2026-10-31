// 장면 편집기의 고급 조절 칸(나누기·속도·구도·색·효과음·내보내기).
'use client';
import { useState } from 'react';
import type { VideoScene } from '@/features/video/utils/scene-doc';
import { CLIP_SPEEDS } from '@/features/video/utils/scene-doc';
import { GRADE_PRESETS, NO_GRADE, type ColorGrade } from '@/features/video/render/grade';
import { BUILTIN_SFX, MAX_SCENE_SFX, type SceneSfx } from '@/features/video/utils/sfx';
import {
  EXPORT_CHOICES,
  DEFAULT_EXPORT,
  GIF_MAX_SECONDS,
  type ExportSettings,
} from '@/features/video/utils/export-settings';
import type { AudioItem } from './nle/types';
import { Select } from '@/components/ui/select';
import { FRAME_BLACK } from '@/features/video/utils/frame-colors';

/** 고른 장면을 그 안의 한 시각에서 나눈다(각 부분은 최소 1초). */
export function SplitControl({
  scene,
  disabled,
  onSplit,
}: {
  scene: VideoScene;
  disabled: boolean;
  onSplit: (at: number) => void;
}) {
  const max = Math.round((scene.seconds - 1) * 10) / 10,
    [at, setAt] = useState(Math.min(max, Math.max(1, Math.round(scene.seconds * 5) / 10)));
  const ok = scene.seconds >= 2 && at >= 1 && at <= max;
  return (
    <div className="vedit-row">
      <label className="vedit-field">
        나눌 위치(초)
        <input
          type="number"
          aria-label="나눌 위치"
          min={1}
          max={max}
          step={0.1}
          value={at}
          onChange={e => setAt(Number(e.target.value))}
        />
      </label>
      <button className="vedit-btn" disabled={disabled || !ok} onClick={() => onSplit(at)}>
        여기서 장면 나누기
      </button>
      {!ok && (
        <span className="vedit-reason">
          {scene.seconds < 2
            ? '2초 이상인 장면만 나눌 수 있어요.'
            : `1~${max}초 사이로 적어 주세요.`}
        </span>
      )}
    </div>
  );
}

/** 클립 속도: 슬로모션(0.5배)부터 2배속까지. 2배속이면 장면이 클립을 두 배 쓴다. */
export function SpeedSelect({ speed, onChange }: { speed: number; onChange: (v: number) => void }) {
  return (
    <label className="vedit-field">
      영상 속도
      <Select aria-label="영상 속도" value={speed} onChange={e => onChange(Number(e.target.value))}>
        {CLIP_SPEEDS.map(v => (
          <option key={v} value={v}>
            {v === 1 ? '보통 (1배)' : v < 1 ? `느리게 ${v}배` : `빠르게 ${v}배`}
          </option>
        ))}
      </Select>
    </label>
  );
}

/** 색 보정의 CSS 근사(뷰어용). 정확한 색은 렌더(grade.ts)에서 나온다. */
export const cssFilter = (g: ColorGrade) => {
  const p = {
    none: '',
    warm: 'sepia(.25) saturate(1.1)',
    cool: 'hue-rotate(15deg) saturate(.95)',
    mono: 'grayscale(1)',
    vivid: 'saturate(1.35) contrast(1.1)',
    film: 'sepia(.2) saturate(.82) contrast(.9) brightness(1.04)',
  }[g.preset];
  return `${p} brightness(${1 + g.brightness}) contrast(${g.contrast}) saturate(${g.saturation})`.trim();
};

/** 사진·영상의 어느 부분을 보일지(보이게 둘 지점 + 확대)와 색 보정을 실시간 미리 보기와 함께. */
export function FrameAndColor({
  scene,
  compact,
  onChange,
  onApplyAll,
}: {
  scene: VideoScene;
  compact?: boolean;
  onChange: (p: Pick<VideoScene, 'frame' | 'color'>) => void;
  onApplyAll: (g: ColorGrade | undefined) => void;
}) {
  const f = scene.frame ?? { x: 0.5, y: 0.5, zoom: 1 },
    g = scene.color ?? NO_GRADE;
  const setF = (n: Partial<typeof f>) => {
    const v = { ...f, ...n };
    onChange({
      frame: v.x === 0.5 && v.y === 0.5 && v.zoom === 1 ? undefined : v,
      color: scene.color,
    });
  };
  const setG = (n: Partial<ColorGrade>) => {
    const v = { ...g, ...n };
    onChange({
      frame: scene.frame,
      color:
        v.preset === 'none' && v.brightness === 0 && v.contrast === 1 && v.saturation === 1
          ? undefined
          : v,
    });
  };
  return (
    <div className="vedit-panel" aria-label="화면 위치와 색">
      <h3>화면 위치·확대와 색 보정</h3>
      <div className="vedit-row" style={{ alignItems: 'flex-start' }}>
        {scene.image && !compact && (
          <div
            style={{
              width: 120,
              aspectRatio: '9 / 16',
              overflow: 'hidden',
              borderRadius: 6,
              background: FRAME_BLACK,
              flex: 'none',
            }}
            aria-hidden="true"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={scene.image}
              alt=""
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: `${f.x * 100}% ${f.y * 100}%`,
                transform: `scale(${f.zoom})`,
                transformOrigin: `${f.x * 100}% ${f.y * 100}%`,
                filter: cssFilter(g),
              }}
            />
          </div>
        )}
        <div className="vedit-grid" style={{ flex: 1 }}>
          <label className="vedit-field">
            가로 위치 {Math.round(f.x * 100)}%
            <input
              type="range"
              aria-label="가로 위치"
              min={0}
              max={1}
              step={0.05}
              value={f.x}
              onChange={e => setF({ x: Number(e.target.value) })}
            />
          </label>
          <label className="vedit-field">
            세로 위치 {Math.round(f.y * 100)}%
            <input
              type="range"
              aria-label="세로 위치"
              min={0}
              max={1}
              step={0.05}
              value={f.y}
              onChange={e => setF({ y: Number(e.target.value) })}
            />
          </label>
          <label className="vedit-field">
            확대 {f.zoom.toFixed(2)}배
            <input
              type="range"
              aria-label="확대"
              min={1}
              max={3}
              step={0.05}
              value={f.zoom}
              onChange={e => setF({ zoom: Number(e.target.value) })}
            />
          </label>
          <label className="vedit-field">
            색 필터
            <Select
              aria-label="색 필터"
              value={g.preset}
              onChange={e => setG({ preset: e.target.value as ColorGrade['preset'] })}
            >
              {GRADE_PRESETS.map(p => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </label>
          <label className="vedit-field">
            밝기 {Math.round(g.brightness * 100)}
            <input
              type="range"
              aria-label="밝기"
              min={-0.3}
              max={0.3}
              step={0.02}
              value={g.brightness}
              onChange={e => setG({ brightness: Number(e.target.value) })}
            />
          </label>
          <label className="vedit-field">
            대비 {Math.round(g.contrast * 100)}%
            <input
              type="range"
              aria-label="대비"
              min={0.5}
              max={1.5}
              step={0.05}
              value={g.contrast}
              onChange={e => setG({ contrast: Number(e.target.value) })}
            />
          </label>
          <label className="vedit-field">
            채도 {Math.round(g.saturation * 100)}%
            <input
              type="range"
              aria-label="채도"
              min={0}
              max={2}
              step={0.05}
              value={g.saturation}
              onChange={e => setG({ saturation: Number(e.target.value) })}
            />
          </label>
        </div>
      </div>
      <div className="vedit-row">
        <button
          className="vedit-btn"
          onClick={() => onChange({ frame: undefined, color: undefined })}
        >
          위치·색 처음대로
        </button>
        <button className="vedit-btn" onClick={() => onApplyAll(scene.color)}>
          이 색 보정을 모든 장면에
        </button>
        <span className="vedit-muted">
          위치·확대는 뷰어에 바로 보입니다. 색은 비슷하게 보이고 정확한 색은 MP4에서 나옵니다. 색
          보정은 사진·영상에만 걸리고 글자에는 걸리지 않습니다.
        </span>
      </div>
    </div>
  );
}

/** 장면의 효과음 최대 세 개: 기본 합성음 또는 사용자가 올린 오디오. */
export function SfxControl({
  scene,
  audio,
  onChange,
}: {
  scene: VideoScene;
  audio: AudioItem[];
  onChange: (sfx: SceneSfx[] | undefined) => void;
}) {
  const list = scene.sfx ?? [],
    set = (next: SceneSfx[]) => onChange(next.length ? next : undefined);
  const label = (id: string) =>
    BUILTIN_SFX.find(b => b.id === id)?.label ??
    audio.find(a => `${a.id}.${a.ext}` === id)?.name ??
    id;
  return (
    <div className="vedit-panel" aria-label="효과음">
      <h3>
        효과음 ({list.length}/{MAX_SCENE_SFX})
      </h3>
      {list.map((x, k) => (
        <div key={k} className="vedit-row">
          <label className="vedit-field">
            소리
            <Select
              aria-label={`효과음 ${k + 1}`}
              value={x.sound}
              onChange={e =>
                set(list.map((y, j) => (j === k ? { ...y, sound: e.target.value } : y)))
              }
            >
              <optgroup label="기본 효과음">
                {BUILTIN_SFX.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </optgroup>
              {audio.length > 0 && (
                <optgroup label="내가 올린 소리">
                  {audio.map(a => (
                    <option key={a.id} value={`${a.id}.${a.ext}`}>
                      {a.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </label>
          <label className="vedit-field">
            시작(초)
            <input
              type="number"
              min={0}
              max={Math.max(0, scene.seconds - 0.1)}
              step={0.1}
              value={x.at}
              onChange={e => {
                const v = Number(e.target.value);
                if (v >= 0 && v < scene.seconds)
                  set(list.map((y, j) => (j === k ? { ...y, at: v } : y)));
              }}
            />
          </label>
          <label className="vedit-field">
            볼륨 {Math.round(x.volume * 100)}%
            <input
              type="range"
              min={0}
              max={1.5}
              step={0.05}
              value={x.volume}
              onChange={e =>
                set(list.map((y, j) => (j === k ? { ...y, volume: Number(e.target.value) } : y)))
              }
            />
          </label>
          <button
            className={`vedit-btn vedit-danger`}
            aria-label={`${label(x.sound)} 빼기`}
            onClick={() => set(list.filter((_, j) => j !== k))}
          >
            빼기
          </button>
        </div>
      ))}
      <div className="vedit-row">
        <button
          className="vedit-btn"
          disabled={list.length >= MAX_SCENE_SFX}
          onClick={() => set([...list, { sound: 'builtin:pop', at: 0, volume: 0.8 }])}
        >
          효과음 더하기
        </button>
        <span className="vedit-muted">
          기본 효과음은 Cora가 직접 합성한 소리라 이용 조건이 따로 없습니다. 다른 소리는 음악
          올리기로 넣은 뒤 고르세요.
        </span>
      </div>
    </div>
  );
}

/** 최종 MP4 옵션: 크기, 프레임, 화질, 선택적 GIF. */
export function ExportControl({
  value,
  seconds,
  onChange,
}: {
  value: ExportSettings;
  seconds: number;
  onChange: (v: ExportSettings) => void;
}) {
  const gifTooLong = value.format === 'gif' && seconds > GIF_MAX_SECONDS;
  return (
    <details className="vedit-field">
      <summary>
        내보내기 설정: {EXPORT_CHOICES.format.find(c => c[0] === value.format)![1]} ·{' '}
        {EXPORT_CHOICES.scale.find(c => c[0] === value.scale)![1]} · {value.fps}fps · 화질{' '}
        {EXPORT_CHOICES.quality.find(c => c[0] === value.quality)![1]}
      </summary>
      <div className="vedit-grid">
        <label className="vedit-field">
          형식
          <Select
            aria-label="내보내기 형식"
            value={value.format}
            onChange={e =>
              onChange({ ...value, format: e.target.value as ExportSettings['format'] })
            }
          >
            {EXPORT_CHOICES.format.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
        <label className="vedit-field">
          크기
          <Select
            aria-label="내보내기 크기"
            value={value.scale}
            onChange={e =>
              onChange({ ...value, scale: Number(e.target.value) as ExportSettings['scale'] })
            }
          >
            {EXPORT_CHOICES.scale.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
        <label className="vedit-field">
          프레임
          <Select
            aria-label="내보내기 프레임"
            value={value.fps}
            onChange={e =>
              onChange({ ...value, fps: Number(e.target.value) as ExportSettings['fps'] })
            }
          >
            {EXPORT_CHOICES.fps.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
        <label className="vedit-field">
          화질
          <Select
            aria-label="내보내기 화질"
            value={value.quality}
            onChange={e =>
              onChange({ ...value, quality: e.target.value as ExportSettings['quality'] })
            }
          >
            {EXPORT_CHOICES.quality.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </label>
      </div>
      {gifTooLong && (
        <span role="alert" className="vedit-error">
          GIF는 {GIF_MAX_SECONDS}초 이하 영상만 만들 수 있어요(지금 약 {seconds}초).
        </span>
      )}
      <button className="vedit-btn" onClick={() => onChange(DEFAULT_EXPORT)}>
        기본값으로
      </button>
    </details>
  );
}
