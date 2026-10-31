import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from './store';
import { schemaStep } from './schema';
import { campaignModule } from './campaign';
import { strategyModule } from './strategy';
import { validateCampaignDraft, type CampaignCheckpoint } from './campaign-recovery-model';
export class CampaignRecoveryStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'campaign-recovery-v1', () =>
      db.exec(
        `CREATE TABLE IF NOT EXISTS campaign_recovery(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,version INTEGER NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(user_id,client_id));`
      )
    );
  }
  get(owner: string, client: string): CampaignCheckpoint {
    const r = this.db
      .prepare(
        'SELECT version,state,body,updated FROM campaign_recovery WHERE user_id=? AND client_id=?'
      )
      .get(owner, client) as
      { version: number; state: string; body: string; updated: string } | undefined;
    return {
      version: r?.version ?? 0,
      payload:
        r?.state === 'active' && Date.parse(r.updated) >= Date.now() - 30 * 86400000
          ? JSON.parse(r.body)
          : null,
      updatedAt: r?.updated ?? null,
    };
  }
  put(owner: string, client: string, version: unknown, input: unknown) {
    if (!Number.isSafeInteger(version) || Number(version) < 0)
      throw new Error('기획 복구 저장 버전을 확인해 주세요.');
    const payload = validateCampaignDraft(input),
      body = JSON.stringify(payload);
    if (Buffer.byteLength(body) > 64000) throw new Error('기획 임시 보관본은 64KB 이내입니다.');
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    this.db
      .prepare(
        "UPDATE campaign_recovery SET state='expired',body='{}' WHERE user_id=? AND state='active' AND updated<?"
      )
      .run(owner, cutoff);
    if (this.get(owner, client).version !== version) throw new Error('CONFLICT');
    const n = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM campaign_recovery WHERE user_id=? AND state='active' AND updated>=? AND client_id<>?"
      )
      .get(owner, cutoff, client) as { n: number };
    if (n.n >= 30) throw new Error('기획 복구함이 가득 찼습니다.');
    this.db
      .prepare(
        "INSERT INTO campaign_recovery VALUES(?,?,?,'active',?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET version=excluded.version,state='active',body=excluded.body,updated=excluded.updated"
      )
      .run(owner, client, Number(version) + 1, body, new Date().toISOString());
    return this.get(owner, client);
  }
  clear(owner: string, client: string, version: unknown) {
    if (
      !Number.isSafeInteger(version) ||
      Number(version) < 1 ||
      this.get(owner, client).version !== version
    )
      throw new Error('CONFLICT');
    this.db
      .prepare(
        "UPDATE campaign_recovery SET version=version+1,state='cleared',body='{}',updated=? WHERE user_id=? AND client_id=?"
      )
      .run(new Date().toISOString(), owner, client);
    return this.get(owner, client);
  }
}
export function campaignRecoveryModule(s: CoraStore) {
  return s.module('campaign-recovery', db => new CampaignRecoveryStore(db));
}
export function campaignRecovery(
  s: CoraStore,
  actor: string,
  client: string,
  input?: Record<string, unknown>
) {
  const m = campaignRecoveryModule(s),
    plans = campaignModule(s),
    strategy = strategyModule(s);
  return s.withClientAccess(actor, client, owner => {
    if (actor !== owner) throw new Error('소유자만 기획 입력 복구함을 사용할 수 있습니다.');
    if (!input) return m.get(owner, client);
    if (input.operation === 'clear') return m.clear(owner, client, input.recoveryVersion);
    if (input.operation !== 'put') throw new Error('지원하지 않는 기획 복구 작업입니다.');
    const draft = validateCampaignDraft(input.recovery),
      brief = strategy.briefs(owner, client).find(b => b.id === draft.briefId);
    if (!brief || draft.plan.sourceIds.some(id => !brief.knowledge.some(k => k.id === id)))
      throw new Error('기획 복구의 고객사·브리프·출처를 확인해 주세요.');
    if (
      draft.id &&
      !plans
        .history(owner, client, draft.id)
        .some(p => p.version === draft.version && p.briefId === draft.briefId)
    )
      throw new Error('기획 복구의 원래 저장 버전을 찾을 수 없습니다.');
    return m.put(owner, client, input.recoveryVersion, draft);
  });
}
