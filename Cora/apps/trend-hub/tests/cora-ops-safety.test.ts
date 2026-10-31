// 작업 9 운영 안전장치 시험: 오류 알림(가림·10분 묶음·https만)과 하루 한 번 자동 백업·복구
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  alertTargets,
  redact,
  formatAlert,
  sendAlert,
  resetAlertThrottle,
} from '../lib/cora/ops-alerts';
import { runDailyBackup, listBackups, kstDay } from '../lib/cora/auto-backup';
import { restoreDatabase } from '../lib/cora/database-backup';

test('알림 대상: https 웹훅만, 없으면 보내지 않는다', async () => {
  assert.deepEqual(
    alertTargets({
      CORA_ALERT_WEBHOOK: 'https://hooks.example/a, http://x, nope,https://discord.example/b',
    }),
    ['https://hooks.example/a', 'https://discord.example/b']
  );
  let calls = 0;
  assert.equal(
    await sendAlert('x', new Error('e'), {
      env: {},
      fetch: (async () => {
        calls++;
        return new Response();
      }) as typeof fetch,
    }),
    false
  );
  assert.equal(calls, 0);
});

test('알림 글: 키·토큰·이메일을 가리고 경로·오류·시각만 담는다', () => {
  const t = formatAlert(
    'POST /api/cora/generate?token=abc',
    new Error('DeepSeek sk-abcdef1234567890 실패 boss@example.com Bearer xyz.123'),
    new Date('2026-10-20T01:00:00Z')
  );
  assert.doesNotMatch(t, /sk-abcdef|boss@|xyz\.123|token=abc/);
  assert.match(t, /\[Cora 서버 오류\] POST \/api\/cora\/generate\?token=\[가림\]/);
  assert.match(t, /2026-10-20T01:00:00/);
  assert.equal(redact('password=hunter2&x=1'), 'password=[가림]&x=1');
});

test('같은 오류는 10분에 한 번만 보내고, 보낸 내용은 Slack·Discord 둘 다 읽는 꼴이다', async () => {
  resetAlertThrottle();
  const bodies: string[] = [];
  let t = 1_000_000;
  const deps = {
    env: { CORA_ALERT_WEBHOOK: 'https://hooks.example/a' },
    now: () => t,
    fetch: (async (_u: string, o: { body: string }) => {
      bodies.push(o.body);
      return new Response('ok');
    }) as unknown as typeof fetch,
  };
  assert.equal(await sendAlert('GET /x', new Error('boom'), deps), true);
  assert.equal(await sendAlert('GET /x', new Error('boom'), deps), false);
  t += 11 * 60_000;
  assert.equal(await sendAlert('GET /x', new Error('boom'), deps), true);
  assert.equal(bodies.length, 2);
  const b = JSON.parse(bodies[0]);
  assert.equal(b.text, b.content);
  assert.match(b.text, /boom/);
});

test('자동 백업: 하루 한 번만 만들고 최근 n개만 남기며, 백업으로 복구하면 행이 같다', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'cora-backup-'));
  try {
    const dbFile = path.join(root, 'studio.sqlite'),
      db = new DatabaseSync(dbFile);
    db.exec(
      "CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT);INSERT INTO t(v) VALUES ('가'),('나');"
    );
    db.close();
    const dir = path.join(root, 'backups'),
      day = Date.parse('2026-10-20T03:00:00Z');
    assert.ok(runDailyBackup({ dbFile, dir, now: day }));
    assert.equal(
      runDailyBackup({ dbFile, dir, now: day + 3600_000 }),
      null,
      '같은 날 두 번째는 건너뜀'
    );
    for (let k = 1; k <= 4; k++) runDailyBackup({ dbFile, dir, now: day + k * 86400_000, keep: 3 });
    const list = listBackups(dir);
    assert.equal(list.length, 3);
    assert.equal(list.at(-1)!.slice(5, 15), kstDay(day + 4 * 86400_000));
    const restored = path.join(root, 'restored');
    restoreDatabase(path.join(dir, list.at(-1)!), restored);
    const r = new DatabaseSync(path.join(restored, 'studio.sqlite'));
    assert.deepEqual(
      r
        .prepare('SELECT v FROM t ORDER BY id')
        .all()
        .map(x => (x as { v: string }).v),
      ['가', '나']
    );
    r.close();
    assert.ok(existsSync(path.join(dir, list[0], 'manifest.json')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
