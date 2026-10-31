'use client';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { Draft } from '@/features/card-editor';
import { completeSavedAudioUpload } from '@/features/card-editor';
import { savedAudioBytes, savedAudioInfo } from '@/features/card-editor';
import styles from '@/features/card-editor/components/studio.module.css';
export function SavedAudioEditor({
  draft,
  scopeKey,
  disabled,
  onChange,
  onReading,
}: {
  draft: Draft;
  scopeKey: string;
  disabled: boolean;
  onChange: (draft: Draft) => void;
  onReading: (reading: boolean) => void;
}) {
  const audio = draft.backgroundAudio;
  const [license, setLicense] = useState(''),
    [error, setError] = useState(''),
    [reading, setReading] = useState(false);
  const live = useRef({ draft, scopeKey, disabled }),
    seq = useRef(0),
    mounted = useRef(true),
    player = useRef<HTMLAudioElement>(null);
  if (
    live.current.draft !== draft ||
    live.current.scopeKey !== scopeKey ||
    live.current.disabled !== disabled
  )
    seq.current++;
  live.current = { draft, scopeKey, disabled };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      seq.current++;
      onReading(false);
    };
  }, [onReading]);
  useEffect(() => {
    setLicense('');
    setError('');
    setReading(false);
    onReading(false);
  }, [scopeKey, onReading]);
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.pause();
    p.volume = audio?.volume ?? 0.5;
    return () => p.pause();
  }, [audio, scopeKey, disabled]);
  function patch(p: Partial<NonNullable<Draft['backgroundAudio']>>) {
    if (!disabled && audio) onChange({ ...draft, backgroundAudio: { ...audio, ...p } });
  }
  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file || disabled || reading) return;
    const n = ++seq.current,
      current = () =>
        mounted.current &&
        seq.current === n &&
        live.current.draft === draft &&
        live.current.scopeKey === scopeKey &&
        !live.current.disabled;
    setError('');
    setReading(true);
    onReading(true);
    try {
      const next = await completeSavedAudioUpload(
        file,
        audio?.license ?? license,
        () => file.arrayBuffer(),
        current,
        audio
      );
      if (next && current()) onChange({ ...draft, backgroundAudio: next });
    } catch (err) {
      if (current())
        setError(
          err instanceof Error && err.message !== 'INVALID_SAVED_AUDIO'
            ? err.message
            : '16-bit PCM WAV와 이용조건 메모를 확인해 주세요.'
        );
    } finally {
      if (mounted.current && live.current.scopeKey === scopeKey) {
        setReading(false);
        onReading(false);
      }
    }
  }
  let description = '';
  try {
    if (audio) {
      const info = savedAudioInfo(savedAudioBytes(audio.data));
      description = `${info.duration.toFixed(2)}초 · ${info.sampleRate}Hz · ${info.channels === 1 ? '모노' : '스테레오'} · ${info.bytes.toLocaleString()} 바이트`;
    }
  } catch {
    description = '음원 형식을 확인해 주세요.';
  }
  return (
    <details className={styles.panel} aria-label="저장 영상 배경음악">
      <summary>영상 배경음악 · {audio ? '선택됨' : '없음 (무음)'}</summary>
      <p className={styles.hint}>
        사용할 권한이 있는 WAV를 직접 선택해 주세요. 이용조건 메모는 권리 확인을 대신하지 않습니다.
        16-bit PCM, 모노·스테레오, 8~48kHz, 0.5~120초, 2MiB 이하를 지원합니다. MP3·M4A와 URL은
        지원하지 않습니다.
      </p>
      <fieldset disabled={disabled || reading}>
        <label>
          음원 이용조건 메모
          <input
            aria-label="음원 이용조건 메모"
            maxLength={200}
            value={audio?.license ?? license}
            onChange={e =>
              audio ? patch({ license: e.target.value }) : setLicense(e.target.value)
            }
            placeholder="예: 직접 만든 음원 · 이 콘텐츠에 사용"
          />
        </label>
        <label>
          배경음악 WAV 선택
          <input
            aria-label="배경음악 WAV 선택"
            type="file"
            accept=".wav,audio/wav,audio/x-wav"
            disabled={!(audio?.license ?? license).trim() || disabled || reading}
            onChange={e => void pick(e)}
          />
        </label>
        {audio && (
          <>
            <p>
              {audio.name} · {description}
            </p>
            <label>
              배경음악 음량 (0~1)
              <input
                aria-label="배경음악 음량"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={audio.volume}
                onChange={e => {
                  const v = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(v) && v >= 0 && v <= 1) patch({ volume: v });
                }}
              />
            </label>
            <label>
              배경음악 끝 페이드 (초)
              <input
                aria-label="배경음악 끝 페이드"
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={audio.fadeOut}
                onChange={e => {
                  const v = e.currentTarget.valueAsNumber;
                  if (Number.isFinite(v) && v >= 0 && v <= 10) patch({ fadeOut: v });
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const { backgroundAudio, ...next } = draft;
                void backgroundAudio;
                onChange(next);
                setLicense('');
              }}
            >
              배경음악 해제
            </button>
          </>
        )}
      </fieldset>
      {audio && !disabled && (
        <audio
          key={scopeKey + audio.data}
          ref={player}
          controls
          preload="none"
          src={audio.data}
          aria-label="선택한 원본 음원 미리듣기"
        />
      )}
      <p className={styles.hint}>
        미리듣기는 원본 음원과 현재 음량입니다. 영상에서는 장면 전체 길이에 맞춰 반복하고 끝
        페이드를 적용합니다. 변경 뒤 작업을 저장해야 MP4와 자료함 보관에 반영됩니다. 음악을 해제한
        새 저장본은 무음이며 과거 보관 파일은 바뀌지 않습니다.
      </p>
      {reading && <p role="status">선택한 WAV를 확인 중입니다. 아직 작업에 반영하지 않았습니다.</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
