import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import {
  preparationModules,
  prepareBatch,
  preparationState,
} from '../lib/cora/preparation-service';
import { defaults } from '../lib/cora/preparation-model';
import { operationsStatus } from '../lib/cora/operations-status';
import { executionHistory } from '../lib/cora/executions';
const day = 86400000;
function fixture() {
  const s = new CoraStore(':memory:'),
    u = s.signup('owner@operations.test', 'synthetic-password'),
    other = s.signup('other@operations.test', 'synthetic-password'),
    ed = s.signup('editor@operations.test', 'synthetic-password'),
    c = s.clients.save(u.id, {
      name: '합성 운영실',
      audience: '실무자',
      goal: '자료',
      voice: '담백',
      visualRules: '여백',
      pillars: '교육',
      avoid: '성과 보장',
      accent: '#205b4a',
    }),
    p = preparationModules(s).p,
    now = Date.now();
  p.saveProfile(
    u.id,
    c.id,
    { ...defaults, material: '이것은 합성 운영실의 확인된 사실 자료입니다.' },
    0,
    now
  );
  return { s, u, other, ed, c, p, now };
}
function reserve(f: ReturnType<typeof fixture>, key: string, created: number, state = 'failed') {
  const r = f.p.reserve(f.u.id, f.c.id, key, 'batch', { prompt: 'PRIVATE_INPUT' }, created);
  if (state !== 'running') f.p.finish(f.u.id, r.id, state, 'PRIVATE_ERROR', r.data, created);
  return r;
}
test('rolling client quota counts failed/unknown reservations and predicts the slot that actually clears the limit', () => {
  const f = fixture();
  try {
    reserve(f, 'boundary', f.now - day);
    reserve(f, 'second', f.now - 7200000, 'unknown');
    reserve(f, 'third', f.now - 3600000, 'succeeded');
    reserve(f, 'last', f.now);
    let v = operationsStatus(f.s, f.u.id, f.c.id, f.now);
    assert.equal(v.clientCalls.used, 4);
    assert.equal(v.clientCalls.remaining, 0);
    assert.equal(v.clientCalls.nextSlotAt, new Date(f.now - 7200000 + day + 1).toISOString());
    v = operationsStatus(f.s, f.u.id, f.c.id, f.now - 7200000 + day);
    assert.equal(v.clientCalls.used, 3);
    assert.equal(v.clientCalls.remaining, 0);
    v = operationsStatus(f.s, f.u.id, f.c.id, f.now - 7200000 + day + 1);
    assert.equal(v.clientCalls.used, 2);
    assert.equal(v.clientCalls.remaining, 1);
    assert.equal(v.clientCalls.nextSlotAt, null);
  } finally {
    f.s.close();
  }
});
test('global quota uses all reservations, ignores other owners and non-run items, and handles more than ten', () => {
  const f = fixture();
  try {
    const db = f.s.module('s11-test-db', db => db);
    for (let i = 0; i < 12; i++) {
      const r = f.s.addScopedItem(f.u.id, f.c.id, 'run', '합성 예약', {});
      db.prepare('UPDATE work_items SET created=? WHERE id=?').run(
        new Date(f.now - day + i * 1000).toISOString(),
        r.id
      );
    }
    f.s.addItem(f.other.id, 'run', '타 소유자', {});
    f.s.addItem(f.u.id, 'material', '원문', {});
    const v = operationsStatus(f.s, f.u.id, f.c.id, f.now);
    assert.equal(v.accountCalls.used, 12);
    assert.equal(v.accountCalls.remaining, 0);
    assert.equal(v.accountCalls.nextSlotAt, new Date(f.now + 2001).toISOString());
    assert.equal(f.s.generationCount(f.u.id, f.now + 2001), 9);
  } finally {
    f.s.close();
  }
});
test('running beyond latest50 still blocks production without invoking provider', async () => {
  const f = fixture();
  try {
    reserve(f, 'active', f.now, 'running');
    for (let i = 0; i < 55; i++) reserve(f, 'old-' + i, f.now - day - 1000);
    assert.equal(
      f.p.runs(f.u.id, f.c.id).some(r => r.state === 'running'),
      false
    );
    assert.equal(f.p.activeCount(f.u.id, f.c.id), 1);
    assert.equal(preparationState(f.s, f.u.id, f.c.id, f.now).runningCount, 1);
    let calls = 0;
    await assert.rejects(
      prepareBatch(f.s, f.u.id, f.c.id, 'must-not-call', {
        now: () => f.now,
        generate: async () => {
          calls++;
          throw new Error('unexpected');
        },
      }),
      /BUSY/
    );
    assert.equal(calls, 0);
    assert.equal(f.p.run(f.u.id, f.c.id, 'must-not-call'), null);
  } finally {
    f.s.close();
  }
});
test('pure operational snapshot preserves expired running/configuration; execution read retains explicit expiry behavior', () => {
  const f = fixture();
  try {
    reserve(f, 'expired', f.now - 11 * 60000, 'running');
    f.p.saveProfile(
      f.u.id,
      f.c.id,
      { ...f.p.profile(f.u.id, f.c.id).settings, enabled: true },
      1,
      f.now
    );
    const before = f.p.profile(f.u.id, f.c.id);
    const v = operationsStatus(f.s, f.u.id, f.c.id, f.now);
    assert.equal(v.running, 1);
    assert.equal(v.automatic.configured, true);
    assert.deepEqual(f.p.profile(f.u.id, f.c.id), before);
    assert.equal(f.p.run(f.u.id, f.c.id, 'expired')?.state, 'running');
    const history = executionHistory(f.s, f.u.id, f.c.id, {}, f.now);
    assert.equal(history.operations.running, 0);
    assert.equal(history.operations.automatic.configured, false);
    assert.equal(history.operations.states.find(x => x.state === 'unknown')?.count, 1);
  } finally {
    f.s.close();
  }
});
test('operational summaries respect client access and revocation without exposing raw run content', () => {
  const f = fixture();
  try {
    reserve(f, 'private', f.now);
    assert.throws(() => operationsStatus(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    const member = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    const v = operationsStatus(f.s, f.ed.id, f.c.id, f.now);
    assert.equal(v.clientCalls.used, 1);
    assert.doesNotMatch(
      JSON.stringify(v),
      /PRIVATE_INPUT|PRIVATE_ERROR|owner@operations|other@operations/
    );
    f.s.team.remove(f.u.id, member.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => operationsStatus(f.s, f.ed.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('empty windows report available reservations but never permission to spend or a monetary budget', () => {
  const f = fixture();
  try {
    const v = operationsStatus(f.s, f.u.id, f.c.id, f.now);
    assert.equal(v.clientCalls.remaining, 3);
    assert.equal(v.accountCalls.remaining, 10);
    assert.equal(v.inventory.availableForBatch, true);
    assert.match(v.notice, /실제 청구 금액이 아닙니다/);
    assert.match(v.notice, /자동 호출하거나 게시하지 않습니다/);
  } finally {
    f.s.close();
  }
});
