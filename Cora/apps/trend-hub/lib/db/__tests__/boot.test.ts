import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { bootDatabase } from '@/lib/db/boot';
import { migrationsDir, runMigrations } from '@/lib/db/migrate';

const RENDERS = `CREATE TABLE cora_video_docs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT,title TEXT NOT NULL,template_id TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL,updated TEXT NOT NULL,handoff TEXT);
CREATE TABLE cora_video_doc_renders(id TEXT PRIMARY KEY,doc_id TEXT NOT NULL REFERENCES cora_video_docs(id) ON DELETE CASCADE,user_id TEXT NOT NULL,version INTEGER NOT NULL,kind TEXT NOT NULL,seconds REAL NOT NULL,dir TEXT NOT NULL,bytes INTEGER NOT NULL,created TEXT NOT NULL);`;

/** 옛 모양 데이터 폴더: 번호 기록(schema_migrations) 없이 users가 있는 studio.sqlite. */
function legacyFolder(o: { renderDirExists?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-boot-'));
  const first = mkdtempSync(path.join(tmpdir(), 'cora-boot-001-'));
  writeFileSync(
    path.join(first, '001_core.sql'),
    readFileSync(path.join(migrationsDir(), '001_core.sql'))
  );
  const db = new DatabaseSync(path.join(dir, 'studio.sqlite'));
  runMigrations(db, first);
  db.exec('DROP TABLE schema_migrations');
  db.exec(RENDERS);
  db.prepare("INSERT INTO users VALUES ('u1','a@b.co','s','h')").run();
  const render = path.join(dir, 'u1', 'video', 'r1');
  if (o.renderDirExists !== false) mkdirSync(render, { recursive: true });
  db.prepare(
    "INSERT INTO cora_video_docs VALUES ('d1','u1',NULL,'영상','tpl',1,'2026-10-01','2026-10-01',NULL)"
  ).run();
  db.prepare(
    "INSERT INTO cora_video_doc_renders VALUES ('r1','d1','u1',1,'mp4',1,?,1,'2026-10-01')"
  ).run(render);
  db.close();
  return dir;
}
const addBackup = (dir: string) => {
  mkdirSync(path.join(dir, 'backup-20261101'));
  writeFileSync(path.join(dir, 'backup-20261101', 'studio.sqlite'), 'copy');
};
const tables = (db: DatabaseSync) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map(
    t => t.name
  );

test('새 데이터 폴더는 번호 마이그레이션만 적용한 빈 DB로 시작한다', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-boot-new-'));
  const db = bootDatabase({ CORA_DATA_DIR: dir });
  assert.ok(tables(db).includes('schema_migrations'));
  assert.equal((db.prepare('SELECT count(*) n FROM users').get() as { n: number }).n, 0);
  db.close();
});

test('옛 DB인데 backup-* 폴더가 없으면 먼저 스스로 백업(확인서 포함)을 만든 뒤 옮긴다', () => {
  const dir = legacyFolder();
  const db = bootDatabase({ CORA_DATA_DIR: dir });
  db.close();
  const backups = readdirSync(dir).filter(n => /^backup-\d{8}$/.test(n));
  assert.equal(backups.length, 1);
  assert.ok(existsSync(path.join(dir, backups[0], 'studio.sqlite')));
  assert.ok(existsSync(path.join(dir, backups[0], 'manifest.json')));
  assert.ok(existsSync(path.join(dir, 'studio.sqlite.legacy')));
  // 백업 사본은 옛 구조 그대로다(옮기기 전에 찍었다).
  const snap = new DatabaseSync(path.join(dir, backups[0], 'studio.sqlite'));
  assert.equal(
    snap.prepare("SELECT 1 FROM sqlite_master WHERE name='schema_migrations'").get(),
    undefined
  );
  snap.close();
});

test('옛 DB는 백업이 있으면 새 DB로 옮기고 옛 파일은 .legacy로 남긴다', () => {
  const dir = legacyFolder();
  addBackup(dir);
  const db = bootDatabase({ CORA_DATA_DIR: dir });
  assert.ok(tables(db).includes('schema_migrations'));
  assert.equal((db.prepare('SELECT email FROM users').get() as { email: string }).email, 'a@b.co');
  assert.equal(
    (db.prepare('SELECT count(*) n FROM cora_video_doc_renders').get() as { n: number }).n,
    1
  );
  db.close();
  assert.ok(existsSync(path.join(dir, 'studio.sqlite.legacy')));
  // 두 번째 시작은 옮기지 않고 그대로 연다.
  bootDatabase({ CORA_DATA_DIR: dir }).close();
});

test('검증이 실패하면 새 DB를 지우고 옛 DB를 그대로 둔 채 시작을 멈춘다', () => {
  const dir = legacyFolder({ renderDirExists: false });
  addBackup(dir);
  const before = readFileSync(path.join(dir, 'studio.sqlite'));
  assert.throws(() => bootDatabase({ CORA_DATA_DIR: dir }), /렌더 폴더가 없습니다/);
  assert.deepEqual(readFileSync(path.join(dir, 'studio.sqlite')), before);
  assert.equal(existsSync(path.join(dir, 'studio.sqlite.new')), false);
});

test('옛 DB의 아직 합치지 않은 WAL도 .legacy 옆에 그대로 남긴다', () => {
  const dir = legacyFolder();
  addBackup(dir);
  const file = path.join(dir, 'studio.sqlite');
  const writer = new DatabaseSync(file);
  writer.exec('PRAGMA journal_mode=WAL');
  writer.prepare("INSERT INTO users VALUES ('u2','late@b.co','s','h')").run();
  assert.ok(existsSync(file + '-wal'), '시험 준비: WAL이 남아 있어야 한다');
  const db = bootDatabase({ CORA_DATA_DIR: dir });
  assert.equal((db.prepare('SELECT count(*) n FROM users').get() as { n: number }).n, 2);
  db.close();
  assert.ok(existsSync(file + '.legacy-wal'), '옛 파일과 함께 WAL을 보존한다');
  writer.close();
});
