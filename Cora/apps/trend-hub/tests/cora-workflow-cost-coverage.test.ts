import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CoraStore } from '../lib/cora/store';
import { PreparationStore } from '../lib/cora/preparation';
import { StrategyStore } from '../lib/cora/strategy';
import { StrategyChatStore } from '../lib/cora/strategy-chat';
import { BrandReviewStore } from '../lib/cora/brand-review';
import { workflowReceiptModule } from '../lib/cora/workflow-receipt';
import { workflowHistory } from '../lib/cora/workflow-history';
function setup(file = ':memory:', empty = false) {
  const s = new CoraStore(file),
    u = s.signup('owner@coverage.test', 'synthetic-password'),
    e = s.signup('editor@coverage.test', 'synthetic-password'),
    other = s.signup('other@coverage.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성 비용', accent: '#205b4a' }),
    c2 = s.clients.save(u.id, { name: '다른 고객사', accent: '#205b4a' }),
    db = s.module('fixture-db', d => d),
    now = Date.now();
  if (empty) return { s, u, e, other, c, c2, db, now, p: null, chat: null, manual: null };
  const p = new PreparationStore(db),
    strategy = new StrategyStore(db),
    chatStore = new StrategyChatStore(db),
    brand = new BrandReviewStore(db);
  for (const [i, kind] of ['proposal', 'batch', 'revision'].entries()) {
    const r = p.reserve(
      u.id,
      c.id,
      'PRIVATE_KEY_' + i,
      kind === 'revision' ? 'revision' : 'batch',
      {
        campaignProposal: kind === 'proposal',
        prompt: 'PRIVATE_PROMPT',
        provider: 'fixture',
        model: 'fixture',
        cost: i === 0 ? 0 : i === 1 ? 0.02 : null,
      },
      now
    );
    p.finish(u.id, r.id, i === 2 ? 'failed' : 'succeeded', 'PRIVATE_ERROR', r.data, now);
  }
  const chat = chatStore.start(u.id, c.id, 'PRIVATE_CHAT_KEY', 'PRIVATE_MESSAGE', 0, 1, 0);
  chatStore.finish(u.id, c.id, chat.id, 'failed', null, 'INTERRUPTED');
  let manual!: string;
  for (const kind of ['profile', 'memory'] as const) {
    const r = brand.start(u.id, c.id, {
      requestKey: 'PRIVATE_' + kind,
      kind,
      method: kind === 'memory' ? 'human' : 'ai',
      profileVersion: 0,
      brandVersion: 1,
      sources: [],
    });
    brand.update(u.id, c.id, {
      ...r,
      status: 'succeeded',
      result: { summary: 'PRIVATE_SUMMARY', questions: [], changes: [] },
    });
    if (kind === 'memory') manual = r.id;
  }
  strategy.reserve(u.id, c.id, 'PRIVATE_DIRECTION');
  strategy.finish(u.id, c.id, 'PRIVATE_DIRECTION', 'succeeded');
  s.addScopedItem(u.id, c.id, 'run', 'PRIVATE_TITLE', { strategyRequest: 'PRIVATE_DIRECTION' });
  strategy.reserve(u.id, c.id, 'chat:PRIVATE_CHAT_KEY'); // Unassociated reservation must not count twice.
  return { s, u, e, other, c, c2, db, now, p, chat, manual };
}
const coverage = (f: ReturnType<typeof setup>, input: Parameters<typeof workflowHistory>[3] = {}) =>
  workflowHistory(f.s, f.u.id, f.c.id, input, f.now).costCoverage;
