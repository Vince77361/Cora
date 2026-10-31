import type { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { budgetMonth } from './money-budget';
import { generationReceipt } from './generation-receipt';

/* Per-call cost evidence, kept in five separate layers that are never merged:
 *  usage       provider-reported token counts (or explicit unknown)
 *  provider    an amount the provider itself reported, in the provider's currency
 *  estimate    usage x a named, dated price table (never a built-in default)
 *  conversion  estimate/provider amount converted to KRW with a named, dated rate
 *  settlement  a confirmed KRW charge with an invoice reference
 * The KRW reservation (money-budget.ts) and Cora credits (billing/credits.ts) are different ledgers.
 * Reservations are never released or rewritten by anything recorded here. */
export type Layer = 'usage' | 'provider' | 'estimate' | 'conversion' | 'settlement';
export const layers: Layer[] = ['usage', 'provider', 'estimate', 'conversion', 'settlement'];
type Tokens = number | null;
export type UsageEvidence = {
  source: 'provider_response' | 'local_cache' | 'not_reported';
  provider: string;
  model: string;
  inputTokens: Tokens;
  outputTokens: Tokens;
  cacheHitInputTokens: Tokens;
  cacheMissInputTokens: Tokens;
  partial: boolean;
};
export type ProviderCost = { currency: string; amount: string; source: 'provider_response' };
export type PriceTable = {
  version: string;
  source: string;
  provider: string;
  model: string;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  perMillion: {
    input: string | null;
    cacheHitInput: string | null;
    cacheMissInput: string | null;
    output: string;
  };
};
export type FxRate = { from: string; to: 'KRW'; rate: string; source: string; observedAt: string };
export type Settlement = { amountWon: number; invoiceRef: string; verifiedAt: string };
const CURRENCY = /^[A-Z]{3}$/,
  DECIMAL = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/,
  SCALE = 1_000_000n;
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f]/.test(v);
const tokens = (v: unknown): v is Tokens =>
  v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000);
