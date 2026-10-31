import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { validateDraft, type Draft } from '@/features/card-editor/server';
import type { ProductionPacket } from './production-request-model';
import { timeline } from '@/features/video/server';

/** Receipt of editable cards or timed scenes, never proof of rendered files, approval or publication. */
export type ProductionResultFormat = 'cora-editor-cards-v1' | 'cora-editor-scenes-v1';
export interface ProductionResult {
  id: string;
  requestId: string;
  requestVersion: number;
  leaseId: string;
  leaseVersion: number;
  actorId: string;
  createdAt: string;
  format: ProductionResultFormat;
  projects: { id: string; version: number }[];
}
type Row = {
  id: string;
  request_id: string;
  request_version: number;
  lease_id: string;
  lease_version: number;
  actor_id: string;
  created: string;
  projects: string;
  digest: string;
  format?: ProductionResultFormat;
};
const receipt = (r: Row): ProductionResult => {
  const format = r.format ?? 'cora-editor-cards-v1';
  if (!['cora-editor-cards-v1', 'cora-editor-scenes-v1'].includes(format))
    throw new Error('CONFLICT');
  return {
    id: r.id,
    requestId: r.request_id,
    requestVersion: r.request_version,
    leaseId: r.lease_id,
    leaseVersion: r.lease_version,
    actorId: r.actor_id,
    createdAt: r.created,
    format,
    projects: JSON.parse(r.projects),
  };
};
export class ProductionResults {
  constructor(private db: DatabaseSync) {}
  exists() {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_results'")
      .get();
  }
  ensure() {
    schemaStep(this.db, 'production-results-v1', () =>
      this.db.exec(`
  CREATE TABLE IF NOT EXISTS production_results(
   request_id TEXT PRIMARY KEY REFERENCES production_requests(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
   id TEXT NOT NULL UNIQUE,request_version INTEGER NOT NULL,lease_id TEXT NOT NULL,
   lease_version INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id),
   created TEXT NOT NULL,projects TEXT NOT NULL,digest TEXT NOT NULL);
 `)
    );
    schemaStep(this.db, 'production-results-format-v2', () => {
      if (!this.hasFormat())
        this.db.exec(
          "ALTER TABLE production_results ADD COLUMN format TEXT NOT NULL DEFAULT 'cora-editor-cards-v1' CHECK(format IN ('cora-editor-cards-v1','cora-editor-scenes-v1'))"
        );
    });
  }
  hasFormat() {
    return (
      this.exists() &&
      (this.db.prepare('PRAGMA table_info(production_results)').all() as { name: string }[]).some(
        c => c.name === 'format'
      )
    );
  }
  row(owner: string, client: string, requestId: string) {
    return this.exists()
      ? (this.db
          .prepare(
            'SELECT * FROM production_results WHERE user_id=? AND client_id=? AND request_id=?'
          )
          .get(owner, client, requestId) as Row | undefined)
      : undefined;
  }
  get(owner: string, client: string, requestId: string) {
    const r = this.row(owner, client, requestId);
    return r ? receipt(r) : null;
  }
  save(owner: string, client: string, r: ProductionResult, digest: string) {
    this.db
      .prepare(
        'INSERT INTO production_results(request_id,user_id,client_id,id,request_version,lease_id,lease_version,actor_id,created,projects,digest,format) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
      )
      .run(
        r.requestId,
        owner,
        client,
        r.id,
        r.requestVersion,
        r.leaseId,
        r.leaseVersion,
        r.actorId,
        r.createdAt,
        JSON.stringify(r.projects),
        digest,
        r.format
      );
    return this.get(owner, client, r.requestId)!;
  }
}

