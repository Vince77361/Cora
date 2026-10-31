import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { CoraStore } from '../lib/cora/store';
import {
  usageSettlement,
  usageFromProviderResponse,
  providerCostFromResponse,
  estimateMicro,
  usageConsistent,
  micro,
  fromMicro,
  recordRunUsage,
  type PriceTable,
  type UsageEvidence,
} from '../lib/cora/usage-settlement';
import { settlementLines } from '../lib/cora/budget-view';

const now = Date.parse('2026-10-11T09:00:00Z'),
  policy = { version: 1, currency: 'KRW', monthlyLimitWon: 1000, perCallReserveWon: 200 };
// Synthetic price table and rate: fixture values only, not real DeepSeek prices or a real exchange rate.
const table: PriceTable = {
  version: 'synthetic-2026-10',
  source: 'synthetic fixture',
  provider: 'deepseek',
  model: 'deepseek-flash',
  currency: 'USD',
  effectiveFrom: '2026-10-01T00:00:00.000Z',
  effectiveTo: null,
  perMillion: { input: '0.5', cacheHitInput: '0.1', cacheMissInput: '0.5', output: '2' },
};
const fx = {
  from: 'USD',
  to: 'KRW' as const,
  rate: '1400.5',
  source: 'synthetic fixture rate',
  observedAt: '2026-10-11T00:00:00.000Z',
};
const providerData = (
  u: Record<string, unknown> = {
    prompt_tokens: 1000,
    completion_tokens: 500,
    prompt_cache_hit_tokens: 200,
    prompt_cache_miss_tokens: 800,
  }
) => ({ model: 'deepseek-flash', usage: u });
function fixture(file = ':memory:') {
  const s = new CoraStore(file, { moneyBudgetPolicy: policy }),
    u = s.signup('settle@fixture.test', 'synthetic-password'),
    other = s.signup('settle-other@fixture.test', 'synthetic-password');
  return { s, u, other, m: usageSettlement(s) };
}

test('provider usage parsing keeps missing, negative and fractional token counts as unknown', () => {
  const u = usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash');
  assert.deepEqual(u, {
    source: 'provider_response',
    provider: 'deepseek',
    model: 'deepseek-flash',
    inputTokens: 1000,
    outputTokens: 500,
    cacheHitInputTokens: 200,
    cacheMissInputTokens: 800,
    partial: false,
  });
  const none = usageFromProviderResponse({ choices: [] }, 'deepseek', 'deepseek-flash');
  assert.equal(none.source, 'not_reported');
  assert.equal(none.inputTokens, null);
  const bad = usageFromProviderResponse(
    providerData({
      prompt_tokens: -1,
      completion_tokens: 1.5,
      prompt_tokens_details: { cached_tokens: 7 },
    }),
    'deepseek',
    'deepseek-flash'
  );
  assert.equal(bad.inputTokens, null);
  assert.equal(bad.outputTokens, null);
  assert.equal(bad.cacheHitInputTokens, 7);
  assert.equal(
    providerCostFromResponse({ cost: { amount: 0.0012, currency: 'USD' } })?.amount,
    '0.0012'
  );
  for (const c of [
    { amount: 1 },
    { amount: -1, currency: 'USD' },
    { amount: '1e3', currency: 'USD' },
    { amount: 1, currency: 'usd' },
    null,
  ])
    assert.equal(providerCostFromResponse({ cost: c }), null);
  assert.equal(fromMicro(micro('0.000001') + micro('12.5')), '12.500001');
});

