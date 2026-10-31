import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { campaignModule, currentCampaignBrief } from './campaign';
import { strategyModule } from './strategy';
import { productionChannelSelection } from './strategy-model';
import { validateContentPlan } from './campaign-model';
import type {
  ProductionPacket,
  ProductionRequest,
  ProductionRequestView,
} from './production-request-model';
import { productionResultsModule } from './production-results';

type Row = {
  id: string;
  version: number;
  status: ProductionRequest['status'];
  body: string;
  created: string;
  updated: string;
};
const entry = (r: Row): ProductionRequest => ({
  id: r.id,
  version: r.version,
  status: r.status,
  packet: JSON.parse(r.body),
  createdAt: r.created,
  updatedAt: r.updated,
});
const identifier = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 80)
    throw new Error('제작 요청 ID를 확인해 주세요.');
  return v;
};
const version = (v: unknown) => {
  if (!Number.isSafeInteger(v) || Number(v) < 1) throw new Error('제작 요청 버전을 확인해 주세요.');
  return Number(v);
};
/** Read constructors are deliberately inert: an empty queue cannot create a schema. */
export class ProductionRequests {
  constructor(private db: DatabaseSync) {}
  exists() {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_requests'")
      .get();
  }
  ensure() {
    schemaStep(this.db, 'production-requests-v1', () =>
      this.db.exec(`
    CREATE TABLE IF NOT EXISTS production_requests(
      id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      campaign_id TEXT NOT NULL,campaign_version INTEGER NOT NULL,version INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('waiting','cancelled')),body TEXT NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,
      UNIQUE(user_id,client_id,campaign_id,campaign_version));
    CREATE INDEX IF NOT EXISTS production_requests_client ON production_requests(user_id,client_id,created);
  `)
    );
  }
  list(owner: string, client: string) {
    return this.exists()
      ? (
          this.db
            .prepare(
              'SELECT * FROM production_requests WHERE user_id=? AND client_id=? ORDER BY created DESC,rowid DESC LIMIT 100'
            )
            .all(owner, client) as Row[]
        ).map(entry)
      : [];
  }
  get(owner: string, client: string, id: string) {
    const r = this.exists()
      ? (this.db
          .prepare('SELECT * FROM production_requests WHERE user_id=? AND client_id=? AND id=?')
          .get(owner, client, id) as Row | undefined)
      : undefined;
    return r ? entry(r) : null;
  }
  forPlan(owner: string, client: string, id: string, v: number) {
    const r = this.exists()
      ? (this.db
          .prepare(
            'SELECT * FROM production_requests WHERE user_id=? AND client_id=? AND campaign_id=? AND campaign_version=?'
          )
          .get(owner, client, id, v) as Row | undefined)
      : undefined;
    return r ? entry(r) : null;
  }
  create(owner: string, client: string, packet: ProductionPacket, now: number) {
    const prior = this.forPlan(owner, client, packet.campaign.id, packet.campaign.version);
    if (prior) return { request: prior, reused: true };
    const id = randomUUID(),
      date = new Date(now).toISOString();
    this.db
      .prepare('INSERT INTO production_requests VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        owner,
        client,
        packet.campaign.id,
        packet.campaign.version,
        1,
        'waiting',
        JSON.stringify(packet),
        date,
        date
      );
    return { request: this.get(owner, client, id)!, reused: false };
  }
  cancel(owner: string, client: string, id: string, v: number, now: number) {
    const current = this.get(owner, client, id);
    if (!current) throw new Error('NOT_FOUND');
    if (current.version !== v) throw new Error('CONFLICT');
    if (current.status === 'cancelled') return { request: current, reused: true };
    const result = this.db
      .prepare(
        "UPDATE production_requests SET status='cancelled',version=version+1,updated=? WHERE user_id=? AND client_id=? AND id=? AND version=? AND status='waiting'"
      )
      .run(new Date(now).toISOString(), owner, client, id, v);
    if (result.changes !== 1) throw new Error('CONFLICT');
    return { request: this.get(owner, client, id)!, reused: false };
  }
}
export function productionRequestModule(s: CoraStore) {
  return s.module('production-requests', db => new ProductionRequests(db));
}
function packet(
  s: CoraStore,
  owner: string,
  client: string,
  id: string,
  v: number
): ProductionPacket {
  const current = campaignModule(s).get(owner, client, id);
  if (!current) throw new Error('NOT_FOUND');
  if (current.version !== v) throw new Error('CONFLICT');
  if (current.stage !== 'selected')
    throw new Error('선택한 기획만 제작 요청으로 저장할 수 있습니다.');
  const brief = currentCampaignBrief(s, owner, client, current.briefId),
    strategy = strategyModule(s);
  if (
    strategy.profile(owner, client).version !== brief.profileVersion ||
    JSON.stringify(strategy.proposal(owner, client, brief.profileVersion)) !==
      JSON.stringify(brief.proposal)
  )
    throw new Error('STALE_CONTEXT');
  validateContentPlan(current.plan, brief);
  return {
    format: 'cora-editor-handoff-v1',
    clientId: client,
    campaign: current,
    brief: {
      id: brief.id,
      version: brief.version,
      profileVersion: brief.profileVersion,
      brandVersion: brief.brandVersion,
      answers: brief.answers,
      knowledge: brief.knowledge.filter(k => current.plan.sourceIds.includes(k.id)),
      ...productionChannelSelection(brief),
    },
    brandRules: s.clients.rules(owner, client, current.brandVersion),
    policy: { automaticGeneration: false, publishing: false },
  };
}
function view(
  s: CoraStore,
  owner: string,
  client: string,
  r: ProductionRequest
): ProductionRequestView {
  const receipt = productionResultsModule(s).get(owner, client, r.id);
  const result = receipt
    ? {
        result: {
          id: receipt.id,
          createdAt: receipt.createdAt,
          projects: receipt.projects.map(ref => {
            const p = s.get(owner, ref.id),
              available = p?.clientId === client;
            return {
              id: ref.id,
              savedVersion: ref.version,
              currentVersion: available ? p.version : null,
              workStatus: available ? (p.workStatus ?? 'draft') : null,
            };
          }),
        },
      }
    : {};
  return { ...requestConditions(s, owner, client, r), ...result };
}
function requestConditions(
  s: CoraStore,
  owner: string,
  client: string,
  r: ProductionRequest
): ProductionRequestView {
  if (r.status === 'cancelled')
    return {
      ...r,
      current: false,
      reason: '소유자가 요청을 취소했습니다. 기존 기획과 결과는 보존됩니다.',
    };
  try {
    packet(s, owner, client, r.packet.campaign.id, r.packet.campaign.version);
    return {
      ...r,
      current: true,
      reason:
        '저장한 기획·브리프·브랜드 버전과 현재 조건이 일치합니다. 제작 모듈 연결을 기다립니다.',
    };
  } catch {
    return {
      ...r,
      current: false,
      reason:
        '기획·자료·운영 방향 또는 브랜드 규칙이 바뀌었습니다. 현재 기획을 다시 검토·선택하고 새 버전으로 요청하세요.',
    };
  }
}
/** Internal synchronous lookup; caller resolves ownership and holds its own client transaction. */
export function scopedProductionRequest(s: CoraStore, owner: string, client: string, id: string) {
  const r = productionRequestModule(s).get(owner, client, id);
  if (!r) throw new Error('NOT_FOUND');
  return view(s, owner, client, r);
}
export function productionRequestState(s: CoraStore, actor: string, client: string, id?: string) {
  const m = productionRequestModule(s);
  // An untouched queue read must not even initialize the planning modules.
  const c = s.accessibleClient(actor, client);
  if (!c) throw new Error('NOT_FOUND');
  if (!m.exists())
    return s.withClientAccess(actor, client, () => {
      if (id) throw new Error('NOT_FOUND');
      return { requests: [], view: null };
    });
  campaignModule(s);
  return s.withClientAccess(actor, client, owner => {
    const selected = id ? m.get(owner, client, identifier(id)) : null;
    if (id && !selected) throw new Error('NOT_FOUND');
    return {
      requests: m.list(owner, client).map(r => view(s, owner, client, r)),
      view: selected ? view(s, owner, client, selected) : null,
    };
  });
}
export function productionRequestAction(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  now = Date.now()
) {
  const c = s.accessibleClient(actor, client);
  if (!c) throw new Error('NOT_FOUND');
  if (c.access !== 'owner') throw new Error('고객사 소유자만 제작 요청을 저장·취소할 수 있습니다.');
  const m = productionRequestModule(s);
  if (input.action === 'enqueue') {
    if (input.confirm !== true) throw new Error('제작 요청 조건을 확인해 주세요.');
    const id = identifier(input.campaignId),
      v = version(input.campaignVersion);
    campaignModule(s);
    // Verify before additive DDL. Recheck inside the atomic write before committing.
    s.withClientAccess(actor, client, owner => packet(s, owner, client, id, v));
    m.ensure();
    return s.withClientAccess(actor, client, owner =>
      m.create(owner, client, packet(s, owner, client, id, v), now)
    );
  }
  if (input.action === 'cancel') {
    if (input.confirm !== true) throw new Error('제작 요청 취소를 확인해 주세요.');
    return s.withClientAccess(actor, client, owner =>
      m.cancel(owner, client, identifier(input.id), version(input.version), now)
    );
  }
  throw new Error('지원하지 않는 제작 요청 작업입니다.');
}
