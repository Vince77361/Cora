import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
const now = Date.parse('2026-10-11T09:00:00Z'),
  policy = { version: 1, currency: 'KRW', monthlyLimitWon: 1000, perCallReserveWon: 200 };
function fixture() {
  const s = new CoraStore(':memory:', { moneyBudgetPolicy: policy }),
    u = s.signup('records@fixture.test', 'synthetic-password'),
    other = s.signup('other-records@fixture.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성 예약 이력', accent: '#205b4a' });
  return { s, u, other, c };
}
const reservation = (period = '2026-10') => ({
  version: 1,
  currency: 'KRW',
  period,
  reservedWon: 200,
  monthlyLimitWon: 1000,
});
test('monthly receipt pagination reaches beyond 500 calls with complete totals and no other-account or manual items', () => {
  const { s, u, other, c } = fixture();
  try {
    for (let i = 0; i < 535; i++)
      s.addScopedItem(
        u.id,
        i % 2 ? c.id : null,
        'run',
        '예약 ' + i,
        { moneyReservation: reservation() },
        now + i
      );
    s.addScopedItem(other.id, null, 'run', '다른 계정', { moneyReservation: reservation() }, now);
    s.addScopedItem(u.id, null, 'material', '직접 작성', {}, now);
    const snapshot = () =>
      s.module(
        'snapshot',
        db => () => JSON.stringify(db.prepare('SELECT * FROM work_items').all())
      )();
    const before = snapshot();
    const ids: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const p = s.moneyBudgetRecords(u.id, { before: cursor }, now);
      assert.equal(p.period, '2026-10');
      assert.equal(p.totals.trackedCalls, 535);
      assert.equal(p.totals.reservedWon, 107000);
      assert.equal(p.reservationTotalComplete, true);
      assert.ok(p.records.length <= 30);
      ids.push(...p.records.map(r => r.id));
      cursor = p.next ?? undefined;
      pages++;
    } while (cursor);
    assert.equal(pages, 18);
    assert.equal(ids.length, 535);
    assert.equal(new Set(ids).size, 535);
    assert.equal(snapshot(), before);
    assert.equal(s.moneyBudgetRecords(other.id, {}, now).totals.trackedCalls, 1);
  } finally {
    s.close();
  }
});
test('missing and damaged reservations retain receipts, do not expose raw payloads or assume free/settled cost', () => {
  const { s, u } = fixture();
  try {
    s.addScopedItem(
      u.id,
      null,
      'run',
      '旧 호출',
      { prompt: 'private-source', apiKey: 'synthetic-secret', cost: 0 },
      now
    );
    s.addScopedItem(
      u.id,
      null,
      'run',
      '손상',
      { moneyReservation: { ...reservation(), reservedWon: false }, response: 'private-response' },
      now
    );
    const r = s.addScopedItem(
      u.id,
      null,
      'run',
      '실패',
      { moneyReservation: reservation(), state: 'failed', cost: null, token: 'synthetic-token' },
      now
    );
    const p = s.moneyBudgetRecords(u.id, {}, now);
    assert.deepEqual(
      p.records.map(x => x.status),
      ['tracked', 'invalid', 'untracked']
    );
    assert.deepEqual(p.totals, {
      reservedWon: 200,
      trackedCalls: 1,
      untrackedCalls: 1,
      invalidRecords: 1,
    });
    assert.equal(p.reservationTotalComplete, false);
    const text = JSON.stringify(p);
    for (const value of [
      'private-source',
      'synthetic-secret',
      'private-response',
      'synthetic-token',
    ])
      assert.ok(!text.includes(value));
    assert.equal(p.actualCostWon, null);
    assert.equal(p.providerChargeCapVerified, false);
    assert.equal(p.settlementVerified, false);
    s.updateItem(u.id, r.id, { moneyReservation: { reservedWon: 0 }, cost: 0 });
    assert.equal(s.moneyBudgetRecords(u.id, {}, now).records[0].reservation?.reservedWon, 200);
  } finally {
    s.close();
  }
});
test('cursor binds the existing own monthly anchor and rejects malformed, foreign, non-run and wrong-month positions', () => {
  const { s, u, other } = fixture();
  try {
    for (let i = 0; i < 31; i++)
      s.addScopedItem(u.id, null, 'run', 'October', { moneyReservation: reservation() }, now);
    const first = s.moneyBudgetRecords(u.id, {}, now),
      cursor = first.next!;
    assert.ok(cursor);
    assert.equal(s.moneyBudgetRecords(u.id, { before: cursor }, now).records.length, 1);
    assert.throws(
      () => s.moneyBudgetRecords(other.id, { before: cursor }, now),
      /INVALID_BUDGET_QUERY/
    );
    assert.throws(
      () => s.moneyBudgetRecords(u.id, { period: '2026-11', before: cursor }, now),
      /INVALID_BUDGET_QUERY/
    );
    const raw = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    for (const c of [
      { ...raw, id: 'missing' },
      { ...raw, row: -1 },
      { ...raw, v: 2 },
      { ...raw, extra: true },
      null,
      [],
    ])
      assert.throws(
        () =>
          s.moneyBudgetRecords(
            u.id,
            { before: Buffer.from(JSON.stringify(c)).toString('base64url') },
            now
          ),
        /INVALID_BUDGET_QUERY/
      );
    for (const bad of ['', '%%%', 'a'.repeat(2049)])
      assert.throws(() => s.moneyBudgetRecords(u.id, { before: bad }, now), /INVALID_BUDGET_QUERY/);
    for (const period of [
      '',
      '2026-1',
      '2026-00',
      '2026-13',
      '0000-01',
      '0099-01',
      '9999-12',
      '2026-10\n',
    ])
      assert.throws(() => s.moneyBudgetRecords(u.id, { period }, now), /INVALID_BUDGET_QUERY/);
    assert.equal(s.moneyBudgetRecords(u.id, {}, now).records.length, 30);
    assert.equal(s.generationCount(u.id, now), 31);
  } finally {
    s.close();
  }
});
test('explicit historical month uses Seoul boundaries and original amounts, without treating current policy as a historical limit', () => {
  const { s, u } = fixture();
  try {
    const last = Date.parse('2026-10-31T14:59:59.999Z'),
      next = last + 1;
    s.reserveGeneration(u.id, null, 'October', {}, last);
    s.reserveGeneration(u.id, null, 'November', {}, next);
    const old = s.moneyBudgetRecords(u.id, { period: '2026-10' }, next),
      current = s.moneyBudgetRecords(u.id, {}, next);
    assert.equal(old.records.length, 1);
    assert.equal(old.records[0].title, 'October');
    assert.equal(old.records[0].reservation?.period, '2026-10');
    assert.equal(current.records[0].title, 'November');
    assert.equal(current.records[0].reservation?.period, '2026-11');
    assert.equal(old.totals.reservedWon, 200);
    assert.equal(current.totals.reservedWon, 200);
    assert.ok(!('remainingReservationWon' in old));
    assert.ok(!('blocked' in old));
    assert.deepEqual(s.moneyBudgetRecords(u.id, { period: '2026-09' }, next).totals, {
      reservedWon: 0,
      trackedCalls: 0,
      untrackedCalls: 0,
      invalidRecords: 0,
    });
  } finally {
    s.close();
  }
});
test('new receipts inserted between pages do not duplicate or skip the older anchor sequence', () => {
  const { s, u } = fixture();
  try {
    const ids = [];
    for (let i = 0; i < 32; i++)
      ids.push(
        s.addScopedItem(
          u.id,
          null,
          'run',
          'original ' + i,
          { moneyReservation: reservation() },
          now + i
        ).id
      );
    const p = s.moneyBudgetRecords(u.id, {}, now);
    s.addScopedItem(u.id, null, 'run', 'new', { moneyReservation: reservation() }, now + 100);
    const second = s.moneyBudgetRecords(u.id, { before: p.next! }, now);
    assert.deepEqual(
      second.records.map(r => r.id),
      ids.slice(0, 2).reverse()
    );
    assert.equal(second.next, null);
    assert.equal(second.totals.trackedCalls, 33);
    assert.equal(new Set([...p.records, ...second.records].map(r => r.id)).size, 32);
  } finally {
    s.close();
  }
});
test('primitive/array/broken run bodies fail closed in both reservation enforcement and receipt diagnostics', () => {
  const { s, u } = fixture();
  try {
    const r = s.reserveGeneration(u.id, null, 'damaged', {}, now);
    for (const value of ['null', 'false', '12', '[]', '"text"', '{broken']) {
      s.module(
        'raw',
        db => (body: string) =>
          db.prepare('UPDATE work_items SET data=? WHERE id=?').run(body, r.id)
      )(value);
      assert.equal(s.moneyBudget(u.id, now).invalidRecords, 1);
      assert.equal(s.moneyBudgetRecords(u.id, {}, now).records[0].status, 'invalid');
      assert.throws(
        () => s.reserveGeneration(u.id, null, 'blocked', {}, now),
        /BUDGET_RECORD_INVALID/
      );
    }
    assert.equal(s.generationCount(u.id, now), 1);
  } finally {
    s.close();
  }
});
