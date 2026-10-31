import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { InstagramConnections } from '../lib/cora/instagram-connect';
import { ClientAccounts } from '../lib/cora/client-accounts';
import { previewInstagramSnapshot } from '../lib/cora/instagram-snapshot';
import { strategyModule, strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy } from '../lib/cora/strategy-model';

// Deterministic deferred provider refresh and snapshot transport, both injected.
// No network, real OAuth or existing account data is used.
const DAY = 86400000,
  IG = '17841400000000001';
const ENV = {
  CORA_ORIGIN: 'https://cora.example',
  CORA_IG_APP_ID: '990001',
  CORA_IG_APP_SECRET: 'synthetic-secret',
  CORA_IG_REDIRECT_URI: 'https://cora.example/api/cora/connect/instagram/callback',
  CORA_SECRET_KEY: 'synthetic-key',
};
const ok = (body: unknown) => new Response(JSON.stringify(body));
async function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('preflight@synthetic.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '합성',
    audience: '담당자',
    goal: '근거 확인',
    voice: '차분',
    visualRules: '여백',
    pillars: '정보',
    avoid: '보장',
    accent: '#205b4a',
  });
  let now = Date.UTC(2026, 7, 5),
    release!: (r: Response) => void,
    started!: () => void;
  const refreshing = new Promise<void>(resolve => {
    started = resolve;
  });
  const refreshCalls: string[] = [],
    snapshotCalls: string[] = [];
  const provider = (async (url: string) => {
    const u = new URL(url);
    if (u.hostname === 'api.instagram.com') return ok({ access_token: 'short', user_id: IG });
    if (u.pathname === '/access_token')
      return ok({ access_token: 'synthetic-old', expires_in: 5184000 });
    if (u.pathname === '/refresh_access_token') {
      refreshCalls.push(u.pathname);
      started();
      return new Promise<Response>(resolve => {
        release = resolve;
      });
    }
    if (u.pathname.endsWith('/me')) return ok({ user_id: IG, username: 'synthetic' });
    throw new Error('Unexpected mock provider path');
  }) as typeof fetch;
  const ig = s.module('preflight-ig', db => new InstagramConnections(db, ENV, provider, () => now));
  const start = new URL(ig.start(owner.id));
  await ig.finish(owner.id, 'synthetic-code', start.searchParams.get('state'));
  const accounts = s.module('preflight-accounts', db => new ClientAccounts(db, s, ig));
  const binding = accounts.bind(owner.id, client.id, IG, null);
  strategyModule(s);
  strategyAction(s, owner.id, client.id, { action: 'save', version: 0, draft: emptyStrategy() });
  now += 55 * DAY;
  const transport = (async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    assert.equal(u.hostname, 'graph.instagram.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-refreshed');
    snapshotCalls.push(u.pathname);
    return ok(
      u.pathname.endsWith('/media')
        ? {
            data: [
              {
                id: '123',
                media_type: 'IMAGE',
                permalink: 'https://www.instagram.com/p/synthetic/',
                timestamp: '2026-08-20T00:00:00Z',
                like_count: 0,
                comments_count: 4,
              },
            ],
          }
        : { user_id: IG, username: 'synthetic', followers_count: 100 }
    );
  }) as typeof fetch;
  const d = { ig, accounts, key: ENV.CORA_SECRET_KEY, transport, now: () => now };
  const input = {
    periodStart: '2026-08-01T00:00:00Z',
    periodEnd: '2026-08-31T23:59:59Z',
    timezone: 'UTC',
    theme: '정보',
    limit: 20,
    version: 1,
    binding: { accountId: binding.accountId, version: binding.version },
  };
  const db = s.module('preflight-peek', db => db);
  const snapshot = () => ({
    // D112: 조회 수 기록(cora_ig_lookups)은 미리보기도 남기는 것이 맞다.
    schema: db
      .prepare(
        "SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE tbl_name<>'cora_ig_lookups' ORDER BY type,name"
      )
      .all(),
    tables: Object.fromEntries(
      (
        db
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT IN ('ig_accounts','cora_ig_lookups') ORDER BY name"
          )
          .all() as { name: string }[]
      ).map(({ name }) => [
        name,
        db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all(),
      ])
    ),
  });
  return {
    s,
    owner,
    client,
    ig,
    accounts,
    binding,
    input,
    d,
    refreshing,
    refreshCalls,
    snapshotCalls,
    snapshot,
    release: () => release(ok({ access_token: 'synthetic-refreshed', expires_in: 5184000 })),
  };
}
for (const change of ['unbind', 'rebind', 'profile'] as const)
  test(
    'snapshot preflight blocks ' +
      change +
      ' during token refresh before any profile/media request',
    async () => {
      const f = await setup();
      try {
        const pending = previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
        const rejection = assert.rejects(pending, /CONFLICT/);
        await f.refreshing;
        if (change === 'unbind') f.accounts.unbind(f.owner.id, f.client.id, f.input.binding);
        else if (change === 'rebind') f.accounts.bind(f.owner.id, f.client.id, IG, f.input.binding);
        else
          strategyAction(f.s, f.owner.id, f.client.id, {
            action: 'save',
            version: 1,
            draft: {
              ...emptyStrategy(),
              answers: { ...emptyStrategy().answers, goal: '명시 변경' },
            },
          });
        const before = f.snapshot();
        f.release();
        await rejection;
        assert.equal(f.refreshCalls.length, 1);
        assert.equal(
          f.snapshotCalls.length,
          0,
          'stale context must stop before new snapshot reads'
        );
        assert.deepEqual(
          f.snapshot(),
          before,
          'apart from the completed token refresh, all initialized rows and schema are preserved'
        );
        assert.equal(
          f.ig.accounts(f.owner.id)[0].active,
          true,
          'refresh itself stays valid; no rollback of completed provider work'
        );
      } finally {
        f.s.close();
      }
    }
  );
test('disconnect while token refresh waits blocks snapshot collection and does not revive the account', async () => {
  const f = await setup();
  try {
    const pending = previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    const rejection = assert.rejects(pending, /다시 승인/);
    await f.refreshing;
    f.ig.disconnect(f.owner.id, IG);
    const before = f.snapshot();
    f.release();
    await rejection;
    assert.equal(f.refreshCalls.length, 1);
    assert.equal(f.snapshotCalls.length, 0);
    assert.deepEqual(f.snapshot(), before);
    assert.deepEqual(f.ig.accounts(f.owner.id), []);
  } finally {
    f.s.close();
  }
});
test('unchanged context after token refresh still previews exact metadata without saving or retrying', async () => {
  const f = await setup();
  try {
    const before = f.snapshot(),
      state = strategyState(f.s, f.owner.id, f.client.id);
    const pending = previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    await f.refreshing;
    f.release();
    const result = await pending;
    assert.equal(f.refreshCalls.length, 1);
    assert.equal(
      f.snapshotCalls.filter(p => !p.endsWith('/insights')).length,
      2,
      'one profile and one media read, no retry'
    );
    assert(
      f.snapshotCalls.filter(p => p.endsWith('/insights')).length <=
        result.snapshot.posts.length * 5,
      'insight reads stay bounded per post'
    );
    assert.equal(result.version, 1);
    assert.deepEqual(result.binding, f.input.binding);
    assert.equal(result.snapshot.posts[0].likes, 0);
    assert.equal(result.snapshot.posts[0].views, null);
    assert.equal(result.snapshot.origin?.accountId, IG);
    assert.equal(result.snapshot.source, 'official_api');
    assert.equal(JSON.stringify(result).includes('synthetic-refreshed'), false);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.client.id), state);
    assert.deepEqual(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