test('all seven kinds distinguish human work, positive, zero and unknown costs without summing money', () => {
  const f = setup();
  try {
    const v = coverage(f);
    assert.deepEqual(v.counts, {
      matchedRuns: 7,
      manualRuns: 1,
      aiRuns: 6,
      recordedCosts: 2,
      zeroCostRecords: 1,
      unknownCosts: 4,
      unresolvedUnknownCosts: 2,
    });
    assert.equal(v.byKind.length, 7);
    assert.equal(v.byKind.find(x => x.kind === 'brand_memory')?.unknownCosts, 0);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_/);
    assert.equal(Object.keys(v).includes('totalCost'), false);
  } finally {
    f.s.close();
  }
});
test('coverage matches BOTH kind and effective state, retains failed and interrupted unknown cost checks', () => {
  const f = setup();
  try {
    const v = coverage(f, { state: 'unknown' });
    assert.equal(v.counts.matchedRuns, 1);
    assert.equal(v.counts.unresolvedUnknownCosts, 1);
    assert.equal(v.byKind[0].kind, 'chat');
    assert.equal(coverage(f, { kind: 'revision', state: 'failed' }).counts.unknownCosts, 1);
    assert.equal(coverage(f, { kind: 'batch', state: 'failed' }).counts.matchedRuns, 0);
    const history = workflowHistory(f.s, f.u.id, f.c.id, { kind: 'batch', state: 'failed' }, f.now);
    assert.equal(history.counts.all, 1);
    assert.equal(history.costCoverage.counts.matchedRuns, 0);
  } finally {
    f.s.close();
  }
});
test('whole-filter coverage is independent of page size and cursor; subsequent reads see new records', () => {
  const f = setup();
  try {
    for (let i = 0; i < 47; i++) {
      const r = f.p!.reserve(f.u.id, f.c.id, 'bulk' + i, 'batch', { cost: 0 }, f.now - 1000);
      f.p!.finish(f.u.id, r.id, 'failed', '', r.data, f.now);
    }
    const first = workflowHistory(f.s, f.u.id, f.c.id, {}, f.now);
    assert.equal(first.runs.length, 20);
    assert.equal(first.costCoverage.counts.matchedRuns, 54);
    assert.equal(first.costCoverage.counts.zeroCostRecords, 48);
    assert.ok(first.next);
    const second = workflowHistory(f.s, f.u.id, f.c.id, { before: first.next! }, f.now);
    assert.deepEqual(second.costCoverage, first.costCoverage);
    f.p!.reserve(f.u.id, f.c.id, 'new', 'batch', {}, f.now);
    assert.equal(coverage(f).counts.matchedRuns, 55);
    assert.equal(coverage(f).counts.unknownCosts, 5);
  } finally {
    f.s.close();
  }
});
test('stored receipts count zero once, null remains unknown, and manual or wrong-scope receipts are excluded', () => {
  const f = setup();
  try {
    const receipt = workflowReceiptModule(f.s);
    receipt.record(
      f.u.id,
      f.c.id,
      'chat',
      f.chat!.id,
      { provider: 'fixture', model: 'fixture', cost: 0 },
      f.now
    );
    receipt.record(
      f.u.id,
      f.c.id,
      'chat',
      f.chat!.id,
      { provider: 'fixture', model: 'fixture', cost: 9 },
      f.now
    );
    assert.equal(coverage(f).counts.recordedCosts, 3);
    assert.equal(coverage(f).counts.unresolvedUnknownCosts, 1);
    f.db.prepare('UPDATE workflow_response_receipts SET cost=NULL').run();
    assert.equal(coverage(f).counts.recordedCosts, 2);
    assert.equal(coverage(f).counts.unresolvedUnknownCosts, 2);
    receipt.record(
      f.u.id,
      f.c2.id,
      'chat',
      f.chat!.id,
      { provider: 'fixture', model: 'fixture', cost: 1 },
      f.now
    );
    receipt.record(
      f.u.id,
      f.c.id,
      'brand_memory',
      f.manual!,
      { provider: 'fixture', model: 'fixture', cost: 1 },
      f.now
    );
    assert.equal(
      (f.db.prepare('SELECT count(*) n FROM workflow_response_receipts').get() as { n: number }).n,
      1
    );
    assert.equal(coverage(f).counts.manualRuns, 1);
  } finally {
    f.s.close();
  }
});
test('legacy text, negative and infinite cost values stay unknown, never zero or a money total', () => {
  const f = setup();
  try {
    for (const cost of ['0', -1, null, true]) {
      const r = f.p!.reserve(f.u.id, f.c.id, 'bad' + String(cost), 'batch', { cost }, f.now);
      f.p!.finish(f.u.id, r.id, 'failed', '', r.data, f.now);
    }
    const receipt = workflowReceiptModule(f.s);
    receipt.record(
      f.u.id,
      f.c.id,
      'chat',
      f.chat!.id,
      { provider: 'fixture', model: 'fixture', cost: 0 },
      f.now
    );
    f.db.prepare('UPDATE workflow_response_receipts SET cost=?').run(Infinity);
    const v = coverage(f);
    assert.equal(v.counts.matchedRuns, 11);
    assert.equal(v.counts.recordedCosts, 2);
    assert.equal(v.counts.zeroCostRecords, 1);
    assert.equal(v.counts.unknownCosts, 8);
    assert.equal(v.counts.unresolvedUnknownCosts, 6);
  } finally {
    f.s.close();
  }
});
test('shared editors see only scoped production coverage; revoked, other owner and other client fail closed', () => {
  const f = setup();
  try {
    const m = f.s.team.invite(f.u.id, f.e.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.e.id, m.id, true, m.version);
    const v = workflowHistory(f.s, f.e.id, f.c.id, {}, f.now);
    assert.equal(v.costCoverage.counts.matchedRuns, 3);
    assert.equal(v.costCoverage.counts.unknownCosts, 1);
    assert.deepEqual(
      new Set(v.costCoverage.byKind.map(x => x.kind)),
      new Set(['proposal', 'batch', 'revision'])
    );
    assert.equal(
      workflowHistory(f.s, f.e.id, f.c.id, { kind: 'chat' }, f.now).costCoverage.counts.matchedRuns,
      0
    );
    assert.throws(() => workflowHistory(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.throws(() => workflowHistory(f.s, f.e.id, f.c2.id), /NOT_FOUND/);
    f.s.team.remove(f.u.id, m.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => workflowHistory(f.s, f.e.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('empty/legacy reads cause no writes or missing-table migrations, and cold reopen preserves coverage', () => {
  for (const empty of [true, false]) {
    const f = setup(':memory:', empty);
    try {
      const before = f.db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
        writes = (f.db.prepare('SELECT total_changes() n').get() as { n: number }).n;
      coverage(f);
      coverage(f, { state: 'failed' });
      assert.deepEqual(
        f.db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
        before
      );
      assert.equal((f.db.prepare('SELECT total_changes() n').get() as { n: number }).n, writes);
      if (empty) assert.equal(coverage(f).counts.matchedRuns, 0);
    } finally {
      f.s.close();
    }
  }
  const dir = mkdtempSync(join(tmpdir(), 'cora-coverage-')),
    file = join(dir, 'db.sqlite'),
    f = setup(file);
  try {
    const before = coverage(f);
    f.s.close();
    const s = new CoraStore(file);
    try {
      assert.deepEqual(workflowHistory(s, f.u.id, f.c.id, {}, f.now).costCoverage, before);
    } finally {
      s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
