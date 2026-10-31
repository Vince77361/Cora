import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { outline, sampleBrief, ideasFor } from '@/features/card-editor/utils/model';

// The barrier is before construction: this also exercises the WAL transition,
// rather than preparing connections serially and testing only later writes.
// 시작하면 소프트 삭제 열(deleted_at)이 더해지므로, 원래 열만 비교한다.
const PROJECT_COLUMNS = 'SELECT id,user_id,body,version,created,updated FROM projects';
function worker(file: string, afterOpen = '') {
  const code = `const {CoraStore}=require(process.env.FIXTURE_STORE);process.stdout.write('READY\\n');process.stdin.once('data',()=>{try{const s=new CoraStore(process.env.FIXTURE_DB);${afterOpen}s.close();process.stdout.write('OPENED\\n');process.stdin.destroy();}catch(e){process.stderr.write(e.message);process.exitCode=1;process.stdin.destroy();}});`;
  const child = spawn(
    process.execPath,
    ['--import', join(process.cwd(), 'node_modules/tsx/dist/loader.mjs'), '--eval', code],
    {
      env: {
        ...process.env,
        FIXTURE_STORE: join(process.cwd(), 'lib/db/store.ts'),
        FIXTURE_DB: file,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  let stdout = '',
    stderr = '',
    readyResolve: () => void,
    readyReject: (e: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  child.stdout.on('data', b => {
    stdout += b;
    if (stdout.includes('READY\n')) readyResolve();
  });
  child.stderr.on('data', b => (stderr += b));
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', e => {
      readyReject(e);
      reject(e);
    });
    child.on('close', status => {
      if (status === 0 && stdout.includes('OPENED\n')) resolve();
      else {
        const e = new Error('synthetic startup failed: ' + stderr);
        readyReject(e);
        reject(e);
      }
    });
  });
  void ready.catch(() => {});
  void done.catch(() => {});
  return { child, ready, done };
}
async function cleanup(workers: ReturnType<typeof worker>[]) {
  workers.forEach(w => {
    if (w.child.exitCode === null) w.child.kill();
  });
  await Promise.allSettled(workers.map(w => w.done));
}
function legacy(file: string) {
  const d = new DatabaseSync(file);
  d.exec(
    'CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,hash TEXT NOT NULL);CREATE TABLE projects(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),body TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL)'
  );
  d.prepare('INSERT INTO users VALUES(?,?,?,?)').run(
    'owner',
    'owner@synthetic.test',
    'synthetic-salt',
    'synthetic-hash'
  );
  d.prepare('INSERT INTO projects VALUES(?,?,?,?,?,?)').run(
    'old-project',
    'owner',
    JSON.stringify(outline(sampleBrief, ideasFor(sampleBrief)[0])),
    7,
    'old-created',
    'old-updated'
  );
  return d;
}
test(
  'startup waits for a released exclusive legacy lock before entering WAL mode',
  { timeout: 15000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cora-startup-lock-')),
      file = join(dir, 'synthetic.sqlite'),
      d = legacy(file),
      w = worker(file);
    let timer: ReturnType<typeof setTimeout> | undefined,
      locked = false;
    try {
      d.exec('BEGIN EXCLUSIVE');
      locked = true;
      await w.ready;
      w.child.stdin!.end('go');
      timer = setTimeout(() => {
        d.exec('COMMIT');
        locked = false;
      }, 350);
      await w.done;
      const s = new CoraStore(file);
      try {
        assert.equal(s.get('owner', 'old-project')?.version, 7);
      } finally {
        s.close();
      }
      const check = new DatabaseSync(file);
      try {
        assert.equal(
          (check.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode,
          'wal'
        );
        assert.equal(
          (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string })
            .integrity_check,
          'ok'
        );
      } finally {
        check.close();
      }
    } finally {
      if (timer) clearTimeout(timer);
      if (locked) d.exec('ROLLBACK');
      d.close();
      await cleanup([w]);
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  'three simultaneous fresh starts reconcile schema once and preserve all committed writes',
  { timeout: 20000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cora-startup-fresh-'));
    try {
      for (let round = 0; round < 3; round++) {
        const file = join(dir, 'synthetic-' + round + '.sqlite'),
          workers = [0, 1, 2].map(i =>
            worker(file, `s.signup('worker-${i}@synthetic.test','synthetic-password');`)
          );
        try {
          await Promise.all(workers.map(w => w.ready));
          workers.forEach(w => w.child.stdin!.end('go'));
          await Promise.all(workers.map(w => w.done));
          const d = new DatabaseSync(file);
          try {
            assert.equal((d.prepare('SELECT count(*) n FROM users').get() as { n: number }).n, 3);
            assert.equal(
              (d.prepare('PRAGMA integrity_check').get() as { integrity_check: string })
                .integrity_check,
              'ok'
            );
            assert.equal(d.prepare('PRAGMA foreign_key_check').all().length, 0);
            assert.equal(
              (d.prepare('SELECT count(*) n FROM cora_schema_steps').get() as { n: number }).n,
              (
                d.prepare('SELECT count(DISTINCT id) n FROM cora_schema_steps').get() as {
                  n: number;
                }
              ).n
            );
          } finally {
            d.close();
          }
        } finally {
          await cleanup(workers);
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
test(
  'three simultaneous legacy migrations preserve project version, body and owner',
  { timeout: 15000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cora-startup-legacy-')),
      file = join(dir, 'synthetic.sqlite'),
      d = legacy(file),
      before = d.prepare(PROJECT_COLUMNS).get();
    d.close();
    const workers = [0, 1, 2].map(() => worker(file));
    try {
      await Promise.all(workers.map(w => w.ready));
      workers.forEach(w => w.child.stdin!.end('go'));
      await Promise.all(workers.map(w => w.done));
      const check = new DatabaseSync(file);
      try {
        assert.deepEqual(check.prepare(PROJECT_COLUMNS).get(), before);
        assert.equal((check.prepare('SELECT count(*) n FROM users').get() as { n: number }).n, 1);
        assert.equal(
          (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string })
            .integrity_check,
          'ok'
        );
        assert.equal(check.prepare('PRAGMA foreign_key_check').all().length, 0);
      } finally {
        check.close();
      }
    } finally {
      await cleanup(workers);
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
test('a corrupt database is rejected without replacing its bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-startup-corrupt-')),
    file = join(dir, 'synthetic.sqlite'),
    bytes = Buffer.from('synthetic invalid database');
  writeFileSync(file, bytes);
  try {
    assert.throws(() => new CoraStore(file), /not a database/);
    assert.deepEqual(readFileSync(file), bytes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test(
  'an unreleased lock fails within the configured wait and a later start preserves the data',
  { timeout: 20000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cora-startup-bounded-')),
      file = join(dir, 'synthetic.sqlite'),
      d = legacy(file),
      before = d.prepare('SELECT * FROM projects').get(),
      w = worker(file);
    let locked = false;
    try {
      d.exec('BEGIN EXCLUSIVE');
      locked = true;
      await w.ready;
      const started = performance.now();
      w.child.stdin!.end('go');
      await assert.rejects(w.done, /database is locked/);
      assert.ok(performance.now() - started >= 4500, 'the configured wait must run before failure');
      assert.deepEqual(d.prepare('SELECT * FROM projects').get(), before);
      d.exec('COMMIT');
      locked = false;
      const s = new CoraStore(file);
      try {
        assert.equal(s.get('owner', 'old-project')?.version, 7);
      } finally {
        s.close();
      }
    } finally {
      if (locked) d.exec('ROLLBACK');
      d.close();
      await cleanup([w]);
      rmSync(dir, { recursive: true, force: true });
    }
  }
);