test('layers stay separate from the KRW reservation, price tables are explicit and tokens round up per call', () => {
  const { s, u, m } = fixture();
  try {
    const run = s.reserveGeneration(u.id, null, '합성 호출', {}, now);
    const before = JSON.stringify(s.moneyBudget(u.id, now));
    assert.throws(() => m.recordEstimate(u.id, run.id, table, now), /USAGE_NOT_ESTIMABLE/);
    assert.equal(
      m.recordUsage(
        u.id,
        run.id,
        usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash'),
        now
      ).status,
      'recorded'
    );
    for (const bad of [
      { ...table, source: '' },
      { ...table, currency: 'usd' },
      { ...table, perMillion: { ...table.perMillion, output: '-1' } },
      { ...table, extra: 1 },
      null,
    ])
      assert.throws(() => m.recordEstimate(u.id, run.id, bad, now), /PRICE_TABLE_INVALID/);
    assert.throws(
      () => m.recordEstimate(u.id, run.id, { ...table, model: 'other-model' }, now),
      /USAGE_NOT_ESTIMABLE/
    );
    m.recordEstimate(u.id, run.id, table, now);
    // 200*0.1 + 800*0.5 + 500*2 per million = 0.00142 USD
    assert.deepEqual(m.detail(u.id, run.id).layers.estimate, {
      currency: 'USD',
      amount: '0.00142',
      priceVersion: 'synthetic-2026-10',
      priceSource: 'synthetic fixture',
      effectiveFrom: '2026-10-01T00:00:00.000Z',
    });
    m.recordConversion(u.id, run.id, 'estimate', fx, now);
    assert.equal((m.detail(u.id, run.id).layers.conversion as { amountWon: number }).amountWon, 2); // 1.98871 KRW rounded up
    const sum = m.summary(u.id, '2026-10');
    assert.equal(sum.calls, 1);
    assert.equal(sum.usage.providerReported, 1);
    assert.deepEqual(sum.estimated.byCurrency, [{ currency: 'USD', amount: '0.00142' }]);
    assert.equal(sum.providerReported.calls, 0);
    assert.equal(sum.settlementVerified, false);
    assert.equal(sum.actualCostWon, null);
    assert.equal(sum.providerChargeCapVerified, false);
    assert.equal(sum.creditsLedger, 'separate');
    assert.equal(JSON.stringify(s.moneyBudget(u.id, now)), before);
    const lines = Object.fromEntries(settlementLines(sum));
    assert.equal(lines['공급사 보고액'], '미확인');
    assert.equal(lines['확인된 정산액'], '미검증');
    assert.match(lines['원화 환산액'], /^2원/);
    assert.equal(
      estimateMicro(
        { ...(m.detail(u.id, run.id).layers.usage as UsageEvidence), partial: true },
        table
      ),
      null
    );
  } finally {
    s.close();
  }
});

test('an older call is never re-priced with a newer table and future rates are rejected', () => {
  const { s, u, m } = fixture();
  try {
    const old = s.addScopedItem(
      u.id,
      null,
      'run',
      '9월 호출',
      {},
      Date.parse('2026-09-20T00:00:00Z')
    );
    m.recordUsage(
      u.id,
      old.id,
      usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash'),
      now
    );
    assert.throws(() => m.recordEstimate(u.id, old.id, table, now), /PRICE_TABLE_NOT_EFFECTIVE/);
    assert.throws(
      () =>
        m.recordEstimate(
          u.id,
          old.id,
          {
            ...table,
            effectiveFrom: '2026-08-01T00:00:00.000Z',
            effectiveTo: '2026-09-01T00:00:00.000Z',
          },
          now
        ),
      /PRICE_TABLE_NOT_EFFECTIVE/
    );
    m.recordEstimate(
      u.id,
      old.id,
      {
        ...table,
        version: 'synthetic-2026-09',
        effectiveFrom: '2026-09-01T00:00:00.000Z',
        effectiveTo: '2026-10-01T00:00:00.000Z',
      },
      now
    );
    for (const bad of [
      { ...fx, observedAt: '2026-10-12T00:00:00.000Z' },
      { ...fx, source: '' },
      { ...fx, from: 'CNY' },
      { ...fx, rate: '0' },
      null,
    ])
      assert.throws(
        () => m.recordConversion(u.id, old.id, 'estimate', bad, now),
        /FX_RATE_INVALID/
      );
    assert.throws(
      () => m.recordConversion(u.id, old.id, 'provider', fx, now),
      /CONVERSION_BASIS_MISSING/
    );
    m.recordProviderCost(
      u.id,
      old.id,
      { currency: 'KRW', amount: '3.2', source: 'provider_response' },
      now
    );
    assert.throws(() => m.recordConversion(u.id, old.id, 'provider', fx, now), /FX_RATE_INVALID/);
    m.recordConversion(u.id, old.id, 'provider', null, now);
    assert.equal(
      (m.detail(u.id, old.id).layers.conversion as { amountWon: number; rateSource: string })
        .amountWon,
      4
    );
  } finally {
    s.close();
  }
});

