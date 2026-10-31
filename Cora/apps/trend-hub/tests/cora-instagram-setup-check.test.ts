import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectInstagramSetup } from '../scripts/check-instagram-setup';
const fixture =
  'CORA_IG_APP_ID=123456\nCORA_IG_APP_SECRET="fixture-secret"\nCORA_SECRET_KEY="fixture-key"\nCORA_ORIGIN=https://cora.example\nCORA_IG_REDIRECT_URI=https://cora.example/api/cora/connect/instagram/callback\n';
async function check(body: string, fn: (file: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-ig-setup-'));
  const file = path.join(dir, 'secrets.env');
  try {
    await writeFile(file, body, { mode: 0o600 });
    await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
test('setup inspection is read-only, redacts values and does not claim authorization', async () => {
  await check(fixture, async file => {
    const before = await readFile(file, 'utf8');
    const r = await inspectInstagramSetup(file);
    assert.equal(r.localConfigReady, true);
    assert.equal(r.accountAuthorizationVerified, false);
    assert.equal(r.livePublishingEnabled, false);
    assert.equal(r.externalRequests, 0);
    for (const secret of ['fixture-secret', 'fixture-key', '123456', 'https://cora.example'])
      assert.ok(!JSON.stringify(r).includes(secret));
    assert.equal(await readFile(file, 'utf8'), before);
  });
});
test('missing file and blank secret report preparation blockers without reading DB', async () => {
  assert.equal(
    (await inspectInstagramSetup(path.join(tmpdir(), 'cora-ig-file-does-not-exist', 'secrets.env')))
      .localConfigReady,
    false
  );
  await check(fixture.replace('fixture-secret', ''), async file => {
    const r = await inspectInstagramSetup(file);
    assert.equal(r.checks.find(c => c.id === 'app')!.ready, false);
  });
});
test('shared-readable config and nonnumeric app ID fail preparation', async () => {
  await check(fixture, async file => {
    await chmod(file, 0o644);
    const r = await inspectInstagramSetup(file);
    assert.equal(r.checks.find(c => c.id === 'permissions')!.ready, false);
    assert.equal(r.localConfigReady, false);
  });
  await check(fixture.replace('123456', 'not-an-app-id'), async file => {
    assert.equal(
      (await inspectInstagramSetup(file)).checks.find(c => c.id === 'instagram-app-id')!.ready,
      false
    );
  });
});
test('process overrides match launcher and expose wrong-origin or missing callbacks', async () => {
  await check(fixture, async file => {
    const r = await inspectInstagramSetup(file, { CORA_ORIGIN: 'http://127.0.0.1:3210' });
    assert.equal(r.checks.find(c => c.id === 'origin')!.ready, false);
    assert.equal(
      (await inspectInstagramSetup(file, { CORA_IG_REDIRECT_URI: '' })).checks.find(
        c => c.id === 'callback'
      )!.ready,
      false
    );
    assert.equal(
      (await inspectInstagramSetup(file, { CORA_IG_APP_SECRET: '' })).checks.find(
        c => c.id === 'app'
      )!.ready,
      false
    );
  });
});