/** Timed editorial scenes for the existing editor/video adapter. No PNG/MP4 or hosted asset is accepted. */
export function productionSceneDrafts(packet: ProductionPacket, value: unknown): Draft[] {
  if (packet.campaign.plan.format !== 'short_video')
    throw new Error('영상 장면 결과는 선택한 짧은 영상 기획에만 저장할 수 있습니다.');
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('영상 장면 결과 계약을 확인해 주세요.');
  const v = value as Record<string, unknown>;
  if (
    v.format !== 'cora-editor-scenes-v1' ||
    !Array.isArray(v.videos) ||
    v.videos.length !== packet.campaign.plan.count ||
    Object.keys(v).some(k => !['format', 'videos'].includes(k))
  )
    throw new Error('선택 기획과 영상 장면 결과 형식·수량이 다릅니다.');
  return v.videos.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('영상 장면 묶음을 확인해 주세요.');
    const c = raw as Record<string, unknown>;
    if (
      Object.keys(c).some(k => !['scenes', 'caption', 'design'].includes(k)) ||
      !Array.isArray(c.scenes) ||
      c.scenes.length !== packet.campaign.plan.slideCount
    )
      throw new Error('선택 기획과 영상 장면 수가 다릅니다.');
    for (const rawScene of c.scenes) {
      if (
        !rawScene ||
        typeof rawScene !== 'object' ||
        Array.isArray(rawScene) ||
        Object.keys(rawScene).some(
          k =>
            ![
              'id',
              'headline',
              'body',
              'image',
              'seconds',
              'subtitle',
              'keyword',
              'style',
              'layers',
            ].includes(k)
        )
      )
        throw new Error('장면에는 편집 문안·디자인·시간·자막만 넣어 주세요.');
    }
    // Explicit seconds/subtitle on every scene; no invented defaults, truncation or subtitle repair.
    timeline(c.scenes.length, c.scenes);
    return editorDraft(
      packet,
      c,
      c.scenes,
      '제작 모듈이 제출한 시간·자막 포함 편집 장면 초안. PNG·MP4 렌더링·소리·사실 확인·품질 검수·게시 승인 완료가 아닙니다.'
    );
  });
}
export const productionResultsModule = (s: CoraStore) =>
  s.module('production-results', db => new ProductionResults(db));
export const resultDigest = (drafts: Draft[]) =>
  createHash('sha256').update(JSON.stringify(drafts)).digest('hex');
export const newResultId = () => randomUUID();
/** Only content/design comes from the editor. Scope, source, brand and workflow status come from the frozen packet. */
export function productionCardDrafts(packet: ProductionPacket, value: unknown): Draft[] {
  if (packet.campaign.plan.format !== 'carousel')
    throw new Error('영상 제작 결과는 아직 이 저장 계약에서 지원하지 않습니다.');
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('카드 결과 계약을 확인해 주세요.');
  const v = value as Record<string, unknown>;
  if (
    v.format !== 'cora-editor-cards-v1' ||
    !Array.isArray(v.cards) ||
    v.cards.length !== packet.campaign.plan.count
  )
    throw new Error('선택 기획과 결과 형식·묶음 수량이 다릅니다.');
  if (Object.keys(v).some(k => !['format', 'cards'].includes(k)))
    throw new Error('카드 결과에는 형식과 카드 묶음만 넣어 주세요.');
  return v.cards.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('카드 묶음을 확인해 주세요.');
    const c = raw as Record<string, unknown>;
    if (Object.keys(c).some(k => !['slides', 'caption', 'design'].includes(k)))
      throw new Error('카드 결과에는 카드·캡션·디자인만 넣어 주세요.');
    if (!Array.isArray(c.slides) || c.slides.length !== packet.campaign.plan.slideCount)
      throw new Error('선택 기획과 카드 장수가 다릅니다.');
    return editorDraft(
      packet,
      c,
      c.slides,
      '제작 모듈이 제출한 편집 초안. 렌더링 파일·사실 확인·품질 검수·게시 승인 완료가 아닙니다.'
    );
  });
}
function editorDraft(
  packet: ProductionPacket,
  c: Record<string, unknown>,
  slides: unknown,
  reviewNotes: string
): Draft {
  const r = packet.brandRules,
    material = packet.brief.knowledge.map(k => k.title + '\n' + k.text).join('\n\n');
  return validateDraft({
    clientId: packet.clientId,
    brandRules: r,
    brief: {
      brand: r.name,
      audience: r.audience,
      goal: r.goal,
      accent: r.accent,
      material,
      sourceUrl: packet.brief.knowledge.find(k => k.url)?.url ?? '',
    },
    idea: packet.campaign.plan.title,
    slides,
    caption: c.caption,
    design: c.design,
    origin: 'source-outline',
    postedUrl: '',
    workStatus: 'draft',
    reviewNotes,
  });
}
