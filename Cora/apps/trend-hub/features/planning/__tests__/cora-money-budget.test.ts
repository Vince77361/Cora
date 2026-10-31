import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { CoraStore } from '@/lib/db/store';
import { parseMoneyBudgetPolicy, budgetMonth } from '@/lib/ai/money-budget';
import { preparationModules, prepareBatch } from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
const policy = { version: 1, currency: 'KRW', monthlyLimitWon: 500, perCallReserveWon: 200 };
function setup(file = ':memory:', value: unknown = policy) {
  const s = new CoraStore(file, { moneyBudgetPolicy: value }),
    u = s.signup('money@fixture.test', 'synthetic-password'),
    other = s.signup('other@fixture.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성 비용', accent: '#205b4a' });
  return { s, u, other, c };
}
test('policy requires explicit integer won and fails closed without inventing a rate or free call', () => {
  assert.equal(parseMoneyBudgetPolicy(undefined), null);
  assert.deepEqual(parseMoneyBudgetPolicy(JSON.stringify(policy)), policy);
  for (const p of [
    'bad',
    false,
    [],
    { ...policy, currency: 'USD' },
    { ...policy, monthlyLimitWon: NaN },
    { ...policy, perCallReserveWon: 0 },
    { ...policy, perCallReserveWon: 0.5 },
    { ...policy, monthlyLimitWon: 1_000_000_001 },
    { ...policy, fxRate: 1 },
  ])
    assert.throws(() => parseMoneyBudgetPolicy(p), /BUDGET_POLICY_INVALID/);
  const f = setup(':memory:', 'bad');
  try {
    assert.equal(f.s.moneyBudget(f.u.id).blocked, 'BUDGET_POLICY_INVALID');
    assert.throws(
      () => f.s.reserveGeneration(f.u.id, null, 'blocked', {}),
      /BUDGET_POLICY_INVALID/
    );
    assert.equal(f.s.generationCount(f.u.id), 0);
  } finally {
    f.s.close();
  }
});
test('monthly reservation is shared across client scopes and fails before writing; other owner remains independent', () => {
  const f = setup();
  try {
    f.s.reserveGeneration(f.u.id, f.c.id, 'first', { moneyReservation: { reservedWon: 0 } });
    f.s.reserveGeneration(f.u.id, null, 'second', {});
    assert.throws(() => f.s.reserveGeneration(f.u.id, null, 'third', {}), /BUDGET_LIMIT/);
    assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 400);
    assert.equal(f.s.moneyBudget(f.u.id).remainingReservationWon, 100);
    assert.equal(f.s.generationCount(f.u.id), 2);
    f.s.reserveGeneration(f.other.id, null, 'own', {});
    assert.equal(f.s.moneyBudget(f.other.id).reservedWon, 200);
    assert.throws(() => f.s.reserveGeneration(f.other.id, f.c.id, 'foreign', {}), /NOT_FOUND/);
    const count = f.s.module('tables', db =>
      Number((db.prepare('SELECT COUNT(*) n FROM sqlite_master').get() as { n: number }).n)
    );
    for (let i = 0; i < 3; i++) f.s.moneyBudget(f.u.id);
    assert.equal(
      f.s.module('tables', db =>
        Number((db.prepare('SELECT COUNT(*) n FROM sqlite_master').get() as { n: number }).n)
      ),
      count
    );
    assert.equal(f.s.moneyBudget(f.u.id).actualCostWon, null);
    assert.equal(f.s.moneyBudget(f.u.id).providerChargeCapVerified, false);
  } finally {
    f.s.close();
  }
});
test('legacy single-card/ad/lab call logging cannot bypass an enabled money reservation', () => {
  const f = setup(':memory:', { ...policy, monthlyLimitWon: 300 });
  try {
    const r = f.s.addItem(f.u.id, 'run', 'legacy AI', { moneyReservation: { reservedWon: 0 } });
    assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 200);
    assert.equal(f.s.moneyBudget(f.u.id).untrackedCalls, 0);
    assert.throws(() => f.s.addItem(f.u.id, 'run', 'another AI', {}), /BUDGET_LIMIT/);
    assert.equal(f.s.items(f.u.id).length, 1);
    assert.equal((r.data.moneyReservation as { reservedWon: number }).reservedWon, 200);
    f.s.addItem(f.u.id, 'material', 'manual', {});
    assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 200);
  } finally {
    f.s.close();
  }
});
test('failed/stopped/zero/null responses and ordinary updates cannot release or forge the immutable reservation', () => {
  const f = setup();
  try {
    const r = f.s.reserveGeneration(f.u.id, null, 'first', {}),
      before = f.s.item(f.u.id, r.id)!.data.moneyReservation;
    for (const data of [
      { state: 'failed', cost: null },
      { state: 'unknown', cost: 0, moneyReservation: null },
      { state: 'succeeded', cost: 1, moneyReservation: { ...policy, reservedWon: 1 } },
    ]) {
      f.s.updateItem(f.u.id, r.id, data);
      assert.deepEqual(f.s.item(f.u.id, r.id)!.data.moneyReservation, before);
      assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 200);
    }
    f.s.updateItem(f.other.id, r.id, {});
    assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 200);
    assert.throws(() => f.s.removeItem(f.u.id, r.id), /RUN_RECORD_PROTECTED/);
  } finally {
    f.s.close();
  }
});
test('Seoul month boundary keeps historical reservation and starts a new monthly window without deleting calls', () => {
  const f = setup();
  try {
    const last = Date.parse('2026-10-31T14:59:59.999Z'),
      next = last + 1;
    assert.equal(budgetMonth(last).period, '2026-10');
    assert.equal(budgetMonth(next).period, '2026-11');
    f.s.reserveGeneration(f.u.id, null, 'october', {}, last);
    f.s.reserveGeneration(f.u.id, null, 'november', {}, next);
    assert.equal(f.s.moneyBudget(f.u.id, last).reservedWon, 200);
    assert.equal(f.s.moneyBudget(f.u.id, next).reservedWon, 200);
    assert.equal(f.s.generationCount(f.u.id, next), 2);
  } finally {
    f.s.close();
  }
});
test('enabling a policy with untracked history or corrupt reservation refuses new calls; reduced limit cannot erase history', () => {
  const opts = { ...policy },
    f = setup(':memory:', opts);
  try {
    const r = f.s.reserveGeneration(f.u.id, null, 'old', {});
    opts.monthlyLimitWon = 100;
    assert.equal(f.s.moneyBudget(f.u.id).reservedWon, 200);
    assert.throws(() => f.s.reserveGeneration(f.u.id, null, 'reduced', {}), /BUDGET_LIMIT/);
    opts.monthlyLimitWon = 500;
    f.s.module('corrupt', db =>
      db
        .prepare('UPDATE work_items SET data=? WHERE id=?')
        .run(
          JSON.stringify({ moneyReservation: { version: 1, currency: 'USD', reservedWon: 1 } }),
          r.id
        )
    );
    assert.equal(f.s.moneyBudget(f.u.id).invalidRecords, 1);
    assert.throws(
      () => f.s.reserveGeneration(f.u.id, null, 'corrupt', {}),
      /BUDGET_RECORD_INVALID/
    );
  } finally {
    f.s.close();
  }
  const dir = mkdtempSync(join(tmpdir(), 'money-legacy-')),
    file = join(dir, 'fixture.sqlite'),
    old = setup(file, null),
    owner = old.u.id;
  old.s.reserveGeneration(owner, null, 'unpriced', {});
  old.s.close();
  const s = new CoraStore(file, { moneyBudgetPolicy: policy });
  try {
    assert.equal(s.moneyBudget(owner).untrackedCalls, 1);
    assert.throws(() => s.reserveGeneration(owner, null, 'blocked', {}), /BUDGET_UNTRACKED_CALLS/);
    assert.equal(s.generationCount(owner), 1);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('rejected budget rolls back preparation claim before provider; disabling budget preserves the old call-count contract', async () => {
  const f = setup(':memory:', { ...policy, monthlyLimitWon: 0 });
  try {
    const p = preparationModules(f.s).p;
    p.saveProfile(
      f.u.id,
      f.c.id,
      { ...defaults, material: '합성 브랜드의 확인된 교육 자료입니다.' },
      0,
      Date.now()
    );
    let called = 0;
    await assert.rejects(
      prepareBatch(f.s, f.u.id, f.c.id, 'money-blocked', {
        generate: async () => {
          called++;
          throw new Error('unexpected');
        },
      }),
      /BUDGET_LIMIT/
    );
    assert.equal(called, 0);
    assert.equal(p.runs(f.u.id, f.c.id).length, 0);
    assert.equal(f.s.generationCount(f.u.id), 0);
  } finally {
    f.s.close();
  }
  const old = setup(':memory:', null);
  try {
    for (let i = 0; i < 10; i++) old.s.reserveGeneration(old.u.id, null, 'legacy', {});
    assert.equal(old.s.moneyBudget(old.u.id).enabled, false);
    assert.equal(old.s.moneyBudget(old.u.id).remainingReservationWon, null);
    assert.throws(() => old.s.reserveGeneration(old.u.id, null, 'daily', {}), /CALL_LIMIT/);
  } finally {
    old.s.close();
  }
});
test('three SQLite processes cannot oversubscribe the same monthly money reservation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-money-')),
    file = join(dir, 'synthetic.sqlite'),
    f = setup(file),
    owner = f.u.id;
  f.s.close();
  const code = `const {CoraStore}=require(process.env.FIXTURE_STORE);process.stdout.write('READY\\n');process.stdin.once('data',()=>{const s=new CoraStore(process.env.FIXTURE_DB,{moneyBudgetPolicy:${JSON.stringify(policy)}});let accepted=0,rejected=0;for(let i=0;i<3;i++){try{s.reserveGeneration(process.env.FIXTURE_OWNER,null,'synthetic',{});accepted++;}catch(e){if(e.message!=='BUDGET_LIMIT')throw e;rejected++;}}s.close();process.stdout.write(JSON.stringify({accepted,rejected})+'\\n');process.stdin.destroy();});`;
  const workers: {
    child: ReturnType<typeof spawn>;
    ready: Promise<void>;
    done: Promise<{ accepted: number; rejected: number }>;
  }[] = [];
  try {
    for (let i = 0; i < 3; i++) {
      const child = spawn(
        process.execPath,
        ['--import', join(process.cwd(), 'node_modules/tsx/dist/loader.mjs'), '--eval', code],
        {
          env: {
            ...process.env,
            FIXTURE_STORE: join(process.cwd(), 'lib/db/store.ts'),
            FIXTURE_DB: file,
            FIXTURE_OWNER: owner,
          },
          stdio: ['pipe', 'pipe', 'pipe'],
        }
      );
      let stdout = '',
        stderr = '';
      let readyResolve!: () => void;
      const ready = new Promise<void>(r => (readyResolve = r));
      child.stdout.on('data', b => {
        stdout += b;
        if (stdout.includes('READY\n')) readyResolve();
      });
      child.stderr.on('data', b => (stderr += b));
      const done = new Promise<{ accepted: number; rejected: number }>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', status => {
          if (status !== 0) {
            readyResolve();
            reject(new Error(stderr));
          } else {
            try {
              resolve(JSON.parse(stdout.trim().split('\n').at(-1)!));
            } catch (e) {
              reject(e);
            }
          }
        });
      });
      void done.catch(() => {});
      workers.push({ child, ready, done });
    }
    await Promise.all(workers.map(w => w.ready));
    workers.forEach(w => w.child.stdin!.end('go'));
    const out = await Promise.all(workers.map(w => w.done));
    assert.equal(
      out.reduce((n, r) => n + r.accepted, 0),
      2
    );
    assert.equal(
      out.reduce((n, r) => n + r.rejected, 0),
      7
    );
    const s = new CoraStore(file, { moneyBudgetPolicy: policy });
    try {
      assert.equal(s.moneyBudget(owner).reservedWon, 400);
      assert.equal(s.generationCount(owner), 2);
    } finally {
      s.close();
    }
  } finally {
    workers.forEach(w => {
      if (w.child.exitCode === null) w.child.kill();
    });
    await Promise.allSettled(workers.map(w => w.done));
    rmSync(dir, { recursive: true, force: true });
  }
});
