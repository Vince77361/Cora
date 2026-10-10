import type {StrategyBrief} from './strategy-model';

/** Editorial instructions are never treated as factual source material. */
export interface ContentPlan {
  title: string;
  readerQuestion: string;
  angle: string;
  outline: string;
  captionNotes: string;
  sourceIds: string[];
  format: 'carousel' | 'short_video';
  count: number;
  slideCount: number;
}
export type PlanStage = 'candidate' | 'selected' | 'held' | 'excluded';
export interface CampaignEntry {
  id: string;
  version: number;
  briefId: string;
  brandVersion: number;
  plan: ContentPlan;
  stage: PlanStage;
  decision: string;
  createdAt: string;
  updatedAt: string;
}
export function planSeed(brief: StrategyBrief, index?: number): ContentPlan {
  const series = index === undefined ? undefined : brief.proposal?.series[index];
  return {
    title: series?.title ?? '', readerQuestion: series?.title ?? '',
    angle: series?.reason ?? '', outline: '', captionNotes: series?.observe ? '확인할 반응: '+series.observe : '',
    sourceIds: series?.sourceIds ?? brief.knowledge.map(k=>k.id),
    format: /video|reel|short|영상|릴스|쇼츠/i.test(series?.format ?? '') ? 'short_video' : 'carousel',
    count: 1, slideCount: 4,
  };
}
export function validateContentPlan(value: unknown, brief: StrategyBrief): ContentPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('콘텐츠 기획을 확인해 주세요.');
  const v = value as Record<string, unknown>;
  const text = (key: string, max: number, required = false) => {
    const s = v[key];
    if (typeof s !== 'string' || s.length > max || (required && !s.trim())) throw new Error(`${key} 입력을 확인해 주세요.`);
    return s.trim();
  };
  if (!Array.isArray(v.sourceIds) || !v.sourceIds.length || v.sourceIds.length > 5 || new Set(v.sourceIds).size !== v.sourceIds.length || v.sourceIds.some(id=>typeof id!=='string'||!brief.knowledge.some(k=>k.id===id))) throw new Error('확정 브리프의 사실 자료를 선택해 주세요.');
  if (!['carousel','short_video'].includes(String(v.format))) throw new Error('콘텐츠 형식을 확인해 주세요.');
  if (!Number.isSafeInteger(v.count) || Number(v.count)<1 || Number(v.count)>3 || !Number.isSafeInteger(v.slideCount) || Number(v.slideCount)<2 || Number(v.slideCount)>8) throw new Error('제작 수량은 1–3개, 카드 장수는 2–8장입니다.');
  return {title:text('title',80,true),readerQuestion:text('readerQuestion',500),angle:text('angle',1000),outline:text('outline',3000),captionNotes:text('captionNotes',1000),sourceIds:v.sourceIds as string[],format:v.format as ContentPlan['format'],count:Number(v.count),slideCount:Number(v.slideCount)};
}
/** AI proposals describe one card/scene per step; manual and historical text remains editable. */
export function validateProposedContentPlan(value: unknown, brief: StrategyBrief): ContentPlan {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI_OUTPUT_FORMAT');
  const v = value as Record<string, unknown>;
  // Keep source, format and quantity checks identical to the human-edited plan contract.
  const plan = validateContentPlan({...v, outline: ''}, brief);
  if (!Array.isArray(v.outlineSteps) || v.outlineSteps.length !== plan.slideCount) throw new Error('AI_OUTPUT_FORMAT');
  const steps: string[] = [];
  for (const step of v.outlineSteps) {
    if (typeof step !== 'string' || !step.trim() || step.length > 600 || /[\r\n]/.test(step)) throw new Error('AI_OUTPUT_FORMAT');
    steps.push(step.trim());
  }
  if (new Set(steps.map(step=>step.normalize('NFC').replace(/\s+/g,'').toLowerCase())).size !== steps.length) throw new Error('AI_OUTPUT_FORMAT');
  const outline = steps.map((step,index)=>`${plan.format === 'carousel' ? `${index+1}장` : `장면 ${index+1}`}: ${step}`).join('\n');
  if (outline.length > 3000) throw new Error('AI_OUTPUT_FORMAT');
  return {...plan, outline};
}
export function validateStage(value: unknown): PlanStage {
  if (!['candidate','selected','held','excluded'].includes(String(value))) throw new Error('콘텐츠 판단을 확인해 주세요.');
  return value as PlanStage;
}
