import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { productionRequestState, scopedProductionRequest } from './production-requests';
import type { ProductionPacket } from './production-request-model';
import { productionResultsModule } from './production-results';

/** A renderer must validate this reservation before every result write.
 * No renderer/provider invocation, posting permission or automatic expiry takeover. */
export const PRODUCTION_LEASE_MS = 15 * 60_000;
export interface ProductionLease {
  id: string;
  requestId: string;
  requestVersion: number;
  version: number;
  actorId: string;
  state: 'held' | 'released';
  acquiredAt: string;
  expiresAt: string;
  releasedAt: string | null;
}
type Row = {
  id: string;
  request_id: string;
  request_version: number;
  version: number;
  actor_id: string;
  state: ProductionLease['state'];
  acquired: string;
  expires: string;
  released: string | null;
};
const entry = (r: Row): ProductionLease => ({
  id: r.id,
  requestId: r.request_id,
  requestVersion: r.request_version,
  version: r.version,
  actorId: r.actor_id,
  state: r.state,
  acquiredAt: r.acquired,
  expiresAt: r.expires,
  releasedAt: r.released,
});
const id = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim() || v.length > 80)
    throw new Error('제작 요청과 예약 ID를 확인해 주세요.');
  return v;
};
const ver = (v: unknown, min = 1) => {
  if (!Number.isSafeInteger(v) || Number(v) < min)
    throw new Error('제작 예약 버전을 확인해 주세요.');
  return Number(v);
};
const clock = (now: number) => {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('제작 예약 시각이 올바르지 않습니다.');
  return now;
};
export class ProductionClaims {
  constructor(private db: DatabaseSync) {}
  exists() {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_claims'")
      .get();
  }
  ensure() {
    schemaStep(this.db, 'production-claims-v1', () =>
      this.db.exec(`
    CREATE TABLE IF NOT EXISTS production_claims(
      request_id TEXT PRIMARY KEY REFERENCES production_requests(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      id TEXT NOT NULL UNIQUE,request_version INTEGER NOT NULL,version INTEGER NOT NULL,
      actor_id TEXT NOT NULL REFERENCES users(id),state TEXT NOT NULL CHECK(state IN ('held','released')),
      acquired TEXT NOT NULL,expires TEXT NOT NULL,released TEXT);
  `)
    );
  }
  get(owner: string, client: string, requestId: string) {
    const r = this.exists()
      ? (this.db
          .prepare(
            'SELECT * FROM production_claims WHERE user_id=? AND client_id=? AND request_id=?'
          )
          .get(owner, client, requestId) as Row | undefined)
      : undefined;
    return r ? entry(r) : null;
  }
  claim(
    owner: string,
    client: string,
    actor: string,
    requestId: string,
    requestVersion: number,
    expected: number,
    now: number
  ) {
    const prior = this.get(owner, client, requestId);
    if ((prior?.version ?? 0) !== expected) throw new Error('CONFLICT');
    if (prior?.state === 'held') {
      if (Date.parse(prior.expiresAt) <= now) throw new Error('LEASE_EXPIRED');
      if (prior.actorId !== actor) throw new Error('LEASE_BUSY');
      if (prior.requestVersion !== requestVersion) throw new Error('CONFLICT');
      return { lease: prior, reused: true };
    }
    const leaseId = randomUUID(),
      acquired = new Date(now).toISOString(),
      expires = new Date(now + PRODUCTION_LEASE_MS).toISOString();
    if (prior) {
      const result = this.db
        .prepare(
          "UPDATE production_claims SET id=?,request_version=?,version=version+1,actor_id=?,state='held',acquired=?,expires=?,released=NULL WHERE user_id=? AND client_id=? AND request_id=? AND version=? AND state='released'"
        )
        .run(leaseId, requestVersion, actor, acquired, expires, owner, client, requestId, expected);
      if (result.changes !== 1) throw new Error('CONFLICT');
    } else
      this.db
        .prepare('INSERT INTO production_claims VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(
          requestId,
          owner,
          client,
          leaseId,
          requestVersion,
          1,
          actor,
          'held',
          acquired,
          expires,
          null
        );
    return { lease: this.get(owner, client, requestId)!, reused: false };
  }
  release(
    owner: string,
    client: string,
    requestId: string,
    leaseId: string,
    expected: number,
    now: number
  ) {
    const prior = this.get(owner, client, requestId);
    if (!prior) throw new Error('NOT_FOUND');
    if (prior.id !== leaseId || prior.version !== expected) throw new Error('CONFLICT');
    if (prior.state === 'released') return { lease: prior, reused: true };
    const result = this.db
      .prepare(
        "UPDATE production_claims SET state='released',version=version+1,released=? WHERE user_id=? AND client_id=? AND request_id=? AND id=? AND version=? AND state='held'"
      )
      .run(new Date(now).toISOString(), owner, client, requestId, leaseId, expected);
    if (result.changes !== 1) throw new Error('CONFLICT');
    return { lease: this.get(owner, client, requestId)!, reused: false };
  }
  renew(
    owner: string,
    client: string,
    actor: string,
    requestId: string,
    leaseId: string,
    expected: number,
    now: number
  ) {
    const prior = this.get(owner, client, requestId);
    if (!prior) throw new Error('NOT_FOUND');
    if (prior.id !== leaseId || prior.version !== expected) throw new Error('CONFLICT');
    if (prior.actorId !== actor) throw new Error('LEASE_FORBIDDEN');
    if (prior.state !== 'held' || Date.parse(prior.expiresAt) <= now)
      throw new Error('LEASE_EXPIRED');
    // A renewal reaches only one lease window from the server clock, never stacks windows.
    // If the clock has not advanced, preserve the reservation and its submission fence.
    const expires = new Date(now + PRODUCTION_LEASE_MS).toISOString();
    if (Date.parse(expires) <= Date.parse(prior.expiresAt)) return { lease: prior, reused: true };
    const result = this.db
      .prepare(
        "UPDATE production_claims SET expires=?,version=version+1 WHERE user_id=? AND client_id=? AND request_id=? AND id=? AND version=? AND actor_id=? AND state='held' AND expires>?"
      )
      .run(
        expires,
        owner,
        client,
        requestId,
        leaseId,
        expected,
        actor,
        new Date(now).toISOString()
      );
    if (result.changes !== 1) throw new Error('CONFLICT');
    return { lease: this.get(owner, client, requestId)!, reused: false };
  }
}
export const productionClaimsModule = (s: CoraStore) =>
  s.module('production-claims', db => new ProductionClaims(db));
