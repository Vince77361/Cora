'use client';
// 내 목소리로 낭독(회의 10/20: TTS는 목소리 고르기 + 본인 녹음 둘 다). 브라우저에서 녹음 → WAV로 바꿔 올림 → 이 장면 낭독으로.
// 녹음 파일(mp3·m4a·wav)을 올릴 수도 있다. AI 음성 대신 이 소리로 렌더한다.
import React, { useEffect, useRef, useState } from 'react';
import s from './nle.module.css';
import { VOICE_TAKE_LICENSE, SCENE_MAX_SECONDS, type VoiceTake } from '../../utils/scene-doc';
import { toErrorMessage } from '@/lib/http/errors';

/** 녹음(webm 등)을 모노 24kHz 16비트 WAV로 바꾼다. 서버는 mp3·m4a·wav만 받는다. */
async function toWav(blob: Blob): Promise<{ wav: Blob; seconds: number }> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer()),
      rate = 24000,
      len = Math.round(buf.duration * rate);
    const off = new OfflineAudioContext(1, len, rate),
      src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const out = (await off.startRendering()).getChannelData(0),
      view = new DataView(new ArrayBuffer(44 + len * 2));
    const w = (o: number, t: string) =>
      [...t].forEach((c, i) => view.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF');
    view.setUint32(4, 36 + len * 2, true);
    w(8, 'WAVE');
    w(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    w(36, 'data');
    view.setUint32(40, len * 2, true);
    for (let i = 0; i < len; i++)
      view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, out[i])) * 0x7fff, true);
    return {
      wav: new Blob([view], { type: 'audio/wav' }),
      seconds: Math.round(buf.duration * 100) / 100,
    };
  } finally {
    void ctx.close();
  }
}
const b64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

export function VoiceRecorder({
  scene,
  take,
  disabled,
  onTake,
  onError,
}: {
  scene: number;
  take?: VoiceTake;
  disabled?: boolean;
  onTake: (t: VoiceTake | undefined) => void;
  onError: (m: string) => void;
}) {
  const [rec, setRec] = useState<MediaRecorder | null>(null),
    [since, setSince] = useState(0),
    [now, setNow] = useState(0),
    [draft, setDraft] = useState<{ wav: Blob; seconds: number; url: string } | null>(null),
    [busy, setBusy] = useState('');
  const chunks = useRef<Blob[]>([]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() - since > SCENE_MAX_SECONDS * 1000) rec.stop();
    }, 250);
    return () => clearInterval(t);
  }, [rec, since]);
  useEffect(
    () => () => {
      if (draft) URL.revokeObjectURL(draft.url);
    },
    [draft]
  );
  async function start() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = e => {
        if (e.data.size) chunks.current.push(e.data);
      };
      r.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        setRec(null);
        try {
          const w = await toWav(new Blob(chunks.current, { type: r.mimeType }));
          setDraft({ ...w, url: URL.createObjectURL(w.wav) });
        } catch {
          onError('녹음을 읽지 못했어요. 다시 녹음해 주세요.');
        }
      };
      r.start();
      setRec(r);
      setSince(Date.now());
      setNow(Date.now());
    } catch {
      onError('마이크를 쓸 수 없어요. 브라우저 주소창의 마이크 권한을 허용해 주세요.');
    }
  }
  async function upload(file: Blob, seconds: number | null, name: string) {
    setBusy('올리는 중…');
    try {
      const r = await fetch('/api/cora/video-audio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, license: VOICE_TAKE_LICENSE, data: await b64(file) }),
        }),
        v = await r.json();
      if (!r.ok) throw new Error(toErrorMessage(v, '녹음을 올리지 못했어요.'));
      const secs = Math.min(SCENE_MAX_SECONDS, seconds ?? v.audio.duration);
      onTake({ file: `${v.audio.id}.${v.audio.ext}`, seconds: secs });
      setDraft(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className={s.note} role="group" aria-label="내 목소리로 낭독">
      <b>내 목소리로 낭독</b>
      {take && (
        <p>
          이 장면은 내 녹음({take.seconds}초)으로 낭독해요. AI 음성은 쓰지 않아요.{' '}
          <button
            type="button"
            className={s.btn}
            disabled={disabled}
            onClick={() => onTake(undefined)}
          >
            녹음 빼고 AI 음성 쓰기
          </button>
        </p>
      )}
      {!rec && !draft && (
        <div className={s.row}>
          <button
            type="button"
            className={s.btn}
            disabled={disabled || !!busy}
            onClick={() => void start()}
          >
            ● 녹음 시작
          </button>
          <label className={s.btn}>
            녹음 파일 올리기
            <input
              type="file"
              hidden
              accept="audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/wave"
              disabled={disabled || !!busy}
              onChange={e => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void upload(f, null, `내 목소리 · ${scene + 1}번 장면`);
              }}
            />
          </label>
        </div>
      )}
      {rec && (
        <div className={s.row}>
          <span role="status">
            녹음 중 · {Math.floor((now - since) / 1000)}초 (최대 {SCENE_MAX_SECONDS}초)
          </span>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => rec.stop()}>
            ■ 멈추기
          </button>
        </div>
      )}
      {draft && (
        <div className={s.row}>
          <audio controls src={draft.url} />
          <span>{draft.seconds}초</span>
          <button
            type="button"
            className={`${s.btn} ${s.primary}`}
            disabled={!!busy}
            onClick={() => void upload(draft.wav, draft.seconds, `내 목소리 · ${scene + 1}번 장면`)}
          >
            {busy || '이 녹음 쓰기'}
          </button>
          <button type="button" className={s.btn} disabled={!!busy} onClick={() => setDraft(null)}>
            다시 녹음
          </button>
        </div>
      )}
    </div>
  );
}