test('duplicate receipts are idempotent; different amounts are kept as conflicts and block verification', () => {
  const { s, u, m } = fixture();
  try {
    const run = s.reserveGeneration(u.id, null, '중복', {}, now),
      cost = { currency: 'USD', amount: '0.0014', source: 'provider_response' as const };
    assert.equal(m.recordProviderCost(u.id, run.id, cost, now).status, 'recorded');
    assert.equal(m.recordProviderCost(u.id, run.id, cost, now + 1).status, 'duplicate');
    assert.equal(
      m.recordProviderCost(u.id, run.id, { ...cost, amount: '0.0099' }, now + 2).status,
      'conflict'
    );
    m.recordSettlement(
      u.id,
      run.id,
      { amountWon: 2, invoiceRef: 'synthetic-invoice-1', verifiedAt: '2026-10-11T08:00:00.000Z' },
      now
    );
    const sum = m.summary(u.id, '2026-10');
    assert.deepEqual(sum.providerReported.byCurrency, [{ currency: 'USD', amount: '0.0014' }]);
    assert.deepEqual(sum.conflicts, { records: 1, calls: 1 });
    assert.equal(sum.settlementVerified, false);
    assert.equal(sum.actualCostWon, null);
    assert.deepEqual(m.detail(u.id, run.id).conflicts, ['provider']);
  } finally {
    s.close();
  }
});

test('reordered keys are the same receipt; a well-formed but altered stored body is not shown as evidence', () => {
  const { s, u, m } = fixture();
  try {
    const run = s.reserveGeneration(u.id, null, '키 순서', {}, now);
    assert.equal(
      m.recordProviderCost(
        u.id,
        run.id,
        { currency: 'USD', amount: '0.0014', source: 'provider_response' },
        now
      ).status,
      'recorded'
    );
    assert.equal(
      m.recordProviderCost(
        u.id,
        run.id,
        { source: 'provider_response', amount: '0.0014', currency: 'USD' } as never,
        now + 1
      ).status,
      'duplicate'
    );
    m.recordSettlement(
      u.id,
      run.id,
      { amountWon: 2, invoiceRef: 'synthetic-invoice', verifiedAt: '2026-10-11T08:00:00.000Z' },
      now
    );
    assert.equal(m.summary(u.id, '2026-10').settlementVerified, true);
    // Valid shape, different amount, original digest kept: detail and summary both treat it as invalid.
    s.module('tamper', db =>
      db
        .prepare(
          "UPDATE usage_settlement_receipts SET body=? WHERE run_id=? AND layer='settlement'"
        )
        .run(
          JSON.stringify({
            amountWon: 0,
            invoiceRef: 'synthetic-invoice',
            verifiedAt: '2026-10-11T08:00:00.000Z',
          }),
          run.id
        )
    );
    assert.equal(m.detail(u.id, run.id).layers.settlement, 'invalid');
    const sum = m.summary(u.id, '2026-10');
    assert.equal(sum.invalidRecords, 1);
    assert.equal(sum.settlementVerified, false);
    assert.equal(sum.actualCostWon, null);
    assert.equal(
      m.recordSettlement(
        u.id,
        run.id,
        { amountWon: 2, invoiceRef: 'synthetic-invoice', verifiedAt: '2026-10-11T08:00:00.000Z' },
        now + 2
      ).status,
      'duplicate'
    );
  } finally {
    s.close();
  }
});

