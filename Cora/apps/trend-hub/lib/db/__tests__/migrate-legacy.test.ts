import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrationsDir, runMigrations } from '@/lib/db/migrate';
import { migrateLegacy } from '@/lib/db/migrate-legacy';
import { CoraStore } from '@/lib/db/store';
import { igOf, seal, unseal } from '@/features/publishing/server';
import { ideasFor, outline, sampleBrief } from '@/features/card-editor/utils/model';

const BODY = JSON.stringify(outline(sampleBrief, ideasFor(sampleBrief)[0]));

const KEY = 'synthetic-encryption-key';
const OLD_IG = `CREATE TABLE ig_accounts(user_id TEXT NOT NULL REFERENCES users(id),ig_user_id TEXT NOT NULL,username TEXT NOT NULL,token TEXT NOT NULL,expires_at INTEGER NOT NULL,connected INTEGER NOT NULL,refreshed INTEGER NOT NULL,scopes TEXT NOT NULL DEFAULT '',PRIMARY KEY(user_id,ig_user_id));`;
const OLD_VIDEO = `CREATE TABLE cora_video_docs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT,title TEXT NOT NULL,template_id TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,handoff TEXT);
CREATE TABLE cora_video_doc_renders(id TEXT PRIMARY KEY,doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,user_id TEXT NOT NULL,version INTEGER NOT NULL,kind TEXT NOT NULL,seconds REAL NOT NULL,dir TEXT NOT NULL,bytes INTEGER NOT NULL,created TEXT NOT NULL);`;

