import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { CoraStore } from '@/lib/db/store';
import { preparationModules, prepareBatch } from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('reservation@fixture.test', 'synthetic-password'),
    other = s.signup('other@fixture.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성 예약', accent: '#205b4a' });
  return { s, u, other, c };
}
test('common reservation commits exactly ten and rejects the next without a row', () => {
  const f = setup();
  try {
    for (let i = 0; i < 10; i++) f.s.reserveGeneration(f.u.id, f.c.id, '합성 호출', { key: i });
    assert.throws(() => f.s.reserveGeneration(f.u.id, null, '거절', {}), /CALL_LIMIT/);
    assert.equal(f.s.generationCount(f.u.id), 10);
    assert.equal(f.s.items(f.u.id).length, 10);
  } finally {
    f.s.close();
  }
});
test('run deletion cannot reset the quota, including legacy failed/unknown receipts', () => {
  const f = setup();
  try {
    for (const state of ['failed', 'unknown', 'succeeded']) {
      const r = f.s.addItem(f.u.id, 'run', 'legacy', { state, cost: null });
      assert.throws(() => f.s.removeItem(f.u.id, r.id), /RUN_RECORD_PROTECTED/);
      assert.equal(f.s.removeItem(f.other.id, r.id), false);
      assert.equal(f.s.item(f.u.id, r.id)?.data.state, state);
    }
    assert.equal(f.s.generationCount(f.u.id), 3);
  } finally {
    f.s.close();
  }
});
test('reservations share an owner budget across client scopes, but not other owners', () => {
  const f = setup();
  try {
    const c2 = f.s.clients.save(f.u.id, { name: '두번째', accent: '#205b4a' });
    for (let i = 0; i < 5; i++) f.s.reserveGeneration(f.u.id, f.c.id, 'first', {});
    for (let i = 0; i < 5; i++) f.s.reserveGeneration(f.u.id, c2.id, 'second', {});
    assert.throws(() => f.s.reserveGeneration(f.u.id, null, 'legacy', {}), /CALL_LIMIT/);
    f.s.reserveGeneration(f.other.id, null, 'other', {});
    assert.equal(f.s.generationCount(f.other.id), 1);
    assert.throws(() => f.s.reserveGeneration(f.other.id, f.c.id, 'foreign', {}), /NOT_FOUND/);
    assert.equal(f.s.generationCount(f.other.id), 1);
  } finally {
    f.s.close();
  }
});
test('client claim and common reservation roll back together; the next reservation still works', () => {
  const f = setup();
  try {
    assert.throws(
      () =>
        f.s.withClientAccess(f.u.id, f.c.id, owner => {
          f.s.reserveGeneration(owner, f.c.id, 'rollback', {});
          f.s.addScopedItem(owner, f.c.id, 'material', 'rollback asset', {});
          throw new Error('SYNTHETIC_FAILURE');
        }),
      /SYNTHETIC_FAILURE/
    );
    assert.equal(f.s.items(f.u.id).length, 0);
    f.s.reserveGeneration(f.u.id, f.c.id, 'committed', {});
    assert.equal(f.s.generationCount(f.u.id), 1);
  } finally {
    f.s.close();
  }
});
test('ordinary material deletion stays owner scoped and available', () => {
  const f = setup();
  try {
    const r = f.s.addScopedItem(f.u.id, f.c.id, 'material', 'fact', { text: 'synthetic' });
    assert.equal(f.s.removeItem(f.other.id, r.id), false);
    assert.equal(f.s.removeItem(f.u.id, r.id), true);
    assert.equal(f.s.removeItem(f.u.id, r.id), false);
    f.s.reserveGeneration(f.u.id, null, 'after deletion', {});
    assert.equal(f.s.generationCount(f.u.id), 1);
  } finally {
    f.s.close();
  }
});
test('reservation and quota use the same clock at the inclusive 24 hour boundary', () => {
  const f = setup();
  try {
    const now = Date.now() - 1000;
    for (let i = 0; i < 10; i++) f.s.reserveGeneration(f.u.id, null, 'boundary', {}, now);
    assert.throws(
      () => f.s.reserveGeneration(f.u.id, null, 'exact', {}, now + 86400000),
      /CALL_LIMIT/
    );
    const r = f.s.reserveGeneration(f.u.id, null, 'next', {}, now + 86400001);
    assert.equal(r.createdAt, new Date(now + 86400001).toISOString());
    assert.equal(f.s.generationCount(f.u.id, now + 86400001), 1);
  } finally {
    f.s.close();
  }
});
test('three independent SQLite processes cannot oversubscribe the ten reservation window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-quota-')),
    file = join(dir, 'synthetic.sqlite'),
    f = setup(file),
    owner = f.u.id;
  f.s.close();
  const code = `const {CoraStore}=require(process.env.FIXTURE_STORE);process.stdout.write('READY\\n');process.stdin.once('data',()=>{const s=new CoraStore(process.env.FIXTURE_DB);let accepted=0,rejected=0;for(let i=0;i<4;i++){try{s.reserveGeneration(process.env.FIXTURE_OWNER,null,'synthetic process',{});accepted++;}catch(e){if(e.message!=='CALL_LIMIT')throw e;rejected++;}}s.close();process.stdout.write(JSON.stringify({accepted,rejected})+'\\n');process.stdin.destroy();});`;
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
      let readyResolve: () => void;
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
            reject(new Error('fixture worker failed: ' + stderr));
            readyResolve();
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
      10
    );
    assert.equal(
      out.reduce((n, r) => n + r.rejected, 0),
      2
    );
    const s = new CoraStore(file);
    try {
      assert.equal(s.generationCount(owner), 10);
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
test('exhausted shared window rejects preparation before provider/claim and protects its ledger', async () => {
  const f = setup();
  try {
    const p = preparationModules(f.s).p;
    p.saveProfile(
      f.u.id,
      f.c.id,
      { ...defaults, material: '합성 브랜드의 확인된 교육 자료입니다.' },
      0,
      Date.now()
    );
    for (let i = 0; i < 10; i++) f.s.reserveGeneration(f.u.id, null, 'other path', {});
    let called = 0;
    await assert.rejects(
      prepareBatch(f.s, f.u.id, f.c.id, 'no-provider', {
        generate: async () => {
          called++;
          throw new Error('unexpected');
        },
      }),
      /CALL_LIMIT/
    );
    assert.equal(called, 0);
    assert.equal(p.runs(f.u.id, f.c.id).length, 0);
    assert.equal(p.items(f.u.id, f.c.id).length, 0);
    assert.equal(f.s.generationCount(f.u.id), 10);
  } finally {
    f.s.close();
  }
});

test('계정 전체 AI 호출 한도는 CORA_DAILY_AI_CALLS 로 바꾸고, 잘못된 값이면 기본 10', async () => {
  const { dailyGenerationLimit } = await import('@/lib/ai/generation-limit');
  assert.equal(dailyGenerationLimit({}), 10);
  assert.equal(dailyGenerationLimit({ CORA_DAILY_AI_CALLS: '60' }), 60);
  for (const bad of ['0', '-3', 'abc', '1.5', '5000'])
    assert.equal(dailyGenerationLimit({ CORA_DAILY_AI_CALLS: bad }), 10, bad);
});
