'use client';
// D41 렌더 진행 표시: 렌더 요청이 도는 동안 서버의 '장면 n/전체' 단계를 읽어 막대와 경과 시간으로 보인다.
import React, { useEffect, useState } from 'react';
import type { RenderProgress } from '../../render/scene-video';
import { progressText } from '../../utils/render-progress-text';
import { apiFetch } from '@/lib/api/client';

export function RenderProgressBar({
  docId,
  active,
  label,
}: {
  docId: string;
  active: boolean;
  label: string;
}) {
  const [p, setP] = useState<(RenderProgress & { since: number }) | null>(null),
    [start, setStart] = useState(0),
    [now, setNow] = useState(0);
  useEffect(() => {
    if (!active) {
      setP(null);
      return;
    }
    let live = true;
    const t0 = Date.now();
    setStart(t0);
    setNow(t0);
    const tick = async () => {
      setNow(Date.now());
      try {
        const v = await apiFetch<{ progress: Parameters<typeof setP>[0] }>(
          `/api/cora/video-editor?id=${encodeURIComponent(docId)}&progress=1`
        );
        if (live) setP(v.progress);
      } catch {
        /* 다음 번에 다시 */
      }
    };
    void tick();
    const h = setInterval(() => void tick(), 700);
    return () => {
      live = false;
      clearInterval(h);
    };
  }, [active, docId]);
  if (!active) return null;
  const t = progressText(p, Math.floor((now - start) / 1000));
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: 'grid',
        gap: 6,
        padding: '10px 14px',
        borderRadius: 12,
        background: 'hsl(var(--accent))',
        border: '1px solid hsl(var(--primary-line))',
        margin: '8px 0',
      }}
    >
      <b style={{ fontSize: 14 }}>
        {label} · {t.text}
      </b>
      <div
        aria-hidden="true"
        style={{
          height: 6,
          borderRadius: 3,
          background: 'hsl(var(--accent-strong))',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            width: `${t.percent}%`,
            height: '100%',
            background: 'hsl(var(--primary))',
            transition: 'width .4s',
          }}
        />
      </div>
    </div>
  );
}
