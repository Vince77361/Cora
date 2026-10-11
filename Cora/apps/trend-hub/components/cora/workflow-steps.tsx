'use client';

/** Orientation only. Saving, generation, review and publication keep their own gates. */
export function WorkflowSteps({current=0}:{current?:number}){
 const steps=['브랜드 이해','콘텐츠 기획','초안 준비','수정·검토','결과·피드백'];
 return <nav aria-label="콘텐츠 작업 순서" className="mb-6 rounded-xl border border-emerald-100 bg-emerald-50 p-4"><ol className="flex flex-wrap gap-x-5 gap-y-2 text-sm">{steps.map((label,i)=><li key={label} aria-current={i===current?'step':undefined} className={i===current?'font-bold text-emerald-900':'text-slate-600'}><span aria-hidden="true">{i+1}. </span>{label}</li>)}</ol></nav>;
}