const iso = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v));
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every(k => k in v);
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
/** Decimal string -> integer micro units. Floats are never used for money. */
export function micro(v: string) {
  const [i, f = ''] = v.split('.');
  return BigInt(i) * SCALE + BigInt((f + '000000').slice(0, 6));
}
export function fromMicro(v: bigint) {
  const neg = v < 0n,
    a = neg ? -v : v,
    i = a / SCALE,
    f = (a % SCALE).toString().padStart(6, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + i + (f ? '.' + f : '');
}

/** Reads an OpenAI/DeepSeek-shaped `usage` object. Anything missing stays null; nothing is inferred from text length. */
export function usageFromProviderResponse(
  data: unknown,
  provider: string,
  model: string,
  partial = false
): UsageEvidence {
  const u = obj(data) && obj(data.usage) ? data.usage : null,
    n = (k: string) => (u && tokens(u[k]) ? (u[k] as Tokens) : null);
  const hit =
    n('prompt_cache_hit_tokens') ??
    (u && obj(u.prompt_tokens_details) && tokens(u.prompt_tokens_details.cached_tokens)
      ? (u.prompt_tokens_details.cached_tokens as Tokens)
      : null);
  return {
    source: u ? 'provider_response' : 'not_reported',
    provider: provider.slice(0, 80),
    model: model.slice(0, 120),
    inputTokens: n('prompt_tokens'),
    outputTokens: n('completion_tokens'),
    cacheHitInputTokens: hit,
    cacheMissInputTokens: n('prompt_cache_miss_tokens'),
    partial,
  };
}
/** Provider-reported charge only when the response itself names currency and amount. */
export function providerCostFromResponse(data: unknown): ProviderCost | null {
  const c = obj(data) && obj(data.cost) ? data.cost : null;
  if (!c) return null;
  const amount =
    typeof c.amount === 'number' && Number.isFinite(c.amount) && c.amount >= 0
      ? String(c.amount)
      : c.amount;
  return typeof c.currency === 'string' &&
    CURRENCY.test(c.currency) &&
    typeof amount === 'string' &&
    DECIMAL.test(amount)
    ? { currency: c.currency, amount, source: 'provider_response' }
    : null;
}

export function validLayer(layer: Layer, v: unknown): boolean {
  if (!obj(v)) return false;
  if (layer === 'usage')
    return (
      exact(v, [
        'source',
        'provider',
        'model',
        'inputTokens',
        'outputTokens',
        'cacheHitInputTokens',
        'cacheMissInputTokens',
        'partial',
      ]) &&
      ['provider_response', 'local_cache', 'not_reported'].includes(String(v.source)) &&
      text(v.provider, 80) &&
      text(v.model, 120) &&
      ['inputTokens', 'outputTokens', 'cacheHitInputTokens', 'cacheMissInputTokens'].every(k =>
        tokens(v[k])
      ) &&
      typeof v.partial === 'boolean' &&
      (v.source === 'provider_response' ||
        ['inputTokens', 'outputTokens', 'cacheHitInputTokens', 'cacheMissInputTokens'].every(
          k => v[k] === null
        ))
    );
  if (layer === 'provider')
    return (
      exact(v, ['currency', 'amount', 'source']) &&
      CURRENCY.test(String(v.currency)) &&
      typeof v.amount === 'string' &&
      DECIMAL.test(v.amount) &&
      v.source === 'provider_response'
    );
  if (layer === 'estimate')
    return (
      exact(v, ['currency', 'amount', 'priceVersion', 'priceSource', 'effectiveFrom']) &&
      CURRENCY.test(String(v.currency)) &&
      typeof v.amount === 'string' &&
      DECIMAL.test(v.amount) &&
      text(v.priceVersion, 80) &&
      text(v.priceSource, 300) &&
      iso(v.effectiveFrom)
    );
  if (layer === 'conversion')
    return (
      exact(v, ['basis', 'from', 'amount', 'rate', 'rateSource', 'rateObservedAt', 'amountWon']) &&
      ['provider', 'estimate'].includes(String(v.basis)) &&
      CURRENCY.test(String(v.from)) &&
      typeof v.amount === 'string' &&
      DECIMAL.test(v.amount) &&
      typeof v.rate === 'string' &&
      DECIMAL.test(v.rate) &&
      text(v.rateSource, 300) &&
      iso(v.rateObservedAt) &&
      Number.isSafeInteger(v.amountWon) &&
      Number(v.amountWon) >= 0
    );
  return (
    exact(v, ['amountWon', 'invoiceRef', 'verifiedAt']) &&
    Number.isSafeInteger(v.amountWon) &&
    Number(v.amountWon) >= 0 &&
    Number(v.amountWon) <= 1_000_000_000 &&
    text(v.invoiceRef, 200) &&
    iso(v.verifiedAt)
  );
}
function validPriceTable(t: unknown): t is PriceTable {
  if (
    !obj(t) ||
    !exact(t, [
      'version',
      'source',
      'provider',
      'model',
      'currency',
      'effectiveFrom',
      'effectiveTo',
      'perMillion',
    ]) ||
    !obj(t.perMillion) ||
    !exact(t.perMillion, ['input', 'cacheHitInput', 'cacheMissInput', 'output'])
  )
    return false;
  const p = t.perMillion,
    d = (x: unknown) => typeof x === 'string' && DECIMAL.test(x);
  return (
    text(t.version, 80) &&
    text(t.source, 300) &&
    text(t.provider, 80) &&
    text(t.model, 120) &&
    CURRENCY.test(String(t.currency)) &&
    iso(t.effectiveFrom) &&
    (t.effectiveTo === null ||
      (iso(t.effectiveTo) && Date.parse(t.effectiveTo) > Date.parse(t.effectiveFrom))) &&
    d(p.output) &&
    (p.input === null || d(p.input)) &&
    (p.cacheHitInput === null || d(p.cacheHitInput)) &&
    (p.cacheMissInput === null || d(p.cacheMissInput))
  );
}
/** False when the provider's own token counts contradict each other (cached > total, hit+miss != total).
 * The stored report is kept as received; only estimation is refused. */
export function usageConsistent(u: UsageEvidence) {
  const T = u.inputTokens,
    H = u.cacheHitInputTokens,
    M = u.cacheMissInputTokens;
  if (T !== null && ((H !== null && H > T) || (M !== null && M > T))) return false;
  if (T !== null && H !== null && M !== null && H + M !== T) return false;
  return true;
}
/** Token cost in micro units; null when counts are contradictory or the needed total/split or rate is missing.
 * A missing total or cache split is never derived from the other numbers. Rounds up per call. */
export function estimateMicro(u: UsageEvidence, t: PriceTable): bigint | null {
  if (
    u.source !== 'provider_response' ||
    u.partial ||
    u.outputTokens === null ||
    u.inputTokens === null ||
    !usageConsistent(u)
  )
    return null;
  const r = t.perMillion,
    per = (n: number, rate: string) => (BigInt(n) * micro(rate) + 999_999n) / 1_000_000n;
  let input: bigint;
  // Split pricing needs the reported total and both parts (already checked: hit+miss = total).
  if (
    u.cacheHitInputTokens !== null &&
    u.cacheMissInputTokens !== null &&
    r.cacheHitInput !== null &&
    r.cacheMissInput !== null
  )
    input =
      per(u.cacheHitInputTokens, r.cacheHitInput) + per(u.cacheMissInputTokens, r.cacheMissInput);
  // Single-rate pricing: a table without a cache distinction, or a report stating zero cached tokens.
  else if (
    r.input !== null &&
    ((r.cacheHitInput === null && r.cacheMissInput === null) || u.cacheHitInputTokens === 0)
  )
    input = per(u.inputTokens, r.input);
  else return null;
  return input + per(u.outputTokens, r.output);
}

type Row = { run_id: string; layer: Layer; body: string; digest: string; recorded_at: string };
export type RecordResult = { status: 'recorded' | 'duplicate' | 'conflict' | 'kept' };
/** Canonical body: keys sorted at every level, so a re-sent receipt that only reorders keys is the same receipt (duplicate). */
const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : obj(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, canonical(v[k])])
        )
      : v;
