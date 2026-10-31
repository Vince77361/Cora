'use client';
// 결과 한 목록의 영상 줄: 열면 영상 편집기, 완성 MP4가 있으면 바로 받기.
import React from 'react';
import { videoStatus, type VideoSummary } from '@/lib/cora/library-items';

export function VideoLibraryRow({
  v,
  clientName,
  classes,
}: {
  v: VideoSummary;
  clientName: string;
  classes: { row: string; icon: string; badge: string; text: string };
}) {
  const href =
    '/video?' +
    new URLSearchParams({ id: v.id, ...(v.clientId ? { clientId: v.clientId } : {}) }).toString();
  return (
    <div className="library-row">
      <a className={classes.row} href={href} aria-label={`${v.title} 영상 열기`}>
        <span className={[classes.icon, 'library-thumb', 'video'].join(' ')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/cora/video-editor?id=${encodeURIComponent(v.id)}&thumb=1&v=${v.version}${v.final && !v.final.stale ? '&r=' + v.final.id : ''}`}
            alt=""
            loading="lazy"
            onError={e => {
              e.currentTarget.style.display = 'none';
            }}
          />
          <i aria-hidden="true">▶</i>
        </span>
        <span>
          <b>{v.title}</b>
          <small>
            <span className="kind-tag video">영상</span> {clientName} · 장면 {v.scenes} · 약{' '}
            {v.seconds}초 · {videoStatus(v)} · {new Date(v.updatedAt).toLocaleString('ko-KR')}
          </small>
        </span>
        <span className={classes.badge}>저장본 v{v.version}</span>
      </a>
      {v.final && !v.final.stale && (
        <a
          className={classes.text}
          href={`/api/cora/video-editor?id=${encodeURIComponent(v.id)}&render=${encodeURIComponent(v.final.id)}&file=mp4`}
          download
        >
          MP4 받기
        </a>
      )}
    </div>
  );
}
