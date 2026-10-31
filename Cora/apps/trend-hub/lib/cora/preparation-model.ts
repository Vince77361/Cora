/** Browser-safe production settings. Calls are a budget proxy; provider cost remains unknown. */
export interface ProductionSettings {
  material: string;
  sourceIds: string[];
  count: number;
  slideCount: number;
  cadence: 'daily' | 'weekly';
  dailyCallLimit: number;
  maxBacklog: number;
  enabled: boolean;
}
export const defaults: ProductionSettings = {
  material: '',
  sourceIds: [],
  count: 2,
  slideCount: 4,
  cadence: 'weekly',
  dailyCallLimit: 3,
  maxBacklog: 12,
  enabled: false,
};
export function validateProduction(value: unknown): ProductionSettings {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new Error('제작 설정을 확인해 주세요.');
  const int = (key: string, min: number, max: number) => {
    const n = v[key];
    if (!Number.isInteger(n) || Number(n) < min || Number(n) > max)
      throw new Error(`${key} 한도를 확인해 주세요.`);
    return Number(n);
  };
  if (typeof v.material !== 'string' || v.material.trim().length > 12000)
    throw new Error('사실 자료는 12000자 이내입니다.');
  if (
    !Array.isArray(v.sourceIds) ||
    v.sourceIds.length > 5 ||
    v.sourceIds.some(x => typeof x !== 'string' || !x || x.length > 80) ||
    new Set(v.sourceIds).size !== v.sourceIds.length
  )
    throw new Error('자료 선택을 확인해 주세요.');
  if (!['daily', 'weekly'].includes(String(v.cadence)) || typeof v.enabled !== 'boolean')
    throw new Error('제작 주기와 중지 설정을 확인해 주세요.');
  return {
    material: v.material.trim(),
    sourceIds: v.sourceIds as string[],
    count: int('count', 1, 3),
    slideCount: int('slideCount', 2, 8),
    cadence: v.cadence as 'daily' | 'weekly',
    dailyCallLimit: int('dailyCallLimit', 1, 10),
    maxBacklog: int('maxBacklog', 1, 100),
    enabled: v.enabled,
  };
}
export type CandidateStatus = 'pending' | 'selected' | 'held' | 'excluded' | 'archived';
export type EditTarget = 'headline' | 'first' | 'body' | 'caption';
export type MemoryScope = 'content' | 'brand';
