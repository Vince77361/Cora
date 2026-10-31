'use client';
// D24 게시물 모형: 정사각 썸네일과 캡션을 Instagram처럼 125자에서 '더 보기'로 접어 보여 준다(D64 첫 줄 접힘선).
import React, { useState } from 'react';
export const CAPTION_FOLD = 125,
  CAPTION_MAX = 2200;
/** 접힌 캡션: 125자(코드 포인트)까지와 남은 글이 있는지. */
export function foldCaption(caption: string) {
  const chars = Array.from(caption);
  return { head: chars.slice(0, CAPTION_FOLD).join(''), more: chars.length > CAPTION_FOLD };
}
export function captionCount(caption: string) {
  const n = Array.from(caption).length;
  return {
    n,
    over: n > CAPTION_MAX,
    text: `${n.toLocaleString('ko-KR')} / ${CAPTION_MAX.toLocaleString('ko-KR')}자`,
  };
}
export function PostMockup({
  image,
  caption,
  handle,
}: {
  image?: string;
  caption: string;
  handle: string;
}) {
  const [open, setOpen] = useState(false),
    f = foldCaption(caption);
  return (
    <div className="post-mockup" aria-label="Instagram 게시물 모형">
      <div className="post-mockup-head">
        <i />
        <b>{handle || 'brand'}</b>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <div className="post-mockup-media">
        {image ? <img src={image} alt="첫 카드" /> : <span>첫 카드</span>}
      </div>
      <p className="post-mockup-caption">
        <b>{handle || 'brand'}</b>{' '}
        {open || !f.more ? (
          caption
        ) : (
          <>
            {f.head}…{' '}
            <button type="button" onClick={() => setOpen(true)}>
              더 보기
            </button>
          </>
        )}
      </p>
    </div>
  );
}
