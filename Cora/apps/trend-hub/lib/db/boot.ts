import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrationsDir, runMigrations } from './migrate';
import { migrateLegacy, type LegacyReport } from './migrate-legacy';
import { backupDatabase } from './database-backup';
import { kstDay } from './auto-backup';

type Env = Record<string, string | undefined>;
// node:sqlite의 readOnly 옵션은 실행 환경(Node 22)엔 있지만 @types/node 정의에는 아직 없다.
const openReadOnly = (file: string) => new DatabaseSync(file, { readOnly: true } as object);

export const dataDirOf = (env: Env) =>
  env.CORA_DATA_DIR || path.join(process.cwd(), 'data', 'cora');

/** 옛 DB: 사용자 표는 있는데 번호 기록(schema_migrations)이 없다. */
export function isLegacyDb(file: string) {
  if (!existsSync(file)) return false;
  const db = openReadOnly(file);
  try {
    const has = (n: string) =>
      Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(n));
    return has('users') && !has('schema_migrations');
  } finally {
    db.close();
  }
}

/** 데이터 폴더 안에 backup-* 폴더가 있고 거기에 DB 사본(.sqlite)이 들어 있는지. */
export function hasBackupFolder(dir: string) {
  return readdirSync(dir, { withFileTypes: true }).some(
    e =>
      e.isDirectory() &&
      e.name.startsWith('backup-') &&
      readdirSync(path.join(dir, e.name)).some(f => f.endsWith('.sqlite'))
  );
}

/**
 * 옛 DB 파일을 새 파일(.new)로 옮기고 검증한 뒤 바꿔 끼운다. 옛 파일은 .legacy로 남는다.
 * 검증이 틀리면 .new를 지우고 옛 파일은 그대로 둔 채 오류를 던진다(시작을 멈춘다).
 */
export function migrateLegacyFile(
  file: string,
  env: Env,
  o: { dryRun?: boolean } = {}
): LegacyReport {
  const dir = path.dirname(file);
  const next = file + '.new';
  rmSync(next, { force: true });
  const oldDb = openReadOnly(file);
  const newDb = new DatabaseSync(next);
  try {
    runMigrations(newDb, migrationsDir());
    const report = migrateLegacy(oldDb, newDb, {
      dryRun: o.dryRun ?? false,
      filesRoot: { old: dir, new: dir },
      secretKey: env.CORA_SECRET_KEY,
    });
    oldDb.close();
    newDb.close();
    if (o.dryRun || report.problems.length) {
      rmSync(next, { force: true });
      rmSync(next + '-wal', { force: true });
      rmSync(next + '-shm', { force: true });
      if (!o.dryRun)
        throw new Error('옛 데이터 이전 검증에 실패했습니다: ' + report.problems.join(' / '));
      return report;
    }
    // 옛 파일의 WAL·SHM은 지우지 않고 이름만 따라 바꾼다(아직 합쳐지지 않은 쓰기가 거기 있을 수 있다).
    renameSync(file, file + '.legacy');
    for (const s of ['-wal', '-shm'])
      if (existsSync(file + s)) renameSync(file + s, file + '.legacy' + s);
    renameSync(next, file);
    return report;
  } catch (e) {
    for (const d of [oldDb, newDb])
      try {
        d.close();
      } catch {
        /* 이미 닫힘 */
      }
    rmSync(next, { force: true });
    throw e;
  }
}

/** 서버가 DB를 여는 유일한 입구. 옛 DB면 이전하고, 아니면 번호 마이그레이션만 적용한다. */
export function bootDatabase(env: Env = process.env, file?: string): DatabaseSync {
  const target = file ?? path.join(dataDirOf(env), 'studio.sqlite');
  if (target !== ':memory:') {
    mkdirSync(path.dirname(target), { recursive: true });
    if (isLegacyDb(target)) {
      // 옮기기 전에 백업이 반드시 있어야 한다. 없으면 지금 만든다(VACUUM INTO + 확인서). 백업이 실패하면 시작하지 않는다.
      if (!hasBackupFolder(path.dirname(target)))
        backupDatabase(
          target,
          path.join(path.dirname(target), 'backup-' + kstDay(Date.now()).replaceAll('-', ''))
        );
      migrateLegacyFile(target, env);
    }
  }
  const db = new DatabaseSync(target);
  runMigrations(db, migrationsDir());
  return db;
}
