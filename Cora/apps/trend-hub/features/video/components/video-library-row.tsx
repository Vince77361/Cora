'use client';
// 결과 한 목록의 영상 칸: 열면 영상 편집기, 완성 MP4가 있으면 바로 받기.
import React from 'react';
import { videoStatus, type VideoSummary } from '@/features/card-editor';

export function VideoLibraryRow({
  v,
  clientName,
  onDelete,
  disabled,
}: {
  v: VideoSummary;
  clientName: string;
  onDelete?: () => void;
  disabled?: boolean;
}) {
  const href =
    '/video?' +
    new URLSearchParams({ id: v.id, ...(v.clientId ? { clientId: v.clientId } : {}) }).toString();
  return (
    <article className="rt">
      <a className="rt-open" href={href} aria-label={`${v.title} 영상 열기`}>
        <span className="rt-cover" data-kind="video">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/cora/video-editor?id=${encodeURIComponent(v.id)}&thumb=1&v=${v.version}${v.final && !v.final.stale ? '&r=' + v.final.id : ''}`}
            alt=""
            loading="lazy"
            onError={e => {
              e.currentTarget.style.display = 'none';
            }}
          />
          <span className="rt-kind">
            영상 · 약 {v.seconds}초 · 장면 {v.scenes}
          </span>
          <i className="rt-play" aria-hidden="true">
            ▶
          </i>
        </span>
        <span className="rt-title">{v.title}</span>
        <span className="rt-meta">
          <span className="rt-status" data-status="video">
            {videoStatus(v)}
          </span>
          {clientName} · {new Date(v.updatedAt).toLocaleString('ko-KR')}
        </span>
      </a>
      <div className="rt-foot">
        <span className="rt-version">저장본 v{v.version}</span>
        {v.final && !v.final.stale && (
          <a
            className="rt-link"
            href={`/api/cora/video-editor?id=${encodeURIComponent(v.id)}&render=${encodeURIComponent(v.final.id)}&file=mp4`}
            download
          >
            MP4 받기
          </a>
        )}
        {onDelete && (
          <button
            type="button"
            className="rt-link rt-delete"
            aria-label={`${v.title} 삭제`}
            disabled={disabled}
            onClick={onDelete}
          >
            삭제
          </button>
        )}
      </div>
    </article>
  );
}
