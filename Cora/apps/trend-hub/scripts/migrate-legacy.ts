#!/usr/bin/env node
// 옛 Cora 데이터 폴더를 새 구조로 옮긴다. 먼저 `--dry-run`으로 표별 행 수를 보고, 문제가 없으면 옵션 없이 실행한다.
//   npm run cora:migrate -- --dry-run [--data /절대/경로]
//   npm run cora:migrate -- [--data /절대/경로]
import { existsSync } from 'node:fs';
import path from 'node:path';
import { backupDatabase } from '@/lib/db/database-backup';
import { dataDirOf, isLegacyDb, migrateLegacyFile } from '@/lib/db/boot';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const at = args.indexOf('--data');
const dir = path.resolve(at >= 0 ? (args[at + 1] ?? '') : dataDirOf(process.env));
const file = path.join(dir, 'studio.sqlite');

try {
  if (!existsSync(file)) throw new Error(`DB가 없습니다: ${file}`);
  if (!isLegacyDb(file))
    throw new Error('이미 새 구조이거나 옛 Cora DB가 아닙니다. 할 일이 없습니다.');
  if (!dryRun) {
    const stamp = new Date(Date.now() + 9 * 3600_000)
      .toISOString()
      .slice(0, 10)
      .replaceAll('-', ''); // 한국 날짜
    const backup = path.join(dir, 'backup-' + stamp);
    backupDatabase(file, backup);
    process.stdout.write(`백업을 만들었습니다: ${backup}\n`);
  }
  const report = migrateLegacyFile(file, process.env, { dryRun });
  const rows = Object.entries(report.tables).map(([table, n]) => ({
    표: table,
    옛_행수: n.old,
    옮긴_행수: dryRun ? '(미리보기)' : n.migrated,
  }));
  console.table(rows);
  if (report.problems.length) {
    process.stderr.write('문제:\n- ' + report.problems.join('\n- ') + '\n');
    process.exitCode = 1;
  } else
    process.stdout.write(
      dryRun ? '미리보기 끝: 문제 없음.\n' : '이전 끝: 외래키·렌더 파일·토큰 검사를 통과했습니다.\n'
    );
} catch (e) {
  process.stderr.write((e instanceof Error ? e.message : '이전에 실패했습니다.') + '\n');
  process.exitCode = 1;
}
