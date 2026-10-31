import { validateDraft, type Brief, type Draft } from './model';
import type { ClientInput } from '@/features/brands/server';
import {
  validateProduction,
  type ProductionSettings,
  type EditTarget,
  type MemoryScope,
} from '@/features/planning';

export type PreparationRecovery = {
  kind: 'preparation';
  clientId?: string;
  brand: ClientInput;
  brandVersion: number;
  profileVersion: number;
  settings: ProductionSettings;
  source: { title: string; text: string; url: string };
  edit: { itemId: string; projectId: string; version: number; draft: Draft } | null;
  note: string;
  target: EditTarget;
  scope: MemoryScope;
};

export type ClassificationRecovery = {
  kind: 'classification';
  clientId: string;
  itemId: string;
  version: number;
  title: string;
  brand: string;
  folder: string;
  tagsText: string;
};
export type RecoveryPayload =
  | { kind: 'cards'; draft: Draft; source: { projectId: string; version: number } | null }
  | { kind: 'brief'; brief: Brief; clientId?: string }
  | PreparationRecovery
  | ClassificationRecovery;
export type RecoverySummary = {
  id: string;
  version: number;
  kind: RecoveryPayload['kind'];
  title: string;
  brand: string;
  updatedAt: string;
  clientId?: string;
};
export const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(v);
/** Partial briefs may be recovered before they are valid generation inputs. */
export function validateRecovery(value: unknown): RecoveryPayload {
  const p = value as RecoveryPayload;
  if (p?.kind === 'classification') {
    if (!uuid(p.clientId) || !uuid(p.itemId) || !Number.isSafeInteger(p.version) || p.version < 1)
      throw new Error('분류 초안의 고객사·후보·버전을 확인해 주세요.');
    const text = (v: unknown, max: number) => {
      if (typeof v !== 'string' || v.length > max)
        throw new Error('분류 초안의 길이와 형식을 확인해 주세요.');
      return v;
    };
    // Preserve unfinished input. Classification save validates tags separately.
    return {
      kind: 'classification',
      clientId: p.clientId,
      itemId: p.itemId,
      version: p.version,
      title: text(p.title, 200),
      brand: text(p.brand, 80),
      folder: text(p.folder, 80),
      tagsText: text(p.tagsText, 2000),
    };
  }
  if (p?.kind === 'preparation') return validatePreparationRecovery(p);
  if (p?.kind === 'cards') {
    const draft = validateDraft(p.draft),
      s = p.source;
    if (
      s !== null &&
      (!s || !uuid(s.projectId) || !Number.isSafeInteger(s.version) || s.version < 1)
    )
      throw new Error('초안의 저장본 ID와 버전을 확인해 주세요.');
    return {
      kind: 'cards',
      draft,
      source: s ? { projectId: s.projectId, version: s.version } : null,
    };
  }
  if (p?.kind !== 'brief' || !p.brief) throw new Error('복구 초안 형식을 확인해 주세요.');
  const limits = {
    brand: 100,
    audience: 500,
    goal: 500,
    material: 50000,
    sourceUrl: 1500,
    accent: 7,
  };
  const brief = {} as Brief;
  for (const [key, max] of Object.entries(limits)) {
    const v = p.brief[key as keyof Brief];
    if (typeof v !== 'string' || v.length > max)
      throw new Error('제작 자료의 길이와 형식을 확인해 주세요.');
    brief[key as keyof Brief] = v;
  }
  if (!/^#[\da-f]{6}$/i.test(brief.accent)) throw new Error('색상 형식을 확인해 주세요.');
  if (brief.sourceUrl) {
    let u: URL;
    try {
      u = new URL(brief.sourceUrl);
    } catch {
      throw new Error('자료 주소 형식을 확인해 주세요.');
    }
    if (!['http:', 'https:'].includes(u.protocol))
      throw new Error('자료 주소 형식을 확인해 주세요.');
  }
  if (p.clientId !== undefined && !uuid(p.clientId)) throw new Error('고객사 ID를 확인해 주세요.');
  return { kind: 'brief', brief, ...(p.clientId ? { clientId: p.clientId } : {}) };
}

/** A checkpoint is not a production setting save or permission to spend/publish. */
function validatePreparationRecovery(p: PreparationRecovery): PreparationRecovery {
  if (p.clientId !== undefined && !uuid(p.clientId)) throw new Error('고객사 ID를 확인해 주세요.');
  const text = (v: unknown, max: number) => {
    if (typeof v !== 'string' || v.length > max)
      throw new Error('복구 입력의 길이와 형식을 확인해 주세요.');
    return v;
  };
  const version = (v: unknown) => {
    if (!Number.isSafeInteger(v) || Number(v) < 0)
      throw new Error('복구 저장본 버전을 확인해 주세요.');
    return Number(v);
  };
  const limits = {
    name: 80,
    audience: 160,
    goal: 200,
    voice: 2000,
    visualRules: 2000,
    pillars: 2000,
    avoid: 2000,
    accent: 7,
  };
  const brand = {} as ClientInput;
  for (const [key, max] of Object.entries(limits))
    brand[key as keyof typeof limits] = text(p.brand?.[key as keyof typeof limits], max);
  brand.ruleEvidence = text(p.brand?.ruleEvidence ?? '', 1000);
  brand.changeNote = text(p.brand?.changeNote ?? '', 500);
  if (!/^#[\da-f]{6}$/i.test(brand.accent)) throw new Error('색상 형식을 확인해 주세요.');
  // Allow an emptied number input in recovery; saving production still validates its minimum.
  const raw = p.settings;
  if (!raw) throw new Error('제작 설정을 확인해 주세요.');
  const settings = validateProduction({
    ...raw,
    count: raw.count === 0 ? 1 : raw.count,
    slideCount: raw.slideCount === 0 ? 2 : raw.slideCount,
    dailyCallLimit: raw.dailyCallLimit === 0 ? 1 : raw.dailyCallLimit,
    maxBacklog: raw.maxBacklog === 0 ? 1 : raw.maxBacklog,
  });
  for (const key of ['count', 'slideCount', 'dailyCallLimit', 'maxBacklog'] as const)
    if (raw[key] === 0) settings[key] = 0;
  settings.material = text(raw.material, 12000);
  const source = {
    title: text(p.source?.title, 200),
    text: text(p.source?.text, 20000),
    url: text(p.source?.url, 1500),
  };
  if (
    !['headline', 'first', 'body', 'caption'].includes(p.target) ||
    !['content', 'brand'].includes(p.scope)
  )
    throw new Error('피드백 범위를 확인해 주세요.');
  let edit: PreparationRecovery['edit'] = null;
  if (p.edit) {
    if (
      !p.clientId ||
      !uuid(p.edit.itemId) ||
      !uuid(p.edit.projectId) ||
      version(p.edit.version) < 1
    )
      throw new Error('편집 콘텐츠를 확인해 주세요.');
    const draft = validateDraft(p.edit.draft);
    if (draft.clientId !== p.clientId) throw new Error('편집 고객사가 다릅니다.');
    edit = { itemId: p.edit.itemId, projectId: p.edit.projectId, version: p.edit.version, draft };
  }
  return {
    kind: 'preparation',
    ...(p.clientId ? { clientId: p.clientId } : {}),
    brand,
    brandVersion: version(p.brandVersion),
    profileVersion: version(p.profileVersion),
    settings,
    source,
    edit,
    note: text(p.note, 2000),
    target: p.target,
    scope: p.scope,
  };
}
