import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

/** 번호 붙은 SQL 파일(001_이름.sql)을 순서대로 한 번씩만 적용한다. 중간에 실패하면 그 파일만 되돌리고 던진다. */
export function runMigrations(db: DatabaseSync, dir: string): { applied: string[] } {
  const files = readdirSync(dir)
    .filter(f => f.endsWith('.sql'))
    .sort();
  const seen = new Set<string>();
  for (const f of files) {
    const m = /^(\d{3,})_[\w-]+\.sql$/.exec(f);
    if (!m) throw new Error(`마이그레이션 파일 이름은 001_이름.sql 모양이어야 합니다: ${f}`);
    if (seen.has(m[1])) throw new Error(`마이그레이션 번호가 겹칩니다: ${m[1]}`);
    seen.add(m[1]);
  }
  db.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)'
  );
  const applied: string[] = [];
  for (const f of files) {
    const version = f.replace(/\.sql$/, '');
    const sql = readFileSync(path.join(dir, f), 'utf8');
    db.exec('BEGIN IMMEDIATE');
    try {
      // 잠근 뒤에 확인한다: 동시에 시작한 다른 프로세스가 먼저 적용했을 수 있다.
      const done = db.prepare('SELECT 1 FROM schema_migrations WHERE version=?').get(version);
      if (!done) {
        db.exec(sql);
        db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)').run(
          version,
          new Date().toISOString()
        );
        applied.push(version);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
  return { applied };
}

/** 앱이 쓰는 마이그레이션 폴더(lib/db/migrations). */
export const migrationsDir = () => path.join(process.cwd(), 'lib', 'db', 'migrations');
