import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { validateStrategyRecovery, type StrategyRecovery } from './strategy-recovery-model';
export class StrategyRecoveryStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'strategy-recovery-v1', () =>
      db.exec(
        `CREATE TABLE IF NOT EXISTS strategy_recovery(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,version INTEGER NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(user_id,client_id));`
      )
    );
  }
  get(owner: string, client: string) {
    const r = this.db
      .prepare(
        'SELECT version,state,body,updated FROM strategy_recovery WHERE user_id=? AND client_id=?'
      )
      .get(owner, client) as
      { version: number; state: string; body: string; updated: string } | undefined;
    return {
      version: r?.version ?? 0,
      payload:
        r?.state === 'active' && Date.parse(r.updated) >= Date.now() - 30 * 86400000
          ? (JSON.parse(r.body) as StrategyRecovery)
          : null,
    };
  }
  put(owner: string, client: string, version: unknown, input: unknown) {
    if (!Number.isSafeInteger(version) || Number(version) < 0)
      throw new Error('복구 저장 버전을 확인해 주세요.');
    const payload = validateStrategyRecovery(input),
      body = JSON.stringify(payload);
    if (Buffer.byteLength(body) > 2900000) throw new Error('임시 보관본은 2.9MB 이내입니다.'); // Expired content is purged on the next write; keep its version to prevent creation from stale version 0.
    this.db
      .prepare(
        "UPDATE strategy_recovery SET state='expired',body='{}' WHERE user_id=? AND state='active' AND updated<?"
      )
      .run(owner, new Date(Date.now() - 30 * 86400000).toISOString());
    const prior = this.get(owner, client);
    if (prior.version !== version) throw new Error('CONFLICT');
    const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
    const usage = this.db
      .prepare(
        "SELECT COUNT(*) AS n,COALESCE(SUM(length(CAST(body AS BLOB))),0) AS bytes FROM strategy_recovery WHERE user_id=? AND state='active' AND updated>=?"
      )
      .get(owner, cutoff) as { n: number; bytes: number };
    const old = this.db
      .prepare(
        'SELECT length(CAST(body AS BLOB)) AS bytes,state,updated FROM strategy_recovery WHERE user_id=? AND client_id=?'
      )
      .get(owner, client) as { bytes: number; state: string; updated: string } | undefined;
    const counted = old?.state === 'active' && old.updated >= cutoff;
    if (
      (!counted && usage.n >= 30) ||
      usage.bytes - (counted ? old!.bytes : 0) + Buffer.byteLength(body) > 20000000
    )
      throw new Error('운영 복구함이 가득 찼습니다.');
    this.db
      .prepare(
        "INSERT INTO strategy_recovery VALUES(?,?,?,'active',?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET version=excluded.version,state='active',body=excluded.body,updated=excluded.updated"
      )
      .run(owner, client, Number(version) + 1, body, new Date().toISOString());
    return this.get(owner, client);
  }
  clear(owner: string, client: string, version: unknown) {
    if (
      this.get(owner, client).version !== version ||
      !Number.isSafeInteger(version) ||
      Number(version) < 1
    )
      throw new Error('CONFLICT');
    this.db
      .prepare(
        "UPDATE strategy_recovery SET version=version+1,state='cleared',body='{}',updated=? WHERE user_id=? AND client_id=?"
      )
      .run(new Date().toISOString(), owner, client);
    return this.get(owner, client);
  }
}
export function strategyRecoveryModule(s: CoraStore) {
  return s.module('strategy-recovery', db => new StrategyRecoveryStore(db));
}
export function strategyRecovery(
  s: CoraStore,
  actor: string,
  client: string,
  input?: Record<string, unknown>
) {
  const m = strategyRecoveryModule(s);
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 운영 입력 복구함을 사용할 수 있습니다.');
    if (!input) return m.get(owner, client);
    if (input.operation === 'put')
      return m.put(owner, client, input.recoveryVersion, input.recovery);
    if (input.operation === 'clear') return m.clear(owner, client, input.recoveryVersion);
    throw new Error('지원하지 않는 복구 작업입니다.');
  });
}
