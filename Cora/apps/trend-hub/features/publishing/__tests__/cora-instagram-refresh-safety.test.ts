import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { InstagramConnections } from '@/features/publishing/services/instagram-connect';
// Mock provider only. ENV values are synthetic fixtures, not real credentials.
const ENV = {
  CORA_ORIGIN: 'https://cora.example',
  CORA_IG_APP_ID: '990001',
  CORA_IG_APP_SECRET: 'synthetic-app-secret',
  CORA_IG_REDIRECT_URI: 'https://cora.example/api/cora/connect/instagram/callback',
  CORA_SECRET_KEY: 'synthetic-key',
};
const DAY = 86400000;
function provider(
  opts: { longExpires?: unknown; refresh?: () => Response | Promise<Response> } = {}
) {
  const calls: string[] = [];
  const f = (async (url: string) => {
    const u = new URL(url);
    calls.push(u.pathname);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.host === 'api.instagram.com')
      return ok({ data: [{ access_token: 'short-1', user_id: '1789' }] });
    if (u.pathname === '/access_token')
      return ok({ access_token: 'long-1', expires_in: opts.longExpires ?? 5184000 });
    if (u.pathname === '/refresh_access_token')
      return opts.refresh ? opts.refresh() : ok({ access_token: 'long-2', expires_in: 5184000 });
    if (u.pathname.endsWith('/me'))
      return ok({ user_id: '17841400000000001', username: 'synthetic_books' });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { f, calls };
}
async function connected(p: ReturnType<typeof provider>) {
  const clock = { t: Date.UTC(2026, 9, 3, 3) };
  const s = new CoraStore(':memory:');
  const u = s.signup(`ig-${Math.random()}@synthetic.test`, 'synthetic-password').id;
  const ig = s.module(
    'instagram-connect',
    db => new InstagramConnections(db, ENV, p.f, () => clock.t)
  );
  const url = new URL(ig.start(u));
  await ig.finish(u, 'code-1', url.searchParams.get('state'));
  return { s, u, ig, clock };
}

test('provider rejects the refresh (revoked or withdrawn permission): account becomes inactive, token is not used, no retry', async () => {
  for (const status of [400, 401, 403]) {
    const p = provider({
      refresh: () =>
        new Response(JSON.stringify({ error: { message: 'PRIVATE_PROVIDER_DETAIL synthetic' } }), {
          status,
        }),
    });
    const { s, u, ig, clock } = await connected(p);
    try {
      clock.t += 55 * DAY;
      assert.equal(await ig.token(u), null, 'rejected refresh must not hand out the old token');
      assert.equal(p.calls.filter(c => c === '/refresh_access_token').length, 1);
      const a = ig.accounts(u)[0];
      assert.equal(a.active, false);
      assert.ok(!JSON.stringify(ig.status(u)).includes('PRIVATE_PROVIDER_DETAIL'));
      assert.equal(await ig.token(u), null);
      assert.equal(
        p.calls.filter(c => c === '/refresh_access_token').length,
        1,
        'no second refresh after rejection'
      );
    } finally {
      s.close();
    }
  }
});

test('rate limit, server error or network failure on refresh keeps the current token until it expires; one request each', async () => {
  for (const refresh of [
    () => new Response('{}', { status: 429 }),
    () => new Response('{}', { status: 503 }),
    () => {
      throw new TypeError('network down');
    },
  ]) {
    const p = provider({ refresh });
    const { s, u, ig, clock } = await connected(p);
    try {
      clock.t += 55 * DAY;
      assert.equal(await ig.token(u), 'long-1');
      assert.equal(ig.accounts(u)[0].active, true);
      assert.equal(p.calls.filter(c => c === '/refresh_access_token').length, 1);
    } finally {
      s.close();
    }
  }
});

test('provider expiry values are bounded: never later than 60 days, invalid values keep the documented 60-day default', async () => {
  for (const [value, maxDays] of [
    [1e12, 60],
    ['1e400', 60],
    [3600, 1 / 24],
    ['abc', 60],
    [-5, 60],
    [5184000, 60],
  ] as const) {
    const p = provider({ longExpires: value });
    const { s, u, ig, clock } = await connected(p);
    try {
      const a = ig.accounts(u)[0],
        days = (Date.parse(a.expiresAt) - clock.t) / DAY;
      assert.ok(
        Number.isFinite(days) && days > 0 && days <= 60 + 1e-9,
        `${String(value)} -> ${days}`
      );
      assert.ok(Math.abs(days - maxDays) < 1e-6, `${String(value)} -> ${days}`);
    } finally {
      s.close();
    }
  }
});
