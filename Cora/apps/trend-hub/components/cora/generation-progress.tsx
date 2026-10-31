'use client';
// D40·D41 생성 진행 패널: 적용 중인 브랜드 규칙·브리프·자료 제목·점검 기준을 체크 목록으로 보이고, 단계 수를 모르는 작업은 경과 시간을 적는다.
import React, { useEffect, useState } from 'react';

export interface GenerationPreview {
  brandName: string;
  brandVersion: number;
  briefVersion: number | null;
  planVersion: number | null;
  count: number;
  slideCount: number;
  sources: { id: string; title: string }[];
  problem: string | null;
  checks: string[];
}
/** 진행 패널 문장(시험에서 자료 제목이 실행 기록과 같은지 본다). */
export function previewLines(p: GenerationPreview) {
  return [
    `브랜드 규칙 v${p.brandVersion}${p.brandName ? ` (${p.brandName})` : ''}`,
    ...(p.briefVersion !== null ? [`전략 브리프 v${p.briefVersion}`] : []),
    ...(p.planVersion !== null ? [`선택한 기획 v${p.planVersion}`] : []),
    `자료 ${p.sources.length}건${p.sources.length ? `: ${p.sources.map(s => s.title).join(', ')}` : ''}`,
    `점검: ${p.checks.join(' · ')}`,
  ];
}
export function GenerationProgress({
  preview,
  since,
  label = '카드·캡션 만드는 중',
  step,
}: {
  preview: GenerationPreview | null | undefined;
  since: number;
  label?: string;
  step?: { done: number; total: number };
}) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div className="generation-progress" role="status" aria-live="polite">
      <b>
        {label} · {step ? `${step.done}/${step.total}` : `경과 ${sec}초`}
      </b>
      {preview ? (
        <ul>
          {previewLines(preview).map(l => (
            <li key={l}>✓ {l}</li>
          ))}
        </ul>
      ) : preview === null ? (
        <p className="muted">적용 중인 규칙을 불러오는 중…</p>
      ) : null}
      {sec >= 30 && !step && (
        <p className="muted">30초가 넘었어요. 창을 닫아도 실행 기록에서 결과를 볼 수 있어요.</p>
      )}
    </div>
  );
}
