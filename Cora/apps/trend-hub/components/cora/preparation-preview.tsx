'use client';
import { useState } from 'react';
import type { Project } from '@/lib/cora/model';
import { artwork } from '@/lib/cora/artwork';

/** Preview uses the saved generation snapshot, not the latest mutable source. 카드는 저장한 서식 그대로 그린다. */
export function PreparationPreview({ project }: { project: Project }) {
  const [index, setIndex] = useState(0),
    slide = project.slides[Math.min(index, project.slides.length - 1)];
  let link = '';
  try {
    const u = new URL(project.brief.sourceUrl);
    if (u.protocol === 'https:') link = u.href;
  } catch {}
  return (
    <div role="group" aria-label={'콘텐츠 미리보기 ' + project.idea}>
      {/* 실제 카드 디자인(저장한 서식·사진)으로 보여 준다. 글자는 alt 로도 읽힌다. */}
      <figure className="preview-card">
        <img
          src={artwork(slide, project, Math.min(index, project.slides.length - 1)).url}
          alt={`${index + 1}/${project.slides.length}장 · ${slide?.headline ?? ''} — ${slide?.body ?? ''}`}
          className="block h-auto w-full rounded-lg"
        />
      </figure>
      <div className="my-3 flex items-center justify-between gap-2" aria-label="카드 넘기기">
        <button
          type="button"
          aria-label="이전 카드"
          disabled={index === 0}
          onClick={() => setIndex(i => i - 1)}
        >
          ← 이전
        </button>
        <span className="text-xs text-slate-600" aria-live="polite">
          카드 {index + 1} / {project.slides.length}
        </span>
        <button
          type="button"
          aria-label="다음 카드"
          disabled={index >= project.slides.length - 1}
          onClick={() => setIndex(i => i + 1)}
        >
          다음 →
        </button>
      </div>
      <details className="my-3 text-sm">
        <summary className="cursor-pointer font-medium">게시 캡션 보기</summary>
        <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3">
          {project.caption}
        </p>
      </details>
      <details className="my-3 text-sm">
        <summary className="cursor-pointer font-medium">제작 당시 자료·목표 보기</summary>
        <dl className="mt-3 grid gap-2 text-slate-700">
          <div>
            <dt className="font-medium">독자</dt>
            <dd>{project.brief.audience || '미입력'}</dd>
          </div>
          <div>
            <dt className="font-medium">목표</dt>
            <dd>{project.brief.goal || '미입력'}</dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-slate-600">
          AI에 제공한 자료의 저장 당시 사본입니다. 문장별 사실 검증이나 외부 원문의 최신성 확인을
          뜻하지 않습니다.
        </p>
        <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 font-sans">
          {project.brief.material}
        </pre>
        {link && (
          <a className="mt-2 inline-block" href={link} target="_blank" rel="noopener noreferrer">
            제작 당시 출처 링크 열기 ↗
          </a>
        )}
      </details>
    </div>
  );
}