const serialize = (v: unknown) => JSON.stringify(canonical(v));
const hash = (body: string) => createHash('sha256').update(body).digest('hex');
/** Stored row is evidence only if the body parses, has the layer's exact shape and still matches the digest written with it. */
function readStored(layer: Layer, body: string, stored: string): Record<string, unknown> | null {
  if (hash(body) !== stored) return null;
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    return null;
  }
  return validLayer(layer, v) ? (v as Record<string, unknown>) : null;
}
class UsageSettlementStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'usage-settlement-v1', () =>
      db.exec(`CREATE TABLE IF NOT EXISTS usage_settlement_receipts(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,run_id TEXT NOT NULL,layer TEXT NOT NULL,
  body TEXT NOT NULL,digest TEXT NOT NULL,recorded_at TEXT NOT NULL,PRIMARY KEY(user_id,run_id,layer));
 CREATE TABLE IF NOT EXISTS usage_settlement_conflicts(
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,run_id TEXT NOT NULL,layer TEXT NOT NULL,
  digest TEXT NOT NULL,recorded_at TEXT NOT NULL,PRIMARY KEY(user_id,run_id,layer,digest));`)
    );
  }
  private run(owner: string, runId: string) {
    return this.db
      .prepare("SELECT id,created FROM work_items WHERE user_id=? AND kind='run' AND id=?")
      .get(owner, runId) as { id: string; created: string } | undefined;
  }
  private layer(owner: string, runId: string, layer: Layer) {
    const r = this.db
      .prepare(
        'SELECT body,digest FROM usage_settlement_receipts WHERE user_id=? AND run_id=? AND layer=?'
      )
      .get(owner, runId, layer) as { body: string; digest: string } | undefined;
    return r ? readStored(layer, r.body, r.digest) : undefined;
  }
  /** Append-only per layer: same body is idempotent, a different body is kept as a conflict and never overwrites. */
  private write(
    owner: string,
    runId: string,
    layer: Layer,
    body: unknown,
    now: number,
    check?: (run: { id: string; created: string }) => void,
    ifAbsent = false
  ): RecordResult {
    if (!validLayer(layer, body)) throw new Error('USAGE_RECEIPT_INVALID');
    const text = serialize(body),
      d = hash(text),
      at = new Date(now).toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const run = this.run(owner, runId);
      if (!run) throw new Error('NOT_FOUND');
      check?.(run);
      const old = this.db
        .prepare(
          'SELECT digest FROM usage_settlement_receipts WHERE user_id=? AND run_id=? AND layer=?'
        )
        .get(owner, runId, layer) as { digest: string } | undefined;
      let status: RecordResult['status'] = 'recorded';
      if (!old)
        this.db
          .prepare('INSERT INTO usage_settlement_receipts VALUES(?,?,?,?,?,?)')
          .run(owner, runId, layer, text, d, at);
      else if (old.digest === d) status = 'duplicate';
      else if (ifAbsent)
        status = 'kept'; // failure-path fallback never contests an earlier record
      else {
        this.db
          .prepare('INSERT OR IGNORE INTO usage_settlement_conflicts VALUES(?,?,?,?,?)')
          .run(owner, runId, layer, d, at);
        status = 'conflict';
      }
      this.db.exec('COMMIT');
      return { status };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  recordUsage(
    owner: string,
    runId: string,
    usage: UsageEvidence | undefined,
    now = Date.now(),
    ifAbsent = false
  ) {
    // A missing adapter report is recorded as "not reported", never as zero tokens.
    const body = usage ?? {
      source: 'not_reported',
      provider: 'unknown',
      model: 'unknown',
      inputTokens: null,
      outputTokens: null,
      cacheHitInputTokens: null,
      cacheMissInputTokens: null,
      partial: false,
    };
    return this.write(
      owner,
      runId,
      'usage',
      body,
      now,
      run => {
        if (Date.parse(run.created) > now) throw new Error('USAGE_RECEIPT_INVALID');
      },
      ifAbsent
    );
  }
  recordProviderCost(
    owner: string,
    runId: string,
    cost: ProviderCost,
    now = Date.now(),
    ifAbsent = false
  ) {
    return this.write(owner, runId, 'provider', cost, now, undefined, ifAbsent);
  }
  /** Uses the price table in force when the call was created; a newer table never re-prices an older call. */
  recordEstimate(owner: string, runId: string, table: unknown, now = Date.now()) {
    if (!validPriceTable(table)) throw new Error('PRICE_TABLE_INVALID');
    const run = this.run(owner, runId);
    if (!run) throw new Error('NOT_FOUND');
    const created = Date.parse(run.created);
    if (
      created < Date.parse(table.effectiveFrom) ||
      (table.effectiveTo !== null && created >= Date.parse(table.effectiveTo))
    )
      throw new Error('PRICE_TABLE_NOT_EFFECTIVE');
    const usage = this.layer(owner, runId, 'usage') as UsageEvidence | null | undefined;
    if (!usage || usage.provider !== table.provider || usage.model !== table.model)
      throw new Error('USAGE_NOT_ESTIMABLE');
    const m = estimateMicro(usage, table);
    if (m === null) throw new Error('USAGE_NOT_ESTIMABLE');
    return this.write(
      owner,
      runId,
      'estimate',
      {
        currency: table.currency,
        amount: fromMicro(m),
        priceVersion: table.version,
        priceSource: table.source,
        effectiveFrom: table.effectiveFrom,
      },
      now
    );
  }
  /** KRW conversion needs a named rate observed no later than now; KRW amounts need no rate but still record the basis. */
  recordConversion(
    owner: string,
    runId: string,
    basis: 'provider' | 'estimate',
    fx: FxRate | null,
    now = Date.now()
  ) {
    const base = this.layer(owner, runId, basis) as
      { currency: string; amount: string } | null | undefined;
    if (!base) throw new Error('CONVERSION_BASIS_MISSING');
    let rate: FxRate;
    if (base.currency === 'KRW') {
      if (fx) throw new Error('FX_RATE_INVALID');
      rate = {
        from: 'KRW',
        to: 'KRW',
        rate: '1',
        source: 'same-currency',
        observedAt: new Date(now).toISOString(),
      };
    } else {
      if (
        !obj(fx) ||
        !exact(fx, ['from', 'to', 'rate', 'source', 'observedAt']) ||
        fx.from !== base.currency ||
        fx.to !== 'KRW' ||
        !DECIMAL.test(String(fx.rate)) ||
        micro(fx.rate) === 0n ||
        !text(fx.source, 300) ||
        !iso(fx.observedAt) ||
        Date.parse(fx.observedAt) > now
      )
        throw new Error('FX_RATE_INVALID');
      rate = fx;
    }
    const won = (micro(base.amount) * micro(rate.rate) + SCALE * SCALE - 1n) / (SCALE * SCALE);
    if (won > 1_000_000_000n) throw new Error('USAGE_RECEIPT_INVALID');
    return this.write(
      owner,
      runId,
      'conversion',
      {
        basis,
        from: base.currency,
        amount: base.amount,
        rate: rate.rate,
        rateSource: rate.source,
        rateObservedAt: rate.observedAt,
        amountWon: Number(won),
      },
      now
    );
  }
  recordSettlement(owner: string, runId: string, s: Settlement, now = Date.now()) {
    if (obj(s) && iso(s.verifiedAt) && Date.parse(s.verifiedAt) > now)
      throw new Error('USAGE_RECEIPT_INVALID');
    return this.write(owner, runId, 'settlement', s, now);
  }

  /** Own-account month summary. Each layer is totalled separately; nothing missing is counted as zero. */
  summary(owner: string, period: string) {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(period) || period === '9999-12')
      throw new Error('INVALID_BUDGET_QUERY');
    const startMs = Date.parse(period + '-01T00:00:00.000Z') - 9 * 3600_000,
      month = budgetMonth(startMs);
    const runs = this.db
      .prepare(
        "SELECT id FROM work_items WHERE user_id=? AND kind='run' AND created>=? AND created<?"
      )
      .all(owner, month.start, month.end) as { id: string }[];
    const ids = new Set(runs.map(r => r.id));
    const rows = (
      this.db
        .prepare(
          'SELECT run_id,layer,body,digest,recorded_at FROM usage_settlement_receipts WHERE user_id=?'
        )
        .all(owner) as Row[]
    ).filter(r => ids.has(r.run_id));
    const conflicts = (
      this.db
        .prepare('SELECT run_id,layer FROM usage_settlement_conflicts WHERE user_id=?')
        .all(owner) as { run_id: string; layer: Layer }[]
    ).filter(r => ids.has(r.run_id));
    const per = new Map<string, Partial<Record<Layer, Record<string, unknown>>>>();
    let invalid = 0;
    for (const r of rows) {
      const v = layers.includes(r.layer) ? readStored(r.layer, r.body, r.digest) : null;
      if (!v) {
        invalid++;
        continue;
      }
      per.set(r.run_id, { ...per.get(r.run_id), [r.layer]: v });
    }
    const sum = (layer: 'provider' | 'estimate') => {
      const m = new Map<string, bigint>();
      for (const v of per.values()) {
        const x = v[layer];
        if (x)
          m.set(String(x.currency), (m.get(String(x.currency)) ?? 0n) + micro(String(x.amount)));
      }
      return [...m].sort().map(([currency, amount]) => ({ currency, amount: fromMicro(amount) }));
    };
    const count = (layer: Layer) => [...per.values()].filter(v => v[layer]).length;
    const usageReported = [...per.values()].filter(
      v => v.usage?.source === 'provider_response'
    ).length;
    const wonSum = (layer: 'conversion' | 'settlement') =>
      [...per.values()].reduce((a, v) => a + (v[layer] ? Number(v[layer]!.amountWon) : 0), 0);
    const conflictRuns = new Set(conflicts.map(c => c.run_id)).size,
      settled = count('settlement');
    // Verified only when every call of the month carries an invoice-referenced settlement and nothing conflicts.
    const settlementVerified =
      runs.length > 0 && settled === runs.length && conflictRuns === 0 && invalid === 0;
    return {
      period,
      timeZone: 'Asia/Seoul' as const,
      calls: runs.length,
      usage: { providerReported: usageReported, notReported: runs.length - usageReported },
      providerReported: { calls: count('provider'), byCurrency: sum('provider') },
      estimated: {
        calls: count('estimate'),
        byCurrency: sum('estimate'),
        priceVersions: [
          ...new Set(
            [...per.values()].map(v => v.estimate?.priceVersion).filter(Boolean) as string[]
          ),
        ].sort(),
      },
      convertedWon: {
        calls: count('conversion'),
        amountWon: wonSum('conversion'),
        complete: runs.length > 0 && count('conversion') === runs.length,
      },
      settledWon: { calls: settled, amountWon: wonSum('settlement'), complete: settlementVerified },
      conflicts: { records: conflicts.length, calls: conflictRuns },
      invalidRecords: invalid,
      actualCostWon: settlementVerified ? wonSum('settlement') : null,
      settlementVerified,
      // A Cora-side limit never proves the provider will stop charging; no provider cap evidence source exists.
      providerChargeCapVerified: false as const,
      creditsLedger: 'separate' as const,
    };
  }
  /** Own run detail without prompts or responses. */
  detail(owner: string, runId: string) {
    if (!this.run(owner, runId)) throw new Error('NOT_FOUND');
    const out: Partial<Record<Layer, unknown>> = {};
    for (const l of layers) {
      const v = this.layer(owner, runId, l);
      if (v !== undefined) out[l] = v ?? 'invalid';
    }
    const conflicts = (
      this.db
        .prepare('SELECT layer FROM usage_settlement_conflicts WHERE user_id=? AND run_id=?')
        .all(owner, runId) as { layer: Layer }[]
    ).map(r => r.layer);
    return { runId, layers: out, conflicts };
  }
}
export function usageSettlement(s: CoraStore) {
  return s.module('usage-settlement', db => new UsageSettlementStore(db));
}
/** Call right after an adapter response, outside any open store transaction.
 * Python llmgw responses carry no usage, so they are recorded as "not reported". Never throws. */
