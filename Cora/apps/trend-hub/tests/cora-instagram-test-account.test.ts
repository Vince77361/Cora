import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkInstagramTestAccount,
  readInstagramTestToken,
} from '../scripts/check-instagram-test-account';
import { mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
const token = 'SYNTHETIC_PRIVATE_TOKEN';
test('empty test credential makes no external requests', async () => {
  const v = await checkInstagramTestAccount('');
  assert.equal(v.externalRequests, 0);
  assert.equal(v.ok, false);
});
test('official owner read uses bearer header, bounded requests and no DB/posting', async () => {
  let n = 0;
  const transport = (async (input, init) => {
    n++;
    const u = new URL(String(input));
    assert.equal(u.hostname, 'graph.instagram.com');
    assert.doesNotMatch(u.href, /PRIVATE_TOKEN|access_token/);
    assert.equal((init!.headers as Record<string, string>).Authorization, 'Bearer ' + token);
    assert.equal(init!.redirect, 'error');
    assert.equal(init!.method, undefined);
    return Response.json(
      n === 1
        ? { user_id: '12345', username: 'bdm.lab' }
        : n === 2
          ? { user_id: '12345', username: 'bdm.lab', followers_count: 0 }
          : {
              data: [
                {
                  id: '1',
                  media_type: 'IMAGE',
                  media_product_type: 'FEED',
                  permalink: 'https://www.instagram.com/p/synthetic/',
                  timestamp: '2026-10-09T00:00:00Z',
                  like_count: 0,
                  comments_count: 0,
                },
              ],
            }
    );
  }) as typeof fetch;
  const v = await checkInstagramTestAccount(token, transport, Date.parse('2026-10-10'));
  assert.equal(v.ok, true);
  assert.equal(v.postCount, 1);
  assert.equal(v.followersAvailable, true);
  assert.equal(v.externalRequests, 3);
  assert.equal(v.databaseWrites, 0);
  assert.equal(v.published, 0);
  assert.equal(v.oauthConnectionVerified, false);
  assert.doesNotMatch(JSON.stringify(v), /PRIVATE_TOKEN/);
});
test('foreign handle and raw provider errors never expose credentials or request another account', async () => {
  for (const response of [
    Response.json({ user_id: '12345', username: 'foreign' }),
    Response.json({ error: { message: token } }, { status: 400 }),
  ]) {
    let n = 0;
    const v = await checkInstagramTestAccount(token, (async () => {
      n++;
      return response;
    }) as typeof fetch);
    assert.equal(n, 1);
    assert.equal(v.ok, false);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_TOKEN|foreign/);
  }
});
test('transport failure never retries or prints raw error', async () => {
  let n = 0;
  const v = await checkInstagramTestAccount(token, (async () => {
    n++;
    throw new Error(token);
  }) as typeof fetch);
  assert.equal(n, 1);
  assert.equal(v.ok, false);
  assert.doesNotMatch(JSON.stringify(v), /PRIVATE_TOKEN/);
});
test('test token reader respects private-file mode and parses without shell evaluation', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-test-token-'));
  try {
    const file = path.join(dir, 'secrets.env');
    await writeFile(file, 'CORA_IG_TEST_ACCESS_TOKEN="$(literal)"\n', { mode: 0o600 });
    assert.equal(await readInstagramTestToken(file), '$(literal)');
    await chmod(file, 0o644);
    await assert.rejects(readInstagramTestToken(file), /PRIVATE_FILE_REQUIRED/);
  } finally {
    await rm(dir, { recursive: true });
  }
});
