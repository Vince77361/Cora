import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  instagramOAuthConfig,
  instagramRequestMatches,
  requireInstagramRequest,
} from '@/features/publishing/services/instagram-oauth-config';
import { instagramReadiness } from '@/features/publishing/services/instagram-readiness';
import { integrationStatus } from '../services/integrations';
import { InstagramConnections, seal } from '@/features/publishing/services/instagram-connect';
import { CoraStore } from '@/lib/db/store';
const env = {
  CORA_IG_APP_ID: '900123',
  CORA_IG_APP_SECRET: 'synthetic-secret',
  CORA_SECRET_KEY: 'synthetic-key',
  CORA_ORIGIN: 'https://cora.example',
  CORA_IG_REDIRECT_URI: 'https://cora.example/api/cora/connect/instagram/callback',
};
const address = {
  url: 'http://localhost:3210/api/cora/connect/instagram?json=1',
  host: 'cora.example',
  origin: null,
  referer: 'https://cora.example/workspace',
};
function fixture(config: Record<string, string>) {
  const s = new CoraStore(':memory:'),
    u = s.signup('oauth-config@synthetic.test', 'synthetic-password');
  let requests = 0;
  const ig = s.module(
    'config-test-ig',
    db =>
      new InstagramConnections(db, config, (async () => {
        requests++;
        return new Response('{}');
      }) as typeof fetch)
  );
  return {
    s,
    u,
    ig,
    requests: () => requests,
    states: () =>
      s.module(
        'state-count',
        db => () => db.prepare('SELECT COUNT(*) AS n FROM ig_oauth_states').get() as { n: number }
      )(),
  };
}
test('invalid nonempty OAuth configuration cannot create states or initiate provider requests', async () => {
  const bad = [
    { CORA_IG_APP_ID: 'not-an-id' },
    { CORA_IG_APP_ID: ' 123 ' },
    { CORA_IG_REDIRECT_URI: 'http://cora.example/api/cora/connect/instagram/callback' },
    { CORA_IG_REDIRECT_URI: 'https://cora.example/wrong' },
    {
      CORA_IG_REDIRECT_URI:
        'https://u:synthetic-secret@cora.example/api/cora/connect/instagram/callback',
    },
    { CORA_IG_REDIRECT_URI: env.CORA_IG_REDIRECT_URI + '?token=synthetic-secret' },
    { CORA_IG_REDIRECT_URI: env.CORA_IG_REDIRECT_URI + '#fragment' },
    { CORA_ORIGIN: 'https://cora.example/' },
    { CORA_ORIGIN: 'https://cora.example/workspace' },
    { CORA_ORIGIN: 'https://u:synthetic-secret@cora.example' },
    { CORA_ORIGIN: 'https://cora.example?token=synthetic-secret' },
    { CORA_ORIGIN: 'https://other.example' },
    { CORA_ORIGIN: '' },
  ];
  for (const change of bad) {
    const f = fixture({ ...env, ...change });
    try {
      assert.equal(instagramReadiness({ ...env, ...change }).localConfigReady, false);
      assert.equal(f.ig.status(f.u.id).configured, false);
      assert.throws(
        () => f.ig.start(f.u.id),
        e =>
          e instanceof Error &&
          'status' in e &&
          e.status === 503 &&
          !e.message.includes('synthetic-secret')
      );
      await assert.rejects(() => f.ig.finish(f.u.id, 'code', 'state'), /연결 설정/);
      assert.equal(f.states().n, 0);
      assert.equal(f.requests(), 0);
    } finally {
      f.s.close();
    }
  }
});
test('callback configuration mistakes preserve pending states and connected rows without provider calls', async () => {
  const changed = { ...env },
    f = fixture(changed);
  try {
    const state = new URL(f.ig.start(f.u.id)).searchParams.get('state')!;
    changed.CORA_ORIGIN = 'https://wrong.example';
    await assert.rejects(() => f.ig.finish(f.u.id, 'synthetic-code', state), /CORA_ORIGIN/);
    assert.equal(f.states().n, 1);
    assert.equal(f.requests(), 0);
    assert.equal(f.ig.accounts(f.u.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('entry validation uses actual target Host, rejects local/cross-origin requests and ignores forwarded overrides', () => {
  assert.equal(
    instagramRequestMatches(env, address),
    true,
    'same-origin browser behind Next normalized localhost URL'
  );
  assert.equal(
    instagramRequestMatches(env, {
      ...address,
      referer: null,
      url: 'https://cora.example/api/cora/connect/instagram',
    }),
    true
  );
  for (const change of [
    { host: '127.0.0.1:3210' },
    { host: 'evil.example' },
    { host: null },
    { origin: 'https://other.example' },
    { referer: 'http://cora.example/workspace' },
    { referer: 'https://other.example/workspace' },
    { referer: 'bad-url' },
    { referer: null },
  ]) {
    const r = { ...address, ...change };
    assert.equal(instagramRequestMatches(env, r), false);
    assert.throws(
      () => requireInstagramRequest(env, r),
      e => e instanceof Error && 'status' in e && e.status === 403
    );
  }
  assert.equal(
    instagramRequestMatches(env, {
      ...address,
      host: 'evil.example',
      'x-forwarded-host': 'cora.example',
    } as typeof address),
    false
  );
  assert.equal(instagramReadiness(env, address).localConfigReady, true);
  assert.equal(
    instagramReadiness(env, { ...address, host: 'localhost:3210' }).checks.find(
      c => c.id === 'entry'
    )?.ready,
    false
  );
});
test('configuration and entry reports never expose values or claim authorization, TLS, or publishing verification', () => {
  const config = instagramOAuthConfig(env),
    report = instagramReadiness(env, address);
  assert.equal(config.configured, true);
  assert.deepEqual(config.missing, []);
  assert.deepEqual(config.invalid, []);
  assert.equal(report.accountAuthorizationVerified, false);
  assert.equal(report.livePublishingEnabled, false);
  for (const value of Object.values(env))
    assert(!JSON.stringify({ config, report }).includes(value));
  const f = fixture({});
  try {
    assert.throws(() => f.ig.start(f.u.id), /CORA_ORIGIN/);
    assert.deepEqual(new Set(f.ig.status(f.u.id).missing), new Set(Object.keys(env)));
    assert.equal(f.requests(), 0);
  } finally {
    f.s.close();
  }
});

test('stricter OAuth preparation does not disable or rewrite an existing unexpired encrypted account', async () => {
  const changed = { ...env, CORA_ORIGIN: '' },
    f = fixture(changed);
  try {
    const token = seal('synthetic-token', env.CORA_SECRET_KEY);
    f.s.module('seed-account', db =>
      db
        .prepare(
          'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes) VALUES (?,?,?,?,?,?,?,?)'
        )
        .run(
          f.u.id,
          '999',
          'synthetic_account',
          token,
          Date.now() + 30 * 86400000,
          Date.now(),
          Date.now(),
          ''
        )
    );
    assert.equal(f.ig.status(f.u.id).configured, false);
    assert.equal(f.ig.status(f.u.id).connected, true);
    assert.equal(await f.ig.token(f.u.id, '999'), 'synthetic-token');
    assert.equal(f.requests(), 0);
    assert.equal(
      f.s.module(
        'read-encrypted',
        db => db.prepare('SELECT token FROM ig_accounts').get() as { token: string }
      ).token,
      token
    );
    assert.equal(
      integrationStatus(changed).find(x => x.id === 'instagram-login')?.configured,
      false
    );
    assert.equal(
      integrationStatus({ ...env, CORA_ORIGIN: 'https://other.example' }).find(
        x => x.id === 'instagram-login'
      )?.configured,
      false
    );
    assert.equal(integrationStatus(env).find(x => x.id === 'instagram-login')?.configured, true);
  } finally {
    f.s.close();
  }
});