/** 옛 모양 DB: 핵심 테이블은 마이그레이션 001만(소프트 삭제 열 없음), 기능 테이블은 옛 CREATE 문 그대로. */
function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), 'cora-legacy-'));
  const oldRoot = path.join(root, 'old'),
    newRoot = path.join(root, 'new');
  mkdirSync(oldRoot);
  mkdirSync(newRoot);
  const oldDb = new DatabaseSync(path.join(oldRoot, 'studio.sqlite'));
  const first = mkdtempSync(path.join(tmpdir(), 'cora-mig001-'));
  writeFileSync(
    path.join(first, '001_core.sql'),
    readFileSync(path.join(migrationsDir(), '001_core.sql'))
  );
  runMigrations(oldDb, first);
  oldDb.exec('DROP TABLE schema_migrations');
  oldDb.exec(OLD_IG + OLD_VIDEO);
  oldDb.exec('CREATE TABLE labs_candidates(id TEXT PRIMARY KEY, title TEXT)');
  oldDb.prepare("INSERT INTO labs_candidates VALUES ('c1','지운 기능')").run();
  oldDb.prepare("INSERT INTO users VALUES ('u1','a@b.co','s','h')").run();
  oldDb.prepare("INSERT INTO projects VALUES ('p1','u1',?,2,'2026-10-01','2026-10-02')").run(BODY);
  oldDb.prepare("INSERT INTO projects VALUES ('p2','u1',?,1,'2026-10-03','2026-10-03')").run(BODY);
  oldDb
    .prepare(
      "INSERT INTO ig_accounts VALUES ('u1','111','shop',?,?,1,1,'instagram_business_basic')"
    )
    .run(seal('long-lived-token', KEY), Date.now() + 86400000);
  const renderDir = path.join(oldRoot, 'u1', 'video', 'r1');
  mkdirSync(renderDir, { recursive: true });
  writeFileSync(path.join(renderDir, 'video.mp4'), 'fake-mp4');
  oldDb
    .prepare(
      "INSERT INTO cora_video_docs VALUES ('d1','u1',NULL,'영상','tpl',1,'2026-10-01','2026-10-01',NULL)"
    )
    .run();
  oldDb
    .prepare(
      "INSERT INTO cora_video_doc_renders VALUES ('r1','d1','u1',1,'mp4',12.5,?,8,'2026-10-01')"
    )
    .run(renderDir);
  const newDb = new DatabaseSync(path.join(newRoot, 'studio.sqlite'));
  runMigrations(newDb, migrationsDir());
  const opts = { dryRun: false, filesRoot: { old: oldRoot, new: newRoot }, secretKey: KEY };
  return { root, oldRoot, newRoot, oldDb, newDb, opts };
}
const count = (db: DatabaseSync, t: string) =>
  (db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n;

test('이전을 두 번 돌려도 행 수가 같다', () => {
  const f = fixture();
  const a = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.deepEqual(a.problems, []);
  assert.equal(a.tables.projects.old, 2);
  assert.equal(a.tables.projects.migrated, 2);
  const before = ['users', 'projects', 'ig_accounts', 'cora_video_doc_renders'].map(t =>
    count(f.newDb, t)
  );
  const b = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.deepEqual(b.problems, []);
  assert.deepEqual(
    ['users', 'projects', 'ig_accounts', 'cora_video_doc_renders'].map(t => count(f.newDb, t)),
    before
  );
  assert.equal(b.tables.projects.migrated, 0);
});

test('이전이 중간에 끊겨도 다시 돌리면 이어서 끝난다', () => {
  const f = fixture();
  let n = 0;
  assert.throws(() =>
    migrateLegacy(f.oldDb, f.newDb, {
      ...f.opts,
      onTable: () => {
        if (++n === 3) throw new Error('끊김');
      },
    })
  );
  const partial = count(f.newDb, 'projects');
  assert.ok(partial === 0 || partial === 2, '표 하나는 통째로 옮겨지거나 전혀 안 옮겨진다');
  const r = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.deepEqual(r.problems, []);
  assert.equal(count(f.newDb, 'projects'), 2);
  assert.equal(count(f.newDb, 'users'), 1);
  assert.equal(count(f.newDb, 'cora_video_doc_renders'), 1);
});

test('Instagram 토큰은 같은 키로 복호화된다', () => {
  const f = fixture();
  migrateLegacy(f.oldDb, f.newDb, f.opts);
  const row = f.newDb.prepare('SELECT token FROM ig_accounts').get() as { token: string };
  assert.equal(unseal(row.token, KEY), 'long-lived-token');
  const wrong = migrateLegacy(f.oldDb, f.newDb, { ...f.opts, secretKey: 'other-key' });
  assert.ok(
    wrong.problems.some(p => /토큰/.test(p)),
    '키가 다르면 문제로 알린다'
  );
});

test('소프트 삭제한 프로젝트는 결과 목록에 나오지 않는다', () => {
  const f = fixture();
  migrateLegacy(f.oldDb, f.newDb, f.opts);
  f.newDb.close();
  const s = new CoraStore(path.join(f.newRoot, 'studio.sqlite'));
  assert.equal(s.list('u1').length, 2);
  assert.equal(s.delete('u1', 'p2', 1), true);
  assert.deepEqual(
    s.list('u1').map(p => p.id),
    ['p1']
  );
  assert.equal(s.get('u1', 'p2'), null);
  const raw = s.module(
    'peek',
    db => () =>
      db.prepare("SELECT deleted_at FROM projects WHERE id='p2'").get() as { deleted_at: string }
  )();
  assert.match(raw.deleted_at, /^\d{4}-\d\d-\d\dT/);
  s.close();
});

test('소프트 삭제한 계정은 자동 게시 대상에 오르지 않는다', async () => {
  Object.assign(process.env, {
    CORA_SECRET_KEY: KEY,
    CORA_IG_APP_ID: '1',
    CORA_IG_APP_SECRET: 's',
    CORA_IG_REDIRECT_URI: 'https://x.test/cb',
    CORA_ORIGIN: 'https://x.test',
  });
  const f = fixture();
  migrateLegacy(f.oldDb, f.newDb, f.opts);
  f.newDb.close();
  const s = new CoraStore(path.join(f.newRoot, 'studio.sqlite'));
  const ig = igOf(s);
  assert.deepEqual(ig.connectedUsers(), ['u1']);
  assert.equal(ig.disconnect('u1', '111'), true);
  assert.deepEqual(ig.accounts('u1'), []);
  assert.deepEqual(ig.connectedUsers(), []);
  assert.equal(await ig.token('u1', '111'), null);
  const raw = s.module(
    'peek',
    db => () =>
      db.prepare('SELECT token,deleted_at FROM ig_accounts').get() as {
        token: string;
        deleted_at: string;
      }
  )();
  assert.equal(raw.token, '', '해제하면 토큰은 지워진다');
  assert.ok(raw.deleted_at);
  s.close();
});

test('옮긴 영상 문서의 렌더 파일 경로가 새 폴더에 실제로 있다', () => {
  const f = fixture();
  const r = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.deepEqual(r.problems, []);
  const row = f.newDb.prepare('SELECT dir FROM cora_video_doc_renders').get() as { dir: string };
  assert.ok(row.dir.startsWith(f.newRoot), row.dir);
  assert.ok(existsSync(path.join(row.dir, 'video.mp4')));
});

test('지우는 기능의 테이블은 옮기지 않는다', () => {
  const f = fixture();
  const r = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.equal(r.tables.labs_candidates, undefined);
  const names = (
    f.newDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
  ).map(x => x.name);
  assert.ok(!names.includes('labs_candidates'));
});

test('--dry-run은 표별 행 수만 알려 주고 아무것도 쓰지 않는다', () => {
  const f = fixture();
  const r = migrateLegacy(f.oldDb, f.newDb, { ...f.opts, dryRun: true });
  assert.equal(r.tables.projects.old, 2);
  assert.equal(r.tables.projects.migrated, 0);
  assert.equal(count(f.newDb, 'projects'), 0);
  assert.equal(existsSync(path.join(f.newRoot, 'u1')), false);
});

test('옛 DB에서 단계별로 덧붙인 열(work_items.client_id)도 값과 함께 옮긴다', () => {
  const f = fixture();
  f.oldDb.exec('ALTER TABLE work_items ADD COLUMN client_id TEXT');
  f.oldDb
    .prepare(
      "INSERT INTO work_items(id,user_id,kind,title,data,created,client_id) VALUES ('w1','u1','note','메모','{}','2026-10-01','c1')"
    )
    .run();
  const r = migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.deepEqual(r.problems, []);
  assert.equal(
    (
      f.newDb.prepare("SELECT client_id FROM work_items WHERE id='w1'").get() as {
        client_id: string;
      }
    ).client_id,
    'c1'
  );
});

test('옛 DB의 색인은 핵심 표에도 만들어진다', () => {
  const f = fixture();
  f.oldDb.exec('ALTER TABLE work_items ADD COLUMN client_id TEXT');
  f.oldDb.exec('CREATE INDEX work_items_client ON work_items(user_id,client_id)');
  migrateLegacy(f.oldDb, f.newDb, f.opts);
  assert.ok(
    f.newDb
      .prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='work_items_client'")
      .get()
  );
});
