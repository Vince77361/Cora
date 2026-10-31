import { validatePlanSourceQuotes, type ContentPlan } from './campaign-model';
/** Private unsaved input, never an approved plan or factual source. */
export interface CampaignDraft {
  id: string;
  version: number;
  briefId: string;
  plan: ContentPlan;
  decision: string;
}
export interface CampaignCheckpoint {
  version: number;
  payload: CampaignDraft | null;
  updatedAt: string | null;
}
export function validateCampaignDraft(input: unknown): CampaignDraft {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new Error('기획 복구 입력을 확인해 주세요.');
  const v = input as Record<string, unknown>;
  const text = (r: Record<string, unknown>, key: string, max: number) => {
    const s = r[key];
    if (typeof s !== 'string' || s.length > max)
      throw new Error('기획 복구 입력 길이·형식을 확인해 주세요.');
    return s;
  };
  const id = text(v, 'id', 80),
    briefId = text(v, 'briefId', 80);
  if (
    !briefId ||
    !Number.isSafeInteger(v.version) ||
    Number(v.version) < 0 ||
    (id ? Number(v.version) < 1 : v.version !== 0)
  )
    throw new Error('기획 복구 버전을 확인해 주세요.');
  if (!v.plan || typeof v.plan !== 'object' || Array.isArray(v.plan))
    throw new Error('기획 복구 내용을 확인해 주세요.');
  const r = v.plan as Record<string, unknown>;
  if (!['carousel', 'short_video'].includes(String(r.format)))
    throw new Error('기획 복구 형식을 확인해 주세요.');
  // Incomplete values are preserved; candidate save still runs production validation.
  if (
    !Number.isFinite(r.count) ||
    Math.abs(Number(r.count)) > 100 ||
    !Number.isFinite(r.slideCount) ||
    Math.abs(Number(r.slideCount)) > 100
  )
    throw new Error('기획 복구 수량을 확인해 주세요.');
  if (
    !Array.isArray(r.sourceIds) ||
    r.sourceIds.length > 50 ||
    new Set(r.sourceIds).size !== r.sourceIds.length ||
    r.sourceIds.some(id => typeof id !== 'string' || !id || id.length > 80)
  )
    throw new Error('기획 복구 출처를 확인해 주세요.');
  const sourceQuotes = validatePlanSourceQuotes(r.sourceQuotes);
  if (sourceQuotes.some(q => !(r.sourceIds as string[]).includes(q.sourceId)))
    throw new Error('기획 복구 인용의 출처 선택을 확인해 주세요.');
  return {
    id,
    version: Number(v.version),
    briefId,
    decision: text(v, 'decision', 1000),
    plan: {
      ...(sourceQuotes.length ? { sourceQuotes } : {}),
      title: text(r, 'title', 80),
      readerQuestion: text(r, 'readerQuestion', 500),
      angle: text(r, 'angle', 1000),
      outline: text(r, 'outline', 3000),
      captionNotes: text(r, 'captionNotes', 1000),
      format: r.format as ContentPlan['format'],
      sourceIds: r.sourceIds as string[],
      count: Number(r.count),
      slideCount: Number(r.slideCount),
    },
  };
}
