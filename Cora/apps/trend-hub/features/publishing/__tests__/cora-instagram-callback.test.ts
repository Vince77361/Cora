import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { InstagramConnections } from '@/features/publishing/services/instagram-connect';
import { instagramCallback } from '@/features/publishing/services/instagram-callback';
import {
  instagramReturnNotice,
  instagramReturnPath,
} from '@/features/publishing/services/instagram-return';
const env = {
  CORA_IG_APP_ID: '990002',
  CORA_IG_APP_SECRET: 'synthetic-secret',
  CORA_SECRET_KEY: 'synthetic-key',
  CORA_ORIGIN: 'https://cora.example',
  CORA_IG_REDIRECT_URI: 'https://cora.example/api/cora/connect/instagram/callback',
};
const client = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  otherClient = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
function fixture() {
  const s = new CoraStore(':memory:'),
    user = s.signup('callback@synthetic.test', 'synthetic-password').id,
    other = s.signup('other@synthetic.test', 'synthetic-password').id;
  let calls = 0,
    t = Date.now(),
    owner = true,
    fail = false,
    onRequest = () => {};
  const db = s.module('callback-db', db => db);
  const ig = new InstagramConnections(
    db,
    env,
    (async (url: string) => {
      calls++;
      onRequest();
      if (fail)
        return new Response(JSON.stringify({ error: 'synthetic-secret provider message' }), {
          status: 400,
        });
      const u = new URL(url);
      return new Response(
        JSON.stringify(
          u.host === 'api.instagram.com'
            ? { access_token: 'synthetic-short' }
            : u.pathname === '/access_token'
              ? { access_token: 'synthetic-long', expires_in: 5184000 }
              : { user_id: '123456', username: 'synthetic_brand' }
        )
      );
    }) as typeof fetch,
    () => t
  );
  const owns = (u: string, id: string) => owner && u === user && id === client;
  const state = () => new URL(ig.start(user, 'read', client)).searchParams.get('state')!;
  return {
    s,
    user,
    other,
    ig,
    db,
    owns,
    state,
    calls: () => calls,
    expire: () => {
      t += 11 * 60000;
    },
    revoke: () => {
      owner = false;
    },
    fail: () => {
      fail = true;
    },
    during: (fn: () => void) => {
      onRequest = fn;
    },
  };
}
test('successful callback restores state-bound customer and connections; single-use and no automatic binding', async () => {
  const f = fixture();
  try {
    const state = f.state();
    assert.deepEqual(f.ig.context(f.user, state), { clientId: client });
    const path = await instagramCallback(
      f.ig,
      f.user,
      { state, code: 'synthetic-code', denied: false },
      f.owns,
      env
    );
    const p = new URL(path, 'https://cora.example');
    assert.equal(p.pathname, '/studio');
    assert.equal(p.searchParams.get('view'), 'connections');
    assert.equal(p.searchParams.get('clientId'), client);
    assert.equal(p.searchParams.get('instagram'), 'connected');
    assert.equal(f.calls(), 3);
    assert.equal(f.ig.accounts(f.user).length, 1);
    assert.equal(f.ig.context(f.user, state), null);
    assert.equal(
      await instagramCallback(
        f.ig,
        f.user,
        { state, code: 'synthetic-code', denied: false },
        f.owns,
        env
      ),
      instagramReturnPath('expired')
    );
    assert.equal(f.calls(), 3);
    assert(!path.includes('synthetic'));
    assert(
      !f.db.prepare("SELECT name FROM sqlite_master WHERE name='client_instagram_bindings'").get(),
      'callback never creates or changes a customer binding'
    );
  } finally {
    f.s.close();
  }
});
test('denial consumes only the initiating user state, without provider calls or changing existing accounts', async () => {
  const f = fixture();
  try {
    const old = f.state();
    await f.ig.finish(f.user, 'initial', old);
    const before = f.ig.accounts(f.user),
      state = f.state();
    assert.equal(
      await instagramCallback(f.ig, f.other, { state, code: null, denied: true }, f.owns, env),
      instagramReturnPath('expired')
    );
    assert(f.ig.context(f.user, state));
    assert.equal(
      await instagramCallback(f.ig, f.user, { state, code: null, denied: true }, f.owns, env),
      instagramReturnPath('denied', client)
    );
    assert.equal(f.ig.context(f.user, state), null);
    assert.deepEqual(f.ig.accounts(f.user), before);
    assert.equal(f.calls(), 3);
  } finally {
    f.s.close();
  }
});
test('missing sessions and expired states do not expose the original customer or call the provider', async () => {
  const f = fixture();
  try {
    const state = f.state();
    assert.equal(
      await instagramCallback(
        f.ig,
        null,
        { state, code: 'secret-code', denied: false },
        f.owns,
        env
      ),
      instagramReturnPath('login')
    );
    assert(f.ig.context(f.user, state));
    f.expire();
    assert.equal(
      await instagramCallback(
        f.ig,
        f.user,
        { state, code: 'secret-code', denied: false },
        f.owns,
        env
      ),
      instagramReturnPath('expired')
    );
    assert.equal(f.calls(), 0);
  } finally {
    f.s.close();
  }
});
test('customer ownership changes before exchange or during provider requests prevent token persistence', async () => {
  for (const during of [false, true]) {
    const f = fixture();
    try {
      const state = f.state();
      if (during) f.during(f.revoke);
      else f.revoke();
      assert.equal(
        await instagramCallback(
          f.ig,
          f.user,
          { state, code: 'synthetic-code', denied: false },
          f.owns,
          env
        ),
        instagramReturnPath('client-unavailable')
      );
      assert.equal(f.calls(), during ? 3 : 0);
      assert.equal(f.ig.accounts(f.user).length, 0);
      assert.equal(f.ig.context(f.user, state), null);
    } finally {
      f.s.close();
    }
  }
});
test('configuration errors preserve pending state; provider failures are generic and do not retry', async () => {
  const f = fixture();
  try {
    const state = f.state();
    assert.equal(
      await instagramCallback(
        f.ig,
        f.user,
        { state, code: 'synthetic-code', denied: false },
        f.owns,
        { ...env, CORA_ORIGIN: '' }
      ),
      instagramReturnPath('setup', client)
    );
    assert(f.ig.context(f.user, state));
    assert.equal(f.calls(), 0);
    f.fail();
    const path = await instagramCallback(
      f.ig,
      f.user,
      { state, code: 'synthetic-code', denied: false },
      f.owns,
      env
    );
    assert.equal(path, instagramReturnPath('failed', client));
    assert(!path.includes('synthetic-secret'));
    assert.equal(f.calls(), 1);
    assert.equal(f.ig.accounts(f.user).length, 0);
  } finally {
    f.s.close();
  }
});
test('return links and presentation cannot change customer, redirect externally, or claim verified authorization', () => {
  assert.equal(
    new URL(
      instagramReturnPath('connected', 'https://evil.example'),
      'https://cora.example'
    ).searchParams.get('clientId'),
    null
  );
  const query = new URL(instagramReturnPath('connected', client), 'https://cora.example').search;
  assert.equal(instagramReturnNotice(query, otherClient), null);
  assert.match(instagramReturnNotice(query, client)!.text, /현재 계정 목록/);
  assert.match(instagramReturnNotice(query, client)!.text, /자동 수집하지/);
  assert.equal(instagramReturnNotice('?instagram=secret-error', ''), null);
});
test('legacy pending states gain empty context once and remain usable without invented customer IDs', async () => {
  const s = new CoraStore(':memory:'),
    user = s.signup('legacy-context@synthetic.test', 'synthetic-password').id,
    db = s.module('legacy-context-db', db => db),
    created = Date.now();
  try {
    db.exec(
      "CREATE TABLE ig_oauth_states(state TEXT PRIMARY KEY,user_id TEXT NOT NULL,created INTEGER NOT NULL,scopes TEXT NOT NULL DEFAULT '')"
    );
    db.prepare('INSERT INTO ig_oauth_states VALUES (?,?,?,?)').run(
      'legacy-state',
      user,
      created,
      ''
    );
    const ig = new InstagramConnections(db, env);
    assert.deepEqual(ig.context(user, 'legacy-state'), { clientId: '' });
    const before = db.prepare('SELECT * FROM ig_oauth_states').all();
    new InstagramConnections(db, env);
    assert.deepEqual(db.prepare('SELECT * FROM ig_oauth_states').all(), before);
    assert.throws(() => ig.start(user, 'read', 'not-a-customer'), /고객사 ID/);
    assert.deepEqual(db.prepare('SELECT * FROM ig_oauth_states').all(), before);
    assert.equal(ig.cancel(user, 'legacy-state'), true);
  } finally {
    s.close();
  }
});
