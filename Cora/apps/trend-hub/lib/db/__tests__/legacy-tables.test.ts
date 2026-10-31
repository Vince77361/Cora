import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { KEPT_TABLES } from '@/lib/db/legacy-tables';

// 이전 도구가 스스로 쓰는 장부 테이블: 옛 데이터가 아니므로 이전 대상 목록에는 없다.
const INFRA = new Set(['legacy_migrated', 'schema_migrations']);

function walk(dir: string, out: string[] = []) {
  for (const n of readdirSync(dir)) {
    if (['node_modules', '.next', '__tests__', 'tests'].includes(n)) continue;
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|sql)$/.test(n)) out.push(p);
  }
  return out;
}

test('코드가 만드는 테이블은 모두 KEPT_TABLES에 있고, 목록에 없는 테이블은 만들지 않는다', () => {
  const found = new Set<string>();
  for (const f of [...walk('lib'), ...walk('features')])
    for (const m of readFileSync(f, 'utf8').matchAll(
      /CREATE TABLE(?: IF NOT EXISTS)?\s+(\w+)\s*\(/g
    ))
      if (!INFRA.has(m[1])) found.add(m[1]);
  assert.deepEqual(
    [...found].filter(t => !(KEPT_TABLES as readonly string[]).includes(t)),
    []
  );
  assert.deepEqual(
    (KEPT_TABLES as readonly string[]).filter(t => !found.has(t)),
    []
  );
});