test('zero, missing and failed calls: zero tokens are a real zero, missing reports are never zero, reservations stay', () => {
  const { s, u, m } = fixture();
  try {
    const zero = s.reserveGeneration(u.id, null, '0 토큰', {}, now),
      missing = s.reserveGeneration(u.id, null, '미보고', {}, now),
      failed = s.reserveGeneration(u.id, null, '실패', {}, now);
    m.recordUsage(
      u.id,
      zero.id,
      usageFromProviderResponse(
        providerData({
          prompt_tokens: 0,
          completion_tokens: 0,
          prompt_cache_hit_tokens: 0,
          prompt_cache_miss_tokens: 0,
        }),
        'deepseek',
        'deepseek-flash'
      ),
      now
    );
    m.recordEstimate(u.id, zero.id, table, now);
    assert.equal((m.detail(u.id, zero.id).layers.estimate as { amount: string }).amount, '0');
    m.recordUsage(u.id, missing.id, undefined, now);
    assert.throws(
      () =>
        m.recordEstimate(
          u.id,
          missing.id,
          { ...table, provider: 'unknown', model: 'unknown' },
          now
        ),
      /USAGE_NOT_ESTIMABLE/
    );
    assert.throws(
      () =>
        m.recordUsage(
          u.id,
          missing.id,
          {
            source: 'not_reported',
            provider: 'x',
            model: 'y',
            inputTokens: 5,
            outputTokens: null,
            cacheHitInputTokens: null,
            cacheMissInputTokens: null,
            partial: false,
          },
          now
        ),
      /USAGE_RECEIPT_INVALID/
    );
    s.updateItem(u.id, failed.id, { state: 'failed', moneyReservation: { reservedWon: 0 } });
    const sum = m.summary(u.id, '2026-10');
    assert.equal(sum.calls, 3);
    assert.equal(sum.usage.providerReported, 1);
    assert.equal(sum.usage.notReported, 2);
    assert.equal(sum.convertedWon.complete, false);
    assert.equal(s.moneyBudget(u.id, now).reservedWon, 600);
  } finally {
    s.close();
  }
});

test('Seoul month boundary, ownership, non-run items and corrupted rows', () => {
  const { s, u, other, m } = fixture();
  try {
    const oct = s.addScopedItem(
        u.id,
        null,
        'run',
        '10월 끝',
        {},
        Date.parse('2026-10-31T14:59:59.999Z')
      ),
      nov = s.addScopedItem(
        u.id,
        null,
        'run',
        '11월 시작',
        {},
        Date.parse('2026-10-31T15:00:00.000Z')
      );
    const material = s.addScopedItem(u.id, null, 'material', '직접 작성', {}, now);
    const at = Date.parse('2026-11-02T00:00:00Z'),
      settle = (id: string, won: number) =>
        m.recordSettlement(
          u.id,
          id,
          { amountWon: won, invoiceRef: 'synthetic-' + id, verifiedAt: '2026-11-01T00:00:00.000Z' },
          at
        );
    settle(oct.id, 3);
    settle(nov.id, 5);
    assert.equal(m.summary(u.id, '2026-10').calls, 1);
    assert.equal(m.summary(u.id, '2026-10').actualCostWon, 3);
    assert.equal(m.summary(u.id, '2026-11').actualCostWon, 5);
    assert.equal(m.summary(u.id, '2026-11').settlementVerified, true);
    assert.equal(m.summary(u.id, '2026-11').providerChargeCapVerified, false);
    assert.throws(
      () =>
        m.recordSettlement(
          other.id,
          oct.id,
          { amountWon: 1, invoiceRef: 'x', verifiedAt: '2026-11-01T00:00:00.000Z' },
          at
        ),
      /NOT_FOUND/
    );
    assert.throws(() => m.detail(other.id, oct.id), /NOT_FOUND/);
    assert.equal(m.summary(other.id, '2026-10').calls, 0);
    assert.throws(() => m.recordUsage(u.id, material.id, undefined, at), /NOT_FOUND/);
    assert.throws(
      () =>
        m.recordSettlement(
          u.id,
          oct.id,
          { amountWon: 3, invoiceRef: 'x', verifiedAt: '2027-01-01T00:00:00.000Z' },
          at
        ),
      /USAGE_RECEIPT_INVALID/
    );
    for (const p of ['2026-1', '9999-12', '', "2026-10'"])
      assert.throws(() => m.summary(u.id, p), /INVALID_BUDGET_QUERY/);
    s.module('corrupt', db =>
      db.prepare("UPDATE usage_settlement_receipts SET body='{not json' WHERE run_id=?").run(oct.id)
    );
    const sum = m.summary(u.id, '2026-10');
    assert.equal(sum.invalidRecords, 1);
    assert.equal(sum.settledWon.calls, 0);
    assert.equal(sum.settlementVerified, false);
    assert.equal(sum.actualCostWon, null);
    assert.equal(m.detail(u.id, oct.id).layers.settlement, 'invalid');
  } finally {
    s.close();
  }
});

