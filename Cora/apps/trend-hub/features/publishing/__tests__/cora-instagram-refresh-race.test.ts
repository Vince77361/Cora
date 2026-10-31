import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { InstagramConnections, unseal } from '@/features/publishing/services/instagram-connect';
// Mock provider only; ENV values are synthetic fixtures. Each refresh waits for an explicit release so the race is deterministic.
const ENV = {
  CORA_ORIGIN: 'https://cora.example',
  CORA_IG_APP_ID: '990001',
  CORA_IG_APP_SECRET: 'synthetic-app-secret',
  CORA_IG_REDIRECT_URI: 'https://cora.example/api/cora/connect/instagram/callback',
  CORA_SECRET_KEY: 'synthetic-key',
};
const DAY = 86400000,
  IG = '17841400000000001';
function harness() {
  const pending: ((r: Response) => void)[] = [];
  let longCount = 0;
  const calls: string[] = [];
  const f = (async (url: string) => {
    const u = new URL(url);
    calls.push(u.pathname);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (u.host === 'api.instagram.com')
      return ok({ data: [{ access_token: 'short', user_id: '1789' }] });
    if (u.pathname === '/access_token')
      return ok({ access_token: 'long-' + ++longCount, expires_in: 5184000 });
    if (u.pathname === '/refresh_access_token')
      return new Promise<Response>(resolve => pending.push(resolve));
    if (u.pathname.endsWith('/me')) return ok({ user_id: IG, username: 'synthetic_books' });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const clock = { t: Date.UTC(2026, 9, 3, 3) },
    s = new CoraStore(':memory:'),
    u = s.signup(`race-${Math.random()}@synthetic.test`, 'synthetic-password').id;
  const ig = s.module(
    'instagram-connect',
    db => new InstagramConnections(db, ENV, f, () => clock.t)
  );
  const connect = async () => {
    const url = new URL(ig.start(u));
    await ig.finish(u, 'code', url.searchParams.get('state'));
  };
  const stored = () =>
    s.module(
      'peek',
      db => () =>
        db
          .prepare(
            'SELECT token,expires_at FROM ig_accounts WHERE user_id=? AND ig_user_id=? AND deleted_at IS NULL'
          )
          .get(u, IG) as { token: string; expires_at: number } | undefined
    )();
  const tick = () => new Promise(r => setImmediate(r));
  const release = (i: number, r: Response) => pending[i](r);
  const ok = (token: string) =>
    new Response(JSON.stringify({ access_token: token, expires_in: 5184000 }), { status: 200 });
  return { s, u, ig, clock, connect, stored, tick, release, ok, pending, calls };
}
const reject = () =>
  new Response(JSON.stringify({ error: { message: 'PRIVATE_PROVIDER_DETAIL' } }), { status: 400 });

test('disconnect while a refresh is pending: neither a late token nor a late rejection revives or touches the account', async () => {
  for (const late of [
    (h: ReturnType<typeof harness>) => h.ok('late-refreshed-token'),
    () => reject(),
    () => new Response('{}', { status: 429 }),
  ]) {
    const h = harness();
    try {
      await h.connect();
      h.clock.t += 55 * DAY;
      const p = h.ig.token(h.u);
      await h.tick();
      assert.equal(h.ig.disconnect(h.u), true);
      h.release(0, late(h));
      assert.equal(await p, null);
      assert.equal(h.ig.accounts(h.u).length, 0);
      assert.equal(h.stored(), undefined);
    } finally {
      h.s.close();
    }
  }
});

test('reconnect while an old refresh is pending: the newer connection token is kept and returned; old success or rejection is discarded', async () => {
  for (const late of [(h: ReturnType<typeof harness>) => h.ok('stale-refresh'), () => reject()]) {
    const h = harness();
    try {
      await h.connect();
      h.clock.t += 55 * DAY;
      const p = h.ig.token(h.u);
      await h.tick();
      await h.connect();
      const newer = h.stored()!;
      assert.equal(unseal(newer.token, ENV.CORA_SECRET_KEY), 'long-2');
      h.release(0, late(h));
      assert.equal(await p, 'long-2');
      const after = h.stored()!;
      assert.equal(after.token, newer.token);
      assert.equal(after.expires_at, newer.expires_at);
      assert.equal(h.ig.accounts(h.u)[0].active, true);
    } finally {
      h.s.close();
    }
  }
});

test('two overlapping refreshes: the first success wins; a later rejection of the old token cannot expire the replaced token', async () => {
  const h = harness();
  try {
    await h.connect();
    h.clock.t += 55 * DAY;
    const a = h.ig.token(h.u),
      b = h.ig.token(h.u);
    await h.tick();
    assert.equal(h.pending.length, 2);
    h.release(0, h.ok('refreshed-a'));
    assert.equal(await a, 'refreshed-a');
    h.release(1, reject());
    assert.equal(await b, 'refreshed-a');
    assert.equal(unseal(h.stored()!.token, ENV.CORA_SECRET_KEY), 'refreshed-a');
    assert.equal(h.ig.accounts(h.u)[0].active, true);
    assert.equal(
      h.calls.filter(c => c === '/refresh_access_token').length,
      2,
      'no automatic retry beyond the two requested reads'
    );
  } finally {
    h.s.close();
  }
});

test('expiry crossing while a refresh is pending: a failed or rate-limited refresh does not hand out the expired token', async () => {
  for (const late of [
    () => new Response('{}', { status: 429 }),
    () => new Response('{}', { status: 503 }),
  ]) {
    const h = harness();
    try {
      await h.connect();
      h.clock.t += 55 * DAY;
      const p = h.ig.token(h.u);
      await h.tick();
      h.clock.t += 6 * DAY;
      h.release(0, late());
      assert.equal(await p, null);
      assert.equal(h.ig.accounts(h.u)[0].active, false);
    } finally {
      h.s.close();
    }
  }
  const h = harness();
  try {
    await h.connect();
    h.clock.t += 55 * DAY;
    const p = h.ig.token(h.u);
    await h.tick();
    h.clock.t += 6 * DAY;
    h.release(0, h.ok('refreshed-in-time'));
    assert.equal(await p, 'refreshed-in-time');
    assert.equal(h.ig.accounts(h.u)[0].active, true);
  } finally {
    h.s.close();
  }
});
