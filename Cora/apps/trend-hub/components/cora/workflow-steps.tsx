'use client';

/** Orientation only. Saving, generation, review and publication keep their own gates. */
export function WorkflowSteps({ current = 0 }: { current?: number }) {
  // 화면들은 예전 5단계 번호(0 브랜드 이해 · 1 기획 · 2 초안 · 3 검토 · 4 결과)를 넘긴다. 사람에게는 3단계로 보인다.
  const steps = ['브랜드', '기획·만들기', '결과'],
    at = current <= 0 ? 0 : current >= 4 ? 2 : 1;
  return (
    <nav
      aria-label="콘텐츠 작업 순서"
      className="mb-6 rounded-xl border border-emerald-100 bg-emerald-50 p-4"
    >
      <ol className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {steps.map((label, i) => (
          <li
            key={label}
            aria-current={i === at ? 'step' : undefined}
            className={i === at ? 'font-bold text-emerald-900' : 'text-slate-600'}
          >
            <span aria-hidden="true">{i + 1}. </span>
            {label}
          </li>
        ))}
      </ol>
    </nav>
  );
}