export function productionClaimState(
  s: CoraStore,
  actor: string,
  client: string,
  requestId: string,
  now = Date.now()
) {
  clock(now);
  id(requestId);
  productionRequestState(s, actor, client, requestId);
  return s.withClientAccess(actor, client, owner => {
    const request = scopedProductionRequest(s, owner, client, requestId);
    const lease = productionClaimsModule(s).get(owner, client, requestId),
      result = productionResultsModule(s).get(owner, client, requestId);
    return {
      lease,
      ...(result ? { result } : {}),
      requestCurrent: request.current,
      held: lease?.state === 'held',
      usable:
        !result &&
        !!lease &&
        lease.state === 'held' &&
        lease.actorId === actor &&
        lease.requestVersion === request.version &&
        Date.parse(lease.expiresAt) > now &&
        request.current,
    };
  });
}
export function productionClaimAction(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  now = Date.now()
): { lease: ProductionLease; reused: boolean; packet?: ProductionPacket } {
  clock(now);
  const requestId = id(input.requestId),
    action = input.action;
  if (!['claim', 'validate', 'renew', 'release'].includes(String(action)))
    throw new Error('지원하지 않는 제작 예약 작업입니다.');
  if (input.confirm !== true && action !== 'validate')
    throw new Error('제작 예약·갱신 또는 해제를 확인해 주세요.');
  const expected = ver(input.version, action === 'claim' ? 0 : 1),
    requestVersion = ver(input.requestVersion);
  const c = s.accessibleClient(actor, client);
  if (!c) throw new Error('NOT_FOUND');
  // Initialize existing planning modules outside the client write lock, avoiding nested DDL/transactions.
  productionRequestState(s, actor, client, requestId);
  const m = productionClaimsModule(s);
  const check = (owner: string) => {
    const request = scopedProductionRequest(s, owner, client, requestId);
    if (action !== 'release') {
      if (productionResultsModule(s).get(owner, client, requestId))
        throw new Error('RESULT_EXISTS');
      if (request.version !== requestVersion) throw new Error('CONFLICT');
      if (!request.current || request.status !== 'waiting') throw new Error('STALE_CONTEXT');
    }
    const prior = m.get(owner, client, requestId);
    if ((prior?.version ?? 0) !== expected) throw new Error('CONFLICT');
    if (action === 'claim') {
      if (prior?.state === 'held' && Date.parse(prior.expiresAt) <= now)
        throw new Error('LEASE_EXPIRED');
      if (prior?.state === 'held' && prior.actorId !== actor) throw new Error('LEASE_BUSY');
    } else {
      if (!prior) throw new Error('NOT_FOUND');
      if (prior.id !== id(input.leaseId) || prior.requestVersion !== requestVersion)
        throw new Error('CONFLICT');
      // Current scope and actor are rechecked in the write transaction, even for idempotent requests.
      if (
        prior.actorId !== actor &&
        (action !== 'release' || s.accessibleClient(actor, client)?.access !== 'owner')
      )
        throw new Error('LEASE_FORBIDDEN');
      if (action !== 'release' && (prior.state !== 'held' || Date.parse(prior.expiresAt) <= now))
        throw new Error('LEASE_EXPIRED');
      if (action === 'release' && input.confirmStopped !== true)
        throw new Error('실행자 중단 확인 후 제작 예약을 해제해 주세요.');
    }
    return request;
  };
  // Never create a table on reads, invalid or unauthorized requests.
  s.withClientAccess(actor, client, check);
  if (action === 'claim' && !m.exists()) m.ensure();
  return s.withClientAccess(actor, client, owner => {
    const request = check(owner);
    if (action === 'claim')
      return {
        ...m.claim(owner, client, actor, requestId, requestVersion, expected, now),
        packet: request.packet,
      };
    if (action === 'release')
      return m.release(owner, client, requestId, id(input.leaseId), expected, now);
    if (action === 'renew')
      return {
        ...m.renew(owner, client, actor, requestId, id(input.leaseId), expected, now),
        packet: request.packet,
      };
    return { lease: m.get(owner, client, requestId)!, packet: request.packet, reused: true };
  });
}

/** Caller must hold withClientAccess's write lock; no DDL, nested transaction or network await. */
export function scopedProductionLease(
  s: CoraStore,
  owner: string,
  client: string,
  actor: string,
  requestId: string,
  requestVersion: number,
  leaseId: string,
  expected: number,
  now: number
) {
  const request = scopedProductionRequest(s, owner, client, requestId);
  if (request.version !== requestVersion) throw new Error('CONFLICT');
  if (!request.current || request.status !== 'waiting') throw new Error('STALE_CONTEXT');
  const lease = productionClaimsModule(s).get(owner, client, requestId);
  if (!lease) throw new Error('NOT_FOUND');
  if (lease.id !== leaseId || lease.version !== expected || lease.requestVersion !== requestVersion)
    throw new Error('CONFLICT');
  if (lease.actorId !== actor) throw new Error('LEASE_FORBIDDEN');
  if (lease.state !== 'held' || Date.parse(lease.expiresAt) <= now)
    throw new Error('LEASE_EXPIRED');
  return request;
}
