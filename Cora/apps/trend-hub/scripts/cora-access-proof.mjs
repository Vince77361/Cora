import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const data = await mkdtemp(path.join(tmpdir(), 'cora-access-')),
  base = 'http://127.0.0.1:3212',
  out = process.env.CORA_PROOF_DIR || 'test-results/access';
await mkdir(out, { recursive: true });
let server;
const result = { checks: [], passed: false };
async function stop() {
  if (!server || server.exitCode !== null) return;
  await new Promise(resolve => {
    server.once('exit', resolve);
    server.kill('SIGTERM');
  });
}
async function start(operator = '') {
  server = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '-p', '3212'],
    {
      env: {
        ...process.env,
        CORA_DATA_DIR: data,
        CORA_ORIGIN: base,
        CORA_LEGACY_OPERATOR_ID: operator,
      },
      stdio: 'ignore',
    }
  );
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + '/api/cora/session')).ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw Error('Server did not start');
}
async function signup(email) {
  const r = await fetch(base + '/api/cora/session', {
    method: 'POST',
    headers: { Origin: base, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode: 'signup', email, password: 'Cora-access-test-123' }),
  });
  assert.equal(r.status, 200);
  return { cookie: r.headers.get('set-cookie').split(';')[0], user: (await r.json()).user };
}
const routes = [
  '/api/archive',
  '/api/attach',
  '/api/brief',
  '/api/cron/discover',
  '/api/cron/track',
  '/api/discover',
  '/api/produce',
  '/api/renormalize',
  '/api/review',
  '/api/schedule',
  '/api/tracking',
];
try {
  await start();
  assert.equal((await fetch(base + '/studio')).status, 200);
  for (const route of routes)
    assert.equal((await fetch(base + route, { method: 'POST' })).status, 503, route);
  assert.equal((await fetch(base + '/candidates/private')).status, 503);
  result.checks.push(
    'All 11 legacy API paths and rendered candidate page fail closed without operator configuration'
  );
  const owner = await signup('operator@example.test'),
    other = await signup('other@example.test');
  await stop();
  await start(owner.user.id);
  for (const route of routes) {
    assert.equal(
      (await fetch(base + route, { method: 'POST', headers: { Origin: base } })).status,
      401,
      route
    );
    assert.equal(
      (
        await fetch(base + route, {
          method: 'POST',
          headers: { Origin: base, Cookie: other.cookie },
        })
      ).status,
      403,
      route
    );
  }
  result.checks.push('All legacy API paths reject anonymous and non-operator sessions');
  assert.equal(
    (await fetch(base + '/api/schedule', { headers: { Cookie: owner.cookie } })).status,
    200
  );
  result.checks.push(
    'Configured operator can read legacy schedule with verified persistent Cora session'
  );
  assert.equal(
    (
      await fetch(base + '/api/archive', {
        method: 'POST',
        headers: { Cookie: owner.cookie, Origin: 'https://attacker.example' },
      })
    ).status,
    403
  );
  result.checks.push('Cross-origin operator mutation rejected before handler execution');
  assert.equal(
    (
      await fetch(base + '/api/schedule', {
        headers: {
          Cookie: 'cora_session=forged',
          'x-middleware-subrequest': 'middleware:middleware:middleware:middleware:middleware',
        },
      })
    ).status,
    401
  );
  result.checks.push('Forged session and middleware-subrequest header cannot bypass protection');
  assert.equal(
    (await fetch(base + '/settings', { headers: { Cookie: other.cookie } })).status,
    403
  );
  assert.equal(
    (await fetch(base + '/_next/data/probe/settings.json', { headers: { Cookie: other.cookie } }))
      .status,
    403
  );
  result.checks.push('Server-rendered legacy pages and Next data paths protected as well as APIs');
  assert.equal(
    (await fetch(base + '/api/cora/workbench', { headers: { Cookie: other.cookie } })).status,
    200
  );
  result.checks.push('Ordinary Cora workbench remains available to non-operator');
  await fetch(base + '/api/cora/session', {
    method: 'DELETE',
    headers: { Cookie: owner.cookie, Origin: base },
  });
  assert.equal(
    (await fetch(base + '/api/schedule', { headers: { Cookie: owner.cookie } })).status,
    401
  );
  result.checks.push('Revoked operator session immediately loses legacy access');
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  throw e;
} finally {
  await stop();
  await writeFile(path.join(out, 'access-proof.json'), JSON.stringify(result, null, 2));
  await rm(data, { recursive: true, force: true });
}
console.log(JSON.stringify(result, null, 2));
