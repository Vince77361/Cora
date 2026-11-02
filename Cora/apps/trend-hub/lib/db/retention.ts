// 보관 기한(개인정보처리방침 '보유 기간'과 같은 값). 지난 것은 실제로 지운다.
// 휴지통 콘텐츠·연결을 끊은 Instagram 계정·AI 답변 사본·성과 기준값·구조 이전 사본.
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

export const RETENTION_DAYS = 30;
const DAY = 86400_000;

const hasTable = (db: DatabaseSync, name: string) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
const hasColumn = (db: DatabaseSync, table: string, col: string) =>
  (db.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).some(
    c => c.name === col
  );

function removeOldFiles(dir: string, cutoff: number) {
  let n = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      n += removeOldFiles(p, cutoff);
      try {
        if (!readdirSync(p).length) rmSync(p, { recursive: true, force: true });
      } catch {
        /* 다른 곳에서 지움 */
      }
    } else if (statSync(p).mtimeMs < cutoff) {
      rmSync(p, { force: true });
      n++;
    }
  }
  return n;
}

export function runRetention(
  db: DatabaseSync,
  o: { now?: number; dataDir: string; aiCacheDir?: string }
): Record<string, number> {
  const now = o.now ?? Date.now(),
    cutoff = now - RETENTION_DAYS * DAY,
    cutoffIso = new Date(cutoff).toISOString();
  const out: Record<string, number> = {};
  const del = (name: string, sql: string, ...args: (string | number)[]) => {
    out[name] = Number(db.prepare(sql).run(...args).changes);
  };
  if (hasTable(db, 'projects') && hasColumn(db, 'projects', 'deleted_at'))
    del(
      'projects',
      'DELETE FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < ?',
      cutoffIso
    );
  // 지운 영상: 렌더 폴더(데이터 폴더 안만)를 지운 뒤 렌더·버전·문서 기록을 지운다.
  if (hasTable(db, 'cora_video_docs') && hasColumn(db, 'cora_video_docs', 'deleted_at')) {
    const ids = (
      db
        .prepare('SELECT id FROM cora_video_docs WHERE deleted_at IS NOT NULL AND deleted_at < ?')
        .all(cutoffIso) as { id: string }[]
    ).map(r => r.id);
    const root = path.resolve(o.dataDir) + path.sep;
    for (const id of ids) {
      if (hasTable(db, 'cora_video_doc_renders')) {
        for (const r of db
          .prepare('SELECT dir FROM cora_video_doc_renders WHERE doc_id=?')
          .all(id) as { dir: string }[]) {
          const dir = path.resolve(r.dir);
          if (dir.startsWith(root)) rmSync(dir, { recursive: true, force: true });
        }
        db.prepare('DELETE FROM cora_video_doc_renders WHERE doc_id=?').run(id);
      }
      if (hasTable(db, 'cora_video_doc_versions'))
        db.prepare('DELETE FROM cora_video_doc_versions WHERE doc_id=?').run(id);
      db.prepare('DELETE FROM cora_video_docs WHERE id=?').run(id);
    }
    out.videos = ids.length;
  }
  if (hasTable(db, 'ig_accounts') && hasColumn(db, 'ig_accounts', 'deleted_at'))
    del(
      'igAccounts',
      'DELETE FROM ig_accounts WHERE deleted_at IS NOT NULL AND deleted_at < ?',
      cutoffIso
    );
  if (hasTable(db, 'track_baselines'))
    del(
      'baselines',
      hasTable(db, 'track_posts')
        ? "DELETE FROM track_baselines WHERE computed < ? OR username NOT IN (SELECT username FROM track_posts WHERE username<>'')"
        : 'DELETE FROM track_baselines WHERE computed < ? OR 1',
      cutoff
    );
  out.aiCache = removeOldFiles(o.aiCacheDir ?? path.join(o.dataDir, 'llmgw-cache'), cutoff);
  // 구조 이전(lib/db/boot.ts·scripts/migrate-legacy.ts)이 남긴 옛 DB와 backup-YYYYMMDD 사본.
  // 매일 자동 백업(backups/)은 lib/db/auto-backup.ts가 따로 7개만 둔다.
  // 옛 DB 파일은 구조 이전을 끝낸 시각(legacy_migrated)으로, 기록이 없으면 파일 시각으로 판단한다.
  const migratedAt = hasTable(db, 'legacy_migrated')
    ? Date.parse(
        String(
          (db.prepare('SELECT max(done_at) at FROM legacy_migrated').get() as { at: string | null })
            .at ?? ''
        )
      )
    : NaN;
  let copies = 0;
  try {
    for (const e of readdirSync(o.dataDir, { withFileTypes: true })) {
      const legacyFile = e.isFile() && /^studio\.sqlite\.legacy(-wal|-shm)?$/.test(e.name);
      const backupDir = e.isDirectory() && /^backup-\d{8}$/.test(e.name);
      if (!legacyFile && !backupDir) continue;
      const p = path.join(o.dataDir, e.name),
        st = statSync(p);
      const at = legacyFile && Number.isFinite(migratedAt) ? migratedAt : st.mtimeMs;
      if (at >= cutoff) continue;
      rmSync(p, { recursive: true, force: true });
      copies++;
    }
  } catch {
    /* 데이터 폴더가 없으면 지울 것도 없다 */
  }
  out.migrationCopies = copies;
  return out;
}

/** 서버가 켜지면 2분 뒤 한 번, 그 뒤 6시간마다 정리한다. CORA_RETENTION=0이면 끈다. 멈추는 함수를 돌려준다. */
export function startRetention(
  env: Record<string, string | undefined>,
  run: () => void,
  onError?: (e: unknown) => void,
  t: { firstMs?: number; everyMs?: number } = {}
) {
  if (env.CORA_RETENTION === '0') return () => {};
  const tick = () => {
    try {
      run();
    } catch (e) {
      onError?.(e);
    }
  };
  const first = setTimeout(tick, t.firstMs ?? 120_000);
  const every = setInterval(tick, t.everyMs ?? 6 * 3600_000);
  first.unref?.();
  every.unref?.();
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}