export function recordRunUsage(
  s: CoraStore,
  owner: string,
  runId: string | undefined,
  result: unknown,
  now = Date.now(),
  ifAbsent = false
) {
  if (!runId) return;
  const usage =
    obj(result) && validLayer('usage', result.usage) ? (result.usage as UsageEvidence) : undefined;
  // Only a provider-stated currency+amount is a provider cost; a bare numeric `cost` is never given a currency.
  const cost =
    obj(result) && validLayer('provider', result.providerCost)
      ? (result.providerCost as ProviderCost)
      : undefined;
  try {
    const m = usageSettlement(s);
    m.recordUsage(owner, runId, usage, now, ifAbsent);
    if (cost) m.recordProviderCost(owner, runId, cost, now, ifAbsent);
  } catch {
    /* Evidence recording never turns a response into a failure or a retry. */
  }
}
/** Failure path (reject, timeout, unusable answer, later validation error): keeps any usage the failed response carried,
 * otherwise records "not reported"; an earlier success record of the same run is kept unchanged. */
/** Wraps one adapter call for one reserved run: usage is recorded as soon as the adapter answers,
 * before any later content validation can fail; an adapter failure records its own evidence. */
export function usageBoundCall<P extends unknown[], R>(
  s: CoraStore,
  owner: string,
  runId: string,
  call: (...args: P) => Promise<R>
) {
  return async (...args: P): Promise<R> => {
    let result: R;
    try {
      result = await call(...args);
    } catch (e) {
      recordRunFailureUsage(s, owner, runId, e);
      throw e;
    }
    recordRunUsage(s, owner, runId, result);
    return result;
  };
}
export function recordRunFailureUsage(
  s: CoraStore,
  owner: string,
  runId: string | undefined,
  error: unknown,
  now = Date.now()
) {
  recordRunUsage(s, owner, runId, generationReceipt(error) ?? {}, now, true);
}
export const settlementNote =
  '공급사 보고 사용량·보고액·단가표 추정액·원화 환산액·확인된 정산액을 따로 기록합니다. 원화 예약액과 Cora 크레딧은 별도 장부이며, 자체 예약 한도는 공급사 청구 상한을 증명하지 않습니다.';