test('restart keeps receipts and schema; summaries carry no prompts, responses or credentials', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-settle-'));
  try {
    const file = join(dir, 'studio.sqlite');
    let f = fixture(file);
    const run = f.s.reserveGeneration(
      f.u.id,
      null,
      '재시작',
      { prompt: 'private-prompt', apiKey: 'synthetic-secret' },
      now
    );
    f.m.recordUsage(
      f.u.id,
      run.id,
      usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash'),
      now
    );
    const uid = f.u.id;
    f.s.close();
    const s = new CoraStore(file, { moneyBudgetPolicy: policy });
    try {
      const m = usageSettlement(s);
      assert.equal(m.summary(uid, '2026-10').usage.providerReported, 1);
      assert.equal(
        m.recordUsage(
          uid,
          run.id,
          usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash'),
          now + 5
        ).status,
        'duplicate'
      );
      const text = JSON.stringify([m.summary(uid, '2026-10'), m.detail(uid, run.id)]);
      for (const v of ['private-prompt', 'synthetic-secret']) assert.ok(!text.includes(v));
    } finally {
      s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two processes racing different amounts for one call leave one record and one conflict', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-settle-race-'));
  try {
    const file = join(dir, 'studio.sqlite');
    const f = fixture(file);
    const run = f.s.reserveGeneration(f.u.id, null, '동시', {}, now);
    const uid = f.u.id;
    f.s.close();
    const script = join(dir, 'race.ts');
    writeFileSync(
      script,
      `import {CoraStore} from ${JSON.stringify(join(process.cwd(), 'lib/cora/store'))};import {usageSettlement} from ${JSON.stringify(join(process.cwd(), 'lib/cora/usage-settlement'))};
const s=new CoraStore(process.argv[2],{moneyBudgetPolicy:null});const r=usageSettlement(s).recordProviderCost(process.argv[3],process.argv[4],{currency:'USD',amount:process.argv[5],source:'provider_response'},${now});process.stdout.write(r.status);s.close();`
    );
    const go = (amount: string) =>
      new Promise<string>((resolve, reject) => {
        const c = spawn(process.execPath, ['--import', 'tsx', script, file, uid, run.id, amount], {
          cwd: process.cwd(),
          env: { ...process.env, CORA_GATEWAY: 'offline' },
        });
        let out = '',
          err = '';
        c.stdout.on('data', d => (out += d));
        c.stderr.on('data', d => (err += d));
        c.on('close', code => (code === 0 ? resolve(out) : reject(new Error(err))));
      });
    const results = (await Promise.all([go('0.001'), go('0.002')])).sort();
    assert.deepEqual(results, ['conflict', 'recorded']);
    const s = new CoraStore(file, { moneyBudgetPolicy: policy });
    try {
      const sum = usageSettlement(s).summary(uid, '2026-10');
      assert.equal(sum.providerReported.calls, 1);
      assert.deepEqual(sum.conflicts, { records: 1, calls: 1 });
      assert.equal(s.moneyBudget(uid, now).reservedWon, 200);
    } finally {
      s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('call-path helper binds usage to its own run, records missing usage as not reported and never throws', () => {
  const { s, u, other, m } = fixture();
  try {
    const a = s.reserveGeneration(u.id, null, '포터블', {}, now),
      b = s.reserveGeneration(u.id, null, 'Python', {}, now);
    recordRunUsage(
      s,
      u.id,
      a.id,
      {
        text: 'x',
        provider: 'deepseek',
        model: 'deepseek-flash',
        cost: null,
        usage: usageFromProviderResponse(providerData(), 'deepseek', 'deepseek-flash'),
      },
      now
    );
    recordRunUsage(
      s,
      u.id,
      b.id,
      { text: 'x', provider: 'deepseek', model: 'deepseek-flash', cost: null },
      now
    );
    recordRunUsage(
      s,
      u.id,
      b.id,
      { usage: { source: 'provider_response', inputTokens: -5 } },
      now + 1
    ); // malformed: kept as not reported, duplicate of the first
    recordRunUsage(s, other.id, a.id, {}, now);
    recordRunUsage(s, u.id, undefined, {}, now);
    recordRunUsage(s, u.id, 'missing', {}, now);
    assert.equal((m.detail(u.id, a.id).layers.usage as UsageEvidence).inputTokens, 1000);
    assert.equal((m.detail(u.id, b.id).layers.usage as UsageEvidence).source, 'not_reported');
    assert.deepEqual(m.detail(u.id, b.id).conflicts, []);
    assert.equal(m.summary(other.id, '2026-10').calls, 0);
  } finally {
    s.close();
  }
});

test('contradictory provider token counts are kept as reported but never estimated; missing totals or splits are not derived', () => {
  const { s, u, m } = fixture();
  try {
    const ev = (x: Partial<UsageEvidence>): UsageEvidence => ({
      source: 'provider_response',
      provider: 'deepseek',
      model: 'deepseek-flash',
      inputTokens: 1000,
      outputTokens: 500,
      cacheHitInputTokens: 200,
      cacheMissInputTokens: 800,
      partial: false,
      ...x,
    });
    // Codex reproduction: total 10, hit 100, miss 100 was estimated at 201 micro units before this fix.
    const codex = ev({
      inputTokens: 10,
      outputTokens: 1,
      cacheHitInputTokens: 100,
      cacheMissInputTokens: 100,
    });
    assert.equal(usageConsistent(codex), false);
    assert.equal(estimateMicro(codex, table), null);
    for (const bad of [
      ev({ cacheHitInputTokens: 1001, cacheMissInputTokens: null }),
      ev({ cacheMissInputTokens: 1001, cacheHitInputTokens: null }),
      ev({ cacheHitInputTokens: 200, cacheMissInputTokens: 799 }),
      ev({ cacheHitInputTokens: 201, cacheMissInputTokens: 800 }),
    ]) {
      assert.equal(usageConsistent(bad), false);
      assert.equal(estimateMicro(bad, table), null);
    }
    // Boundaries that are consistent.
    for (const ok of [
      ev({}),
      ev({ cacheHitInputTokens: 1000, cacheMissInputTokens: 0 }),
      ev({ cacheHitInputTokens: 0, cacheMissInputTokens: 1000 }),
      ev({ inputTokens: 0, outputTokens: 0, cacheHitInputTokens: 0, cacheMissInputTokens: 0 }),
    ])
      assert.notEqual(estimateMicro(ok, table), null);
    assert.equal(
      estimateMicro(ev({ cacheHitInputTokens: 0, cacheMissInputTokens: null }), table),
      micro('0.0015')
    ); // zero cached stated: single input rate
    // Missing information is not derived.
    assert.equal(estimateMicro(ev({ inputTokens: null }), table), null); // split known, total missing
    assert.equal(
      estimateMicro(ev({ cacheHitInputTokens: null, cacheMissInputTokens: null }), table),
      null
    ); // cache split unknown, table distinguishes cache
    assert.equal(
      estimateMicro(ev({ cacheHitInputTokens: 200, cacheMissInputTokens: null }), table),
      null
    ); // miss not derived as total-hit
    assert.equal(
      estimateMicro(ev({ cacheHitInputTokens: null, cacheMissInputTokens: null }), {
        ...table,
        perMillion: { input: '0.5', cacheHitInput: null, cacheMissInput: null, output: '2' },
      }),
      micro('0.0015')
    ); // table without cache distinction
    // The contradictory report itself is stored unchanged; only the estimate is refused.
    const run = s.reserveGeneration(u.id, null, '모순 보고', {}, now);
    m.recordUsage(u.id, run.id, { ...codex, provider: 'deepseek', model: 'deepseek-flash' }, now);
    assert.deepEqual(m.detail(u.id, run.id).layers.usage, {
      ...codex,
      provider: 'deepseek',
      model: 'deepseek-flash',
    });
    assert.throws(() => m.recordEstimate(u.id, run.id, table, now), /USAGE_NOT_ESTIMABLE/);
    assert.equal(m.summary(u.id, '2026-10').estimated.calls, 0);
  } finally {
    s.close();
  }
});
