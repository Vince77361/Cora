import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { runMigrations } from '@/lib/db/migrate';

function dirWith(files: Record<string, string>) {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-mig-'));
  for (const [name, sql] of Object.entries(files)) writeFileSync(path.join(dir, name), sql);
  return dir;
}

test('번호 순서대로 한 번씩만 적용하고 적용 기록을 남긴다', () => {
  const dir = dirWith({
    '002_add.sql': 'ALTER TABLE t ADD COLUMN extra TEXT;',
    '001_init.sql': 'CREATE TABLE t(id TEXT PRIMARY KEY);',
    'README.md': '무시',
  });
  const db = new DatabaseSync(':memory:');
  assert.deepEqual(runMigrations(db, dir).applied, ['001_init', '002_add']);
  assert.deepEqual(runMigrations(db, dir).applied, []);
  const rows = db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
    version: string;
  }[];
  assert.deepEqual(
    rows.map(r => r.version),
    ['001_init', '002_add']
  );
  db.prepare('INSERT INTO t(id,extra) VALUES (?,?)').run('a', 'b');
});

test('중간 파일이 실패하면 그 파일만 되돌리고 던진다(앞 파일은 남는다)', () => {
  const dir = dirWith({
    '001_ok.sql': 'CREATE TABLE a(id TEXT);',
    '002_bad.sql': 'CREATE TABLE b(id TEXT); INSERT INTO nope VALUES (1);',
    '003_later.sql': 'CREATE TABLE c(id TEXT);',
  });
  const db = new DatabaseSync(':memory:');
  assert.throws(() => runMigrations(db, dir));
  const tables = (
    db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
  ).map(r => r.name);
  assert.ok(tables.includes('a'));
  assert.ok(!tables.includes('b'), '실패한 파일의 DDL은 되돌려진다');
  assert.ok(!tables.includes('c'), '실패 뒤 파일은 적용하지 않는다');
  const applied = (
    db.prepare('SELECT version FROM schema_migrations').all() as { version: string }[]
  ).map(r => r.version);
  assert.deepEqual(applied, ['001_ok']);
});

test('같은 번호가 둘이거나 번호가 없는 sql 파일은 거부한다', () => {
  const db = new DatabaseSync(':memory:');
  assert.throws(
    () => runMigrations(db, dirWith({ '001_a.sql': 'SELECT 1;', '001_b.sql': 'SELECT 1;' })),
    /번호/
  );
  assert.throws(() => runMigrations(db, dirWith({ 'init.sql': 'SELECT 1;' })), /이름/);
});
