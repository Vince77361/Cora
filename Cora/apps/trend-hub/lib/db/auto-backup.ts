// 작업 9 자동 백업: 하루 한 번 DB를 백업하고(무결성·행 수 확인 포함) 최근 7개만 남긴다.
// 백업 자체는 database-backup.ts의 backupDatabase(VACUUM INTO + 확인서)를 쓰고, 복구는 restoreDatabase로 새 폴더에 한다.
import { readdirSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { backupDatabase } from './database-backup';

export const BACKUP_PREFIX = 'cora-';
/** 한국 날짜(YYYY-MM-DD). 하루 한 번의 기준이다. */
export const kstDay = (ms: number) => new Date(ms + 9 * 3600_000).toISOString().slice(0, 10);

export function listBackups(dir: string) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(n => n.startsWith(BACKUP_PREFIX) && /^cora-\d{4}-\d{2}-\d{2}T\d{6}$/.test(n))
    .sort();
}
/** 오늘 백업이 없으면 만들고, 오래된 것은 keep개만 남기고 지운다. 만들었으면 결과, 이미 있으면 null. */
export function runDailyBackup(o: { dbFile: string; dir: string; keep?: number; now?: number }) {
  const now = o.now ?? Date.now(),
    day = kstDay(now),
    keep = o.keep ?? 7;
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  const existing = listBackups(o.dir);
  if (existing.some(n => n.slice(BACKUP_PREFIX.length, BACKUP_PREFIX.length + 10) === day))
    return null;
  const stamp = new Date(now + 9 * 3600_000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace(/^(\d{4})(\d{2})(\d{2})/, '$1-$2-$3');
  const result = backupDatabase(o.dbFile, path.join(o.dir, BACKUP_PREFIX + stamp));
  const all = listBackups(o.dir);
  for (const old of all.slice(0, Math.max(0, all.length - keep)))
    rmSync(path.join(o.dir, old), { recursive: true, force: true });
  return result;
}

let timer: ReturnType<typeof setInterval> | undefined;
/** 서버가 켜지면 1분 뒤 한 번, 그 뒤 한 시간마다 확인한다(하루 한 번만 실제 백업). CORA_AUTO_BACKUP=0이면 끈다. */
export function startAutoBackup(
  env: Record<string, string | undefined> = process.env,
  onError?: (e: unknown) => void
) {
  if (timer || env.CORA_AUTO_BACKUP === '0') return;
  const data = env.CORA_DATA_DIR || path.join(process.cwd(), 'data', 'cora'),
    dbFile = path.join(data, 'studio.sqlite'),
    dir = env.CORA_BACKUP_DIR || path.join(data, 'backups');
  const tick = () => {
    try {
      if (existsSync(dbFile))
        runDailyBackup({ dbFile, dir, keep: Number(env.CORA_BACKUP_KEEP) || 7 });
    } catch (e) {
      onError?.(e);
    }
  };
  setTimeout(tick, 60_000).unref?.();
  timer = setInterval(tick, 3600_000);
  timer.unref?.();
}
