import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { RETENTION_DAYS, runRetention, startRetention } from '@/lib/db/retention';
import { ideasFor, outline, sampleBrief } from '@/features/card-editor/utils/model';
import { igOf } from '@/features/publishing/server';
import { trackingOf } from '@/features/tracking/server';

const DAY = 86400_000;
const now = Date.parse('2026-12-01T00:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const old = now - (RETENTION_DAYS + 1) * DAY,
  recent = now - 2 * DAY;
const touch = (p: string, ms: number) => utimesSync(p, ms / 1000, ms / 1000);

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-retention-'));
  const s = new CoraStore(':memory:');
  const u = s.signup('keep@example.test', 'password123');
  // 표는 기능 모듈이 처음 쓸 때 만든다.
  igOf(s);
  trackingOf(s);
  const draft = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  const ids = [s.save(u.id, draft)!.id, s.save(u.id, draft)!.id, s.save(u.id, draft)!.id];
  const run = s.module(
    'retention-test',
    db =>
      (sql: string, ...a: unknown[]) =>
        db.prepare(sql).run(...(a as never[]))
  );
  const all = s.module(
    'retention-all',
    db =>
      (sql: string, ...a: unknown[]) =>
        db.prepare(sql).all(...(a as never[]))
  );
  const retain = s.module('retention-run', db => () => runRetention(db, { now, dataDir: dir }));
  return { dir, s, u, ids, run, all, retain };
}

test(`휴지통의 콘텐츠는 ${RETENTION_DAYS}일이 지나면 실제로 지우고, 그 전에는 남긴다`, () => {
  const { s, u, ids, run, all, retain } = setup();
  run('UPDATE projects SET deleted_at=? WHERE id=?', iso(old), ids[0]);
  run('UPDATE projects SET deleted_at=? WHERE id=?', iso(recent), ids[1]);
  const r = retain();
  const left = (all('SELECT id FROM projects') as { id: string }[]).map(x => x.id).sort();
  assert.deepEqual(left, [ids[1], ids[2]].sort());
  assert.equal(r.projects, 1);
  assert.equal(s.list(u.id).length, 1);
});

test(`연결을 끊은 Instagram 계정 정보는 ${RETENTION_DAYS}일 뒤 지운다`, () => {
  const { u, run, all, retain } = setup();
  run(
    'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes,deleted_at) VALUES (?,?,?,?,?,?,?,?,?)',
    u.id,
    'old',
    'old_shop',
    '',
    0,
    0,
    0,
    '',
    iso(old)
  );
  run(
    'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes,deleted_at) VALUES (?,?,?,?,?,?,?,?,?)',
    u.id,
    'new',
    'new_shop',
    '',
    0,
    0,
    0,
    '',
    iso(recent)
  );
  retain();
  assert.deepEqual(
    (all('SELECT ig_user_id FROM ig_accounts') as { ig_user_id: string }[]).map(r => r.ig_user_id),
    ['new']
  );
});

test('성과 기준값은 추적 중인 게시물이 없거나 오래되면 지운다', () => {
  const { u, run, all, retain } = setup();
  run(
    "INSERT INTO track_groups(id,user_id,client_id,name,created) VALUES ('g',?,'c','묶음',0)",
    u.id
  );
  run(
    "INSERT INTO track_posts(id,user_id,group_id,shortcode,url,username,added) VALUES ('p',?,'g','s','https://i/x','tracked',0)",
    u.id
  );
  run(
    'INSERT INTO track_baselines(username,median,count,computed) VALUES (?,?,?,?)',
    'tracked',
    10,
    3,
    recent
  );
  run(
    'INSERT INTO track_baselines(username,median,count,computed) VALUES (?,?,?,?)',
    'orphan',
    10,
    3,
    recent
  );
  run(
    'INSERT INTO track_baselines(username,median,count,computed) VALUES (?,?,?,?)',
    'stale',
    10,
    3,
    old
  );
  run(
    "INSERT INTO track_posts(id,user_id,group_id,shortcode,url,username,added) VALUES ('p2',?,'g','s2','https://i/y','stale',0)",
    u.id
  );
  retain();
  assert.deepEqual(
    (all('SELECT username FROM track_baselines ORDER BY username') as { username: string }[]).map(
      r => r.username
    ),
    ['tracked']
  );
});

test(`AI 답변 사본은 ${RETENTION_DAYS}일이 지나면 지운다`, () => {
  const { dir, retain } = setup();
  const ns = path.join(dir, 'llmgw-cache', 'abc');
  mkdirSync(ns, { recursive: true });
  writeFileSync(path.join(ns, 'old.json'), '{}');
  writeFileSync(path.join(ns, 'new.json'), '{}');
  touch(path.join(ns, 'old.json'), old);
  touch(path.join(ns, 'new.json'), recent);
  const r = retain();
  assert.equal(existsSync(path.join(ns, 'old.json')), false);
  assert.equal(existsSync(path.join(ns, 'new.json')), true);
  assert.equal(r.aiCache, 1);
});

test(`구조 이전 때 남긴 옛 DB와 backup-* 사본은 ${RETENTION_DAYS}일 뒤 지우고, 매일 자동 백업은 건드리지 않는다`, () => {
  const { dir, retain } = setup();
  for (const f of ['studio.sqlite.legacy', 'studio.sqlite.legacy-wal']) {
    writeFileSync(path.join(dir, f), 'x');
    touch(path.join(dir, f), old);
  }
  mkdirSync(path.join(dir, 'backup-20261001'));
  writeFileSync(path.join(dir, 'backup-20261001', 'studio.sqlite'), 'x');
  touch(path.join(dir, 'backup-20261001'), old);
  mkdirSync(path.join(dir, 'backup-20261130'));
  touch(path.join(dir, 'backup-20261130'), recent);
  mkdirSync(path.join(dir, 'backups', 'cora-2026-10-01T000000'), { recursive: true });
  touch(path.join(dir, 'backups', 'cora-2026-10-01T000000'), old);
  retain();
  assert.equal(existsSync(path.join(dir, 'studio.sqlite.legacy')), false);
  assert.equal(existsSync(path.join(dir, 'studio.sqlite.legacy-wal')), false);
  assert.equal(existsSync(path.join(dir, 'backup-20261001')), false);
  assert.equal(existsSync(path.join(dir, 'backup-20261130')), true);
  assert.equal(existsSync(path.join(dir, 'backups', 'cora-2026-10-01T000000')), true);
});

test('보관 기한 정리는 서버가 켜지면 돌고, CORA_RETENTION=0이면 돌지 않는다', async () => {
  let n = 0;
  const stop = startRetention({}, () => n++, undefined, { firstMs: 1, everyMs: 60_000 });
  await new Promise(r => setTimeout(r, 30));
  stop();
  assert.equal(n, 1);
  const off = startRetention({ CORA_RETENTION: '0' }, () => n++, undefined, { firstMs: 1 });
  await new Promise(r => setTimeout(r, 30));
  off();
  assert.equal(n, 1);
});
