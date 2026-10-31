import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendBudgetPage,
  reservationRemaining,
  type BudgetResponse,
} from '../lib/cora/budget-view';
const page = (period = '2026-10', id = 'a', next: string | null = null): BudgetResponse => ({
  scope: 'own-account',
  note: '',
  budget: {
    period: '2026-10',
    timeZone: 'Asia/Seoul',
    enabled: true,
    currency: 'KRW',
    monthlyLimitWon: 1000,
    perCallReserveWon: 200,
    reservedWon: 200,
    remainingReservationWon: 800,
    trackedCalls: 1,
    untrackedCalls: 0,
    invalidRecords: 0,
    blocked: null,
    actualCostWon: null,
    settlementVerified: false,
    providerChargeCapVerified: false,
  },
  history: {
    period,
    timeZone: 'Asia/Seoul',
    records: [
      {
        id,
        clientId: null,
        title: '합성',
        createdAt: '2026-10-01',
        status: 'tracked',
        reservation: {
          version: 1,
          currency: 'KRW',
          period,
          reservedWon: 200,
          monthlyLimitWon: 1000,
        },
      },
    ],
    next,
    totals: { reservedWon: 200, trackedCalls: 1, untrackedCalls: 0, invalidRecords: 0 },
    reservationTotalComplete: true,
    actualCostWon: null,
    settlementVerified: false,
    providerChargeCapVerified: false,
  },
});
test('partial, disabled or blocked ledger never advertises remaining allowance', () => {
  const b = page().budget;
  assert.equal(reservationRemaining(b), 800);
  for (const change of [
    { enabled: false },
    { untrackedCalls: 1 },
    { invalidRecords: 1 },
    { blocked: 'BUDGET_LIMIT' },
    { blocked: 'BUDGET_POLICY_INVALID' },
  ])
    assert.equal(reservationRemaining({ ...b, ...change }), null);
  assert.equal(reservationRemaining({ ...b, remainingReservationWon: 0 }), 0);
});
test('history pagination retains newest server totals and current-month policy separately', () => {
  const previous = page('2026-09', 'a', 'cursor'),
    next = page('2026-09', 'b');
  next.history.totals.reservedWon = 600;
  const merged = appendBudgetPage(previous, next, 'cursor');
  assert.deepEqual(
    merged.history.records.map(r => r.id),
    ['a', 'b']
  );
  assert.equal(merged.history.totals.reservedWon, 600);
  assert.equal(merged.budget.period, '2026-10');
  assert.equal(merged.history.period, '2026-09');
  assert.equal(previous.history.records.length, 1);
});
test('changed month, cursor or repeated record rejects mixed pages; refresh replaces old pages', () => {
  const previous = page('2026-10', 'a', 'cursor');
  for (const [next, before] of [
    [page('2026-09', 'b'), 'cursor'],
    [page('2026-10', 'b'), 'other'],
    [page('2026-10', 'a'), 'cursor'],
  ] as const)
    assert.throws(() => appendBudgetPage(previous, next, before));
  assert.throws(() => appendBudgetPage(null, page(), 'cursor'));
  const refreshed = page('2026-09', 'new');
  assert.equal(appendBudgetPage(previous, refreshed), refreshed);
});
