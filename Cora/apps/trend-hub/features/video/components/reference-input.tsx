'use client';
// 영상 만들기 '레퍼런스(선택)' 칸: 링크·따라 할 점·영상 파일. 영상은 이 브라우저에서만 프레임을 뽑아 대표 색과 장면 길이를 잰다(서버로 보내지 않음).
import React, { useState } from 'react';
import {
  analyzeReferenceFrames,
  type RefFrame,
  type VideoReference,
  type ReferenceStyle,
} from '../utils/reference';

const MAX_BYTES = 300 * 1024 * 1024,
  MAX_SECONDS = 120;
/** 영상 파일을 브라우저에서 읽어 잰다(앞 2분, 최대 160장, 32px 폭으로 줄여 읽는다). */
export async function analyzeVideoFile(file: File): Promise<ReferenceStyle> {
  if (file.size > MAX_BYTES) throw new Error('레퍼런스 영상은 300MB까지 읽을 수 있어요.');
  const url = URL.createObjectURL(file),
    v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.src = url;
  try {
    await new Promise<void>((res, rej) => {
      v.onloadedmetadata = () => res();
      v.onerror = () => rej(new Error('이 영상을 읽지 못했어요. MP4·MOV 파일로 넣어 주세요.'));
    });
    const dur = Math.min(v.duration, MAX_SECONDS);
    if (!Number.isFinite(dur) || dur <= 0) throw new Error('영상 길이를 읽지 못했어요.');
    const w = 32,
      h = Math.max(8, Math.round((32 * (v.videoHeight || 16)) / (v.videoWidth || 9))),
      c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!,
      step = Math.max(0.25, dur / 160),
      frames: RefFrame[] = [];
    for (let t = 0; t < dur; t += step) {
      await new Promise<void>(res => {
        v.onseeked = () => res();
        v.currentTime = Math.min(t, dur - 0.01);
      });
      ctx.drawImage(v, 0, 0, w, h);
      frames.push({ t, w, h, data: ctx.getImageData(0, 0, w, h).data });
    }
    return analyzeReferenceFrames(frames, dur);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ReferenceInput({
  value,
  onChange,
  disabled,
}: {
  value: VideoReference;
  onChange: (v: VideoReference) => void;
  disabled: boolean;
}) {
  const [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [file, setFile] = useState('');
  const st = value.style;
  return (
    <details className="vedit-panel" open={!!(value.url || value.note || value.style)}>
      <summary>
        <b>레퍼런스(선택)</b> · 따라 하고 싶은 영상이 있으면 넣어 주세요
      </summary>
      <p className="vedit-muted">
        AI가 대본을 쓸 때 분위기·속도·색을 참고하고, 영상 파일에서 읽은 대표 색은 장면 바탕색에
        써요. 영상은 이 브라우저에서만 읽고 서버로 보내지 않아요.
      </p>
      <label className="vedit-field">
        레퍼런스 링크
        <input
          value={value.url ?? ''}
          maxLength={300}
          disabled={disabled}
          placeholder="https://www.youtube.com/@yubintmi"
          onChange={e => onChange({ ...value, url: e.target.value || undefined })}
        />
      </label>
      <label className="vedit-field">
        따라 하고 싶은 점
        <textarea
          rows={2}
          maxLength={500}
          value={value.note ?? ''}
          disabled={disabled}
          placeholder="예: 사진이 2~3초마다 바뀌고, 자막은 아래에 짧게 한 줄"
          onChange={e => onChange({ ...value, note: e.target.value || undefined })}
        />
      </label>
      <label className="vedit-field">
        레퍼런스 영상 파일(선택 · 앞 2분만 읽어요)
        <input
          type="file"
          accept="video/mp4,video/quicktime,video/webm"
          disabled={disabled || !!busy}
          onChange={async e => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy('영상 읽는 중…');
            setError('');
            try {
              const style = await analyzeVideoFile(f);
              setFile(f.name);
              onChange({ ...value, style });
            } catch (x) {
              setError((x as Error).message);
            } finally {
              setBusy('');
            }
          }}
        />
      </label>
      {busy && (
        <p className="vedit-muted" role="status">
          {busy}
        </p>
      )}
      {error && (
        <p className="vedit-danger" role="alert">
          {error}
        </p>
      )}
      {st && (
        <div className="vedit-row" style={{ alignItems: 'center', gap: 8 }}>
          <span className="vedit-muted">
            {file ? `${file}에서 읽은 것` : '읽은 것'}: 평균 장면 {st.avgShot}초 · 컷 {st.cuts}번 ·
            대표 색
          </span>
          {st.palette.map(c => (
            <span
              key={c}
              title={c}
              style={{
                display: 'inline-block',
                width: 22,
                height: 22,
                borderRadius: 6,
                background: c,
                border: '1px solid hsl(var(--border-strong))',
              }}
            />
          ))}
          <button
            type="button"
            className="vedit-btn"
            disabled={disabled}
            onClick={() => {
              const n = { ...value };
              delete n.style;
              setFile('');
              onChange(n);
            }}
          >
            영상 값 빼기
          </button>
        </div>
      )}
    </details>
  );
}
