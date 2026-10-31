// D41 진행 문장: 단계 수를 아는 렌더는 '장면 3/6 렌더 중', 모르면 경과 시간만.
export function progressText(
  p: { done: number; total: number; stage: string } | null,
  elapsed: number
) {
  if (!p || !p.total) return { text: `준비 중 · 경과 ${elapsed}초`, percent: 0 };
  const percent = Math.min(100, Math.round((p.done / p.total) * 90) + (p.done >= p.total ? 10 : 0));
  return { text: `${p.stage} · 경과 ${elapsed}초`, percent };
}
