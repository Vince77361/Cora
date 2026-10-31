import { cpSync, existsSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { unseal } from '@/features/publishing/server';
import { isKeptTable } from './legacy-tables';

export type LegacyOptions = {
  /** true면 표별 행 수만 세고 아무것도 쓰지 않는다. */
  dryRun: boolean;
  /** 데이터 폴더(영상·사진 파일)의 옛 위치와 새 위치. 같으면 파일은 옮기지 않는다. */
  filesRoot: { old: string; new: string };
  /** Instagram 토큰을 복호화해 보는 키(CORA_SECRET_KEY). 없으면 이 검사를 건너뛴다. */
  secretKey?: string;
  /** 표 하나를 옮기기 직전에 불린다(끊김 시험용). */
  onTable?: (table: string) => void;
};
export type LegacyReport = {
  tables: Record<string, { old: number; migrated: number }>;
  problems: string[];
};

const q = (n: string) => '"' + n.replaceAll('"', '""') + '"';
const cols = (db: DatabaseSync, t: string) =>
  (db.prepare(`PRAGMA table_info(${q(t)})`).all() as { name: string }[]).map(c => c.name);

/**
 * 옛 DB의 남는 기능 테이블을 새 DB로 옮긴다. 여러 번 돌려도 같다(표마다 한 번에 옮기고 끝난 표는 기록한다).
 * 지우는 기능의 테이블(KEPT_TABLES에 없는 것)은 옮기지 않는다. 파일 경로는 새 폴더로 고치고 실제로 있는지 확인한다.
 */
export function migrateLegacy(
  oldDb: DatabaseSync,
  newDb: DatabaseSync,
  o: LegacyOptions
): LegacyReport {
  const report: LegacyReport = { tables: {}, problems: [] };
  const oldTables = (
    oldDb
      .prepare("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all() as {
      name: string;
      sql: string;
    }[]
  ).filter(t => isKeptTable(t.name));
  for (const t of oldTables)
    report.tables[t.name] = {
      old: Number((oldDb.prepare(`SELECT count(*) n FROM ${q(t.name)}`).get() as { n: number }).n),
      migrated: 0,
    };
  if (o.dryRun) return report;

  newDb.exec(
    'CREATE TABLE IF NOT EXISTS legacy_migrated(table_name TEXT PRIMARY KEY, rows INTEGER NOT NULL, done_at TEXT NOT NULL)'
  );
  const done = new Set(
    (newDb.prepare('SELECT table_name FROM legacy_migrated').all() as { table_name: string }[]).map(
      r => r.table_name
    )
  );
  newDb.exec('PRAGMA foreign_keys=OFF');
  try {
    for (const t of oldTables) {
      if (done.has(t.name)) continue;
      o.onTable?.(t.name);
      newDb.exec('BEGIN IMMEDIATE');
      try {
        if (
          !newDb.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t.name)
        ) {
          newDb.exec(t.sql.replace(/^CREATE TABLE\s+/i, 'CREATE TABLE IF NOT EXISTS '));
        }
        // 옛 DB에서 단계별로(ALTER) 덧붙은 열이 새 표에 없으면 같은 모양으로 더해 값을 잃지 않는다.
        const have = cols(newDb, t.name);
        for (const c of oldDb.prepare(`PRAGMA table_info(${q(t.name)})`).all() as {
          name: string;
          type: string;
          dflt_value: string | null;
        }[])
          if (!have.includes(c.name))
            newDb.exec(
              `ALTER TABLE ${q(t.name)} ADD COLUMN ${q(c.name)} ${c.type}` +
                (c.dflt_value == null ? '' : ` DEFAULT ${c.dflt_value}`)
            );
        // 색인은 핵심 표(번호 마이그레이션이 만든 표)에도 옛 것과 같게 만든다.
        for (const ix of oldDb
          .prepare(
            "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL"
          )
          .all(t.name) as { sql: string }[])
          newDb.exec(
            ix.sql.replace(/^CREATE (UNIQUE )?INDEX\s+/i, 'CREATE $1INDEX IF NOT EXISTS ')
          );
        const shared = cols(oldDb, t.name).filter(c => cols(newDb, t.name).includes(c));
        const insert = newDb.prepare(
          `INSERT OR IGNORE INTO ${q(t.name)}(${shared.map(q).join(',')}) VALUES (${shared.map(() => '?').join(',')})`
        );
        let migrated = 0;
        for (const row of oldDb
          .prepare(`SELECT ${shared.map(q).join(',')} FROM ${q(t.name)}`)
          .all() as Record<string, unknown>[]) {
          const values = shared.map(c => rewrite(t.name, c, row[c], o.filesRoot));
          migrated += Number(insert.run(...(values as never[])).changes);
        }
        newDb
          .prepare('INSERT OR REPLACE INTO legacy_migrated(table_name,rows,done_at) VALUES (?,?,?)')
          .run(t.name, migrated, new Date().toISOString());
        newDb.exec('COMMIT');
        report.tables[t.name].migrated = migrated;
      } catch (e) {
        newDb.exec('ROLLBACK');
        throw e;
      }
    }
  } finally {
    newDb.exec('PRAGMA foreign_keys=ON');
  }

  if (
    path.resolve(o.filesRoot.old) !== path.resolve(o.filesRoot.new) &&
    existsSync(o.filesRoot.old)
  )
    cpSync(o.filesRoot.old, o.filesRoot.new, {
      recursive: true,
      force: false,
      errorOnExist: false,
      filter: src => !/\.sqlite(-wal|-shm)?$/.test(src) && !/[\\/]backup-[^\\/]*$/.test(src),
    });

  // 검증: 외래키, 렌더 파일, 토큰
  const fk = newDb.prepare('PRAGMA foreign_key_check').all() as { table: string }[];
  if (fk.length)
    report.problems.push(`외래키가 맞지 않는 행 ${fk.length}개(첫 표: ${fk[0].table})`);
  if (report.tables.cora_video_doc_renders)
    for (const r of newDb.prepare('SELECT id,dir FROM cora_video_doc_renders').all() as {
      id: string;
      dir: string;
    }[])
      if (!existsSync(r.dir)) report.problems.push(`렌더 폴더가 없습니다: ${r.id} → ${r.dir}`);
  if (o.secretKey && report.tables.ig_accounts)
    for (const r of newDb
      .prepare("SELECT ig_user_id,token FROM ig_accounts WHERE token<>''")
      .all() as { ig_user_id: string; token: string }[])
      try {
        unseal(r.token, o.secretKey);
      } catch {
        report.problems.push(`Instagram 토큰을 이 키로 풀 수 없습니다: ${r.ig_user_id}`);
      }
  return report;
}

/** 절대 경로를 담은 열은 새 폴더 기준으로 고친다. */
function rewrite(table: string, col: string, value: unknown, root: { old: string; new: string }) {
  if (
    table === 'cora_video_doc_renders' &&
    col === 'dir' &&
    typeof value === 'string' &&
    value.startsWith(root.old)
  )
    return root.new + value.slice(root.old.length);
  return value;
}
