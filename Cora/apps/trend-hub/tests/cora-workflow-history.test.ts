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
import { workflowHistory } from '../lib/cora/workflow-history';
function setup(file = ':memory:', empty = false) {
  const s = new CoraStore(file),
    u = s.signup('workflow@synthetic.test', 'synthetic-password'),
    e = s.signup('editor@synthetic.test', 'synthetic-password'),
    other = s.signup('other@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성 통합', accent: '#205b4a' }),
    c2 = s.clients.save(u.id, { name: '다른 고객사', accent: '#205b4a' }),
    db = s.module('fixture-db', d => d),
    now = Date.now();
  if (empty) return { s, u, e, other, c, c2, db, now, p: null };
  const p = new PreparationStore(db),
    strategy = new StrategyStore(db),
    chat = new StrategyChatStore(db),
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
        cost: i === 0 ? 0 : null,
      },
      now
    );
    p.finish(u.id, r.id, 'succeeded', 'PRIVATE_ERROR', r.data, now);
  }
  const t = chat.start(u.id, c.id, 'PRIVATE_CHAT_KEY', 'PRIVATE_MESSAGE', 0, 1, 0);
  chat.finish(
    u.id,
    c.id,
    t.id,
    'succeeded',
    { reply: 'PRIVATE_REPLY', questions: [], changes: [] },
    null
  );
  for (const kind of ['profile', 'memory'] as const) {
    const r = brand.start(u.id, c.id, {
      requestKey: 'PRIVATE_BRAND_' + kind,
      kind,
      method: kind === 'memory' ? 'human' : 'ai',
      profileVersion: 0,
      brandVersion: 1,
      sources: [
        {
          id: 'PRIVATE_SOURCE',
          title: 'PRIVATE_TITLE',
          text: 'PRIVATE_TEXT',
          url: '',
          kind: 'knowledge',
        },
      ],
    });
    brand.update(u.id, c.id, {
      ...r,
      status: 'succeeded',
      result: { summary: 'PRIVATE_SUMMARY', questions: [], changes: [] },
    });
  }
  strategy.reserve(u.id, c.id, 'PRIVATE_STRATEGY_KEY');
  strategy.finish(u.id, c.id, 'PRIVATE_STRATEGY_KEY', 'succeeded');
  s.addScopedItem(u.id, c.id, 'run', 'PRIVATE_RESERVED_TITLE', {
    strategyRequest: 'PRIVATE_STRATEGY_KEY',
  });
  // Associated chat/review reservations are not duplicate account-strategy rows.
  for (const key of ['chat:PRIVATE_CHAT_KEY', 'review:PRIVATE_BRAND_profile']) {
    strategy.reserve(u.id, c.id, key);
    strategy.finish(u.id, c.id, key, 'succeeded');
  }
  const fixed = new Date(now).toISOString();
  for (const table of [
    'preparation_runs',
    'strategy_chat_turns',
    'brand_reviews',
    'strategy_calls',
  ])
    db.prepare('UPDATE ' + table + ' SET created=?').run(fixed);
  return { s, u, e, other, c, c2, db, now, p };
}
test('seven workflow kinds share one bounded view, retain zero/unknown costs and manual review decisions', () => {
  const f = setup();
  try {
    const v = workflowHistory(f.s, f.u.id, f.c.id, {}, f.now);
    assert.equal(v.runs.length, 7);
    assert.equal(v.counts.all, 7);
    assert.equal(v.counts.succeeded, 7);
    assert.deepEqual(
      new Set(v.runs.map(r => r.kind)),
      new Set([
        'chat',
        'strategy',
        'brand_profile',
        'brand_memory',
        'proposal',
        'batch',
        'revision',
      ])
    );
    assert.equal(v.runs.find(r => r.kind === 'proposal')?.cost, 0);
    assert.equal(v.runs.find(r => r.kind === 'batch')?.cost, null);
    assert.equal(v.runs.find(r => r.kind === 'brand_memory')?.method, 'human');
    assert.equal(v.runs.find(r => r.kind === 'chat')?.decision, '사람 검토 대기');
    assert.equal(JSON.stringify(v).includes('PRIVATE_'), false);
    assert.equal(v.runs.filter(r => r.productionRunId).length, 3);
  } finally {
    f.s.close();
  }
});
test('expired running and interrupted dialogue stay uncertain without changing the original stored state', () => {
  const f = setup();
  try {
    const r = f.p!.reserve(f.u.id, f.c.id, 'old', 'batch', {}, f.now - 600001);
    f.db.prepare("UPDATE strategy_chat_turns SET status='failed',error_code='INTERRUPTED'").run();
    const v = workflowHistory(f.s, f.u.id, f.c.id, { state: 'unknown' }, f.now);
    assert.equal(v.runs.length, 2);
    assert.equal(v.runs.find(x => x.id === r.id)?.storedState, 'running');
    assert.equal(v.runs.find(x => x.kind === 'chat')?.storedState, 'failed');
    assert.equal(f.p!.runById(f.u.id, f.c.id, r.id)?.state, 'running');
    assert.equal(
      (f.db.prepare('SELECT status FROM strategy_chat_turns').get() as { status: string }).status,
      'failed'
    );
  } finally {
    f.s.close();
  }
});
test('shared editor gets only scoped production records; private filters and revoked grants reveal none', () => {
  const f = setup();
  try {
    const m = f.s.team.invite(f.u.id, f.e.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.e.id, m.id, true, m.version);
    const v = workflowHistory(f.s, f.e.id, f.c.id, {}, f.now);
    assert.equal(v.privateAccess, false);
    assert.equal(v.runs.length, 3);
    assert.equal(v.counts.all, 3);
    assert.equal(workflowHistory(f.s, f.e.id, f.c.id, { kind: 'chat' }, f.now).counts.all, 0);
    assert.equal(JSON.stringify(v).includes('PRIVATE_'), false);
    assert.throws(() => workflowHistory(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.throws(() => workflowHistory(f.s, f.e.id, f.c2.id), /NOT_FOUND/);
    f.s.team.remove(f.u.id, m.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => workflowHistory(f.s, f.e.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('mixed cursor preserves tied timestamps and older pages despite a newer insert', () => {
  const f = setup();
  try {
    for (let i = 0; i < 64; i++) {
      const r = f.p!.reserve(f.u.id, f.c.id, 'bulk' + i, 'batch', {}, f.now);
      f.p!.finish(f.u.id, r.id, 'failed', '', {}, f.now);
    }
    const first = workflowHistory(f.s, f.u.id, f.c.id, {}, f.now);
    assert.equal(first.runs.length, 20);
    assert.ok(first.next);
    const added = f.p!.reserve(f.u.id, f.c.id, 'newer', 'batch', {}, f.now + 1);
    let page = first;
    const ids = first.runs.map(x => x.key),
      recordIds = first.runs.map(x => x.id);
    while (page.next) {
      page = workflowHistory(f.s, f.u.id, f.c.id, { before: page.next }, f.now);
      ids.push(...page.runs.map(x => x.key));
      recordIds.push(...page.runs.map(x => x.id));
    }
    assert.equal(ids.length, 71);
    assert.equal(new Set(ids).size, 71);
    assert.equal(recordIds.includes(added.id), false);
    assert.throws(
      () => workflowHistory(f.s, f.u.id, f.c.id, { before: first.next!, kind: 'batch' }),
      /INVALID_FILTER/
    );
    assert.throws(
      () => workflowHistory(f.s, f.u.id, f.c2.id, { before: first.next! }),
      /INVALID_FILTER/
    );
  } finally {
    f.s.close();
  }
});
test('kind and state counts are scoped and remain independent of page cursor and chosen state', () => {
  const f = setup();
  try {
    const r = f.p!.reserve(f.u.id, f.c.id, 'fail', 'batch', {}, f.now);
    f.p!.finish(f.u.id, r.id, 'failed', '', {}, f.now);
    f.p!.reserve(f.u.id, f.c2.id, 'other', 'batch', {}, f.now);
    const v = workflowHistory(f.s, f.u.id, f.c.id, { kind: 'batch', state: 'failed' }, f.now);
    assert.equal(v.runs.length, 1);
    assert.deepEqual(v.counts, { all: 2, running: 0, succeeded: 1, failed: 1, unknown: 0 });
    assert.equal(
      workflowHistory(f.s, f.u.id, f.c.id, { kind: 'proposal', state: 'failed' }, f.now).runs
        .length,
      0
    );
  } finally {
    f.s.close();
  }
});
test('read-only history neither creates missing module tables nor writes state when modules exist', () => {
  for (const empty of [true, false]) {
    const f = setup(':memory:', empty);
    try {
      const before = f.db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
        changes = (f.db.prepare('SELECT total_changes() n').get() as { n: number }).n;
      workflowHistory(f.s, f.u.id, f.c.id, {}, f.now);
      workflowHistory(f.s, f.u.id, f.c.id, {}, f.now + 1000000);
      assert.deepEqual(
        f.db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
        before
      );
      assert.equal((f.db.prepare('SELECT total_changes() n').get() as { n: number }).n, changes);
      if (empty) assert.equal(workflowHistory(f.s, f.u.id, f.c.id).runs.length, 0);
    } finally {
      f.s.close();
    }
  }
});
test('malformed filters and cursor content fail closed without fetching private rows', () => {
  const f = setup();
  try {
    for (const input of [
      { kind: '' },
      { state: '' },
      { kind: 'video' },
      { state: 'stale' },
      { before: 'abc' },
      { before: 'a'.repeat(1601) },
      {
        before: Buffer.from(
          JSON.stringify({
            v: 1,
            actor: f.u.id,
            client: f.c.id,
            kind: '',
            state: '',
            created: new Date(f.now).toISOString(),
            source: 'chat',
            seq: -1,
          })
        ).toString('base64url'),
      },
    ])
      assert.throws(() => workflowHistory(f.s, f.u.id, f.c.id, input), /INVALID_FILTER/);
    assert.equal(workflowHistory(f.s, f.u.id, f.c.id, {}, f.now).counts.all, 7);
  } finally {
    f.s.close();
  }
});
test('disk reopen keeps the same workflow view and does not manufacture finished timestamps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-workflow-')),
    file = join(dir, 'synthetic.sqlite'),
    f = setup(file);
  try {
    const before = workflowHistory(f.s, f.u.id, f.c.id, {}, f.now);
    f.s.close();
    const s = new CoraStore(file);
    try {
      assert.deepEqual(workflowHistory(s, f.u.id, f.c.id, {}, f.now), before);
      assert.equal(before.runs.find(r => r.kind === 'chat')?.finishedAt, null);
    } finally {
      s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
