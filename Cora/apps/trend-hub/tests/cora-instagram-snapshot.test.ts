import { releaseDenial } from '../lib/cora/release';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectInstagramSnapshot,
  previewInstagramSnapshot,
  acceptInstagramSnapshot,
  type InstagramPreview,
} from '../lib/cora/instagram-snapshot';
import { CoraStore } from '../lib/cora/store';
import { InstagramConnections } from '../lib/cora/instagram-connect';
import { ClientAccounts } from '../lib/cora/client-accounts';
import { strategyModule, strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, validateSnapshot } from '../lib/cora/strategy-model';
import { strategyReportHtml } from '../lib/cora/strategy-report';
const now = Date.parse('2026-10-09T12:00:00Z'),
  key = 'synthetic-key-only';
const opts = {
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-10-01T00:00:00Z',
  timezone: 'UTC',
  theme: '교육',
  limit: 20,
};
const row = (id = '123') => ({
  id,
  media_type: 'CAROUSEL_ALBUM',
  permalink: 'https://www.instagram.com/p/test' + id + '/',
  timestamp: '2026-09-15T00:00:00Z',
  like_count: 0,
  comments_count: 4,
});
const ok = (v: unknown) => new Response(JSON.stringify(v));
function transport(calls: string[], page: unknown = { data: [row()] }) {
  return (async (url: string, init?: RequestInit) => {
    calls.push(url);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-token');
    assert.equal(new URL(url).host, 'graph.instagram.com');
    assert.equal(new URL(url).searchParams.has('access_token'), false);
    return ok(
      url.includes('/media?')
        ? page
        : { user_id: '999', username: 'synthetic_account', followers_count: 100 }
    );
  }) as typeof fetch;
}
async function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('snapshot@synthetic.test', 'synthetic-password'),
    other = s.signup('other@synthetic.test', 'synthetic-password'),
    client = s.clients.save(owner.id, {
      name: '합성',
      audience: '실무',
      goal: '도움',
      voice: '간결',
      visualRules: '여백',
      pillars: '교육',
      avoid: '보장',
      accent: '#205b4a',
    });
  const env = {
    CORA_ORIGIN: 'https://example.com',
    CORA_IG_APP_ID: '123',
    CORA_IG_APP_SECRET: 'synthetic',
    CORA_IG_REDIRECT_URI: 'https://example.com/api/cora/connect/instagram/callback',
    CORA_SECRET_KEY: key,
  };
  const ig = s.module(
    'snapshot-test-ig',
    db =>
      new InstagramConnections(
        db,
        env,
        (async (url: string) =>
          ok(
            url.includes('/oauth/access_token')
              ? { access_token: 'short', user_id: '999' }
              : url.includes('/access_token?')
                ? { access_token: 'synthetic-token', expires_in: 5184000 }
                : { user_id: '999', username: 'synthetic_account' }
          )) as typeof fetch,
        () => now
      )
  );
  const start = ig.start(owner.id);
  await ig.finish(owner.id, 'test-code', new URL(start).searchParams.get('state')!);
  const accounts = s.module('snapshot-test-accounts', db => new ClientAccounts(db, s, ig)),
    binding = accounts.bind(owner.id, client.id, '999', null);
  strategyModule(s);
  strategyAction(s, owner.id, client.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: {
        audience: '読者',
        promise: '資料',
        goal: 'help',
        kpi: '保存',
        capacity: 'card',
        boundaries: 'fact',
      },
      knowledge: [
        {
          id: 'k',
          title: '合成',
          text: 'This is synthetic information for testing only.',
          url: '',
          enabled: true,
        },
      ],
    },
  });
  strategyAction(s, owner.id, client.id, {
    action: 'confirm',
    version: 1,
    brandVersion: client.version,
  });
  const calls: string[] = [],
    d = { ig, accounts, key, transport: transport(calls), now: () => now };
  return {
    s,
    owner,
    other,
    client,
    binding,
    d,
    calls,
    input: {
      ...opts,
      version: 1,
      binding: { accountId: binding.accountId, version: binding.version },
    },
  };
}
test('official collection preserves observed zero, missing values and provenance without private metrics', async () => {
  const calls: string[] = [],
    snap = await collectInstagramSnapshot('999', 'synthetic-token', opts, transport(calls), now);
  assert.equal(calls.length, 2);
  assert.equal(snap.source, 'official_api');
  assert.equal(snap.accountType, 'professional');
  assert.equal(snap.posts[0].likes, 0);
  assert.equal(snap.posts[0].views, null);
  assert.equal(snap.origin?.examined, 1);
  assert.equal(snap.origin?.partial, false);
  assert.equal(JSON.stringify(snap).includes('synthetic-token'), false);
  assert.deepEqual(validateSnapshot(snap), snap);
});
test('bounded pages use cursors and ignore hostile next URL; repeated cursor and row are partial', async () => {
  let n = 0;
  const calls: string[] = [],
    t = transport(calls);
  const custom = (async (url: string, init?: RequestInit) =>
    url.includes('/media?')
      ? (calls.push(url),
        ok({
          data: [row(String(++n)), row('bad')],
          paging: {
            next: 'https://evil.invalid/steal?access_token=synthetic-token',
            cursors: { after: 'repeat' },
          },
        }))
      : t(url, init)) as typeof fetch;
  const snap = await collectInstagramSnapshot('999', 'synthetic-token', opts, custom, now);
  assert.equal(snap.origin?.pages, 2);
  assert.equal(snap.origin?.partial, true);
  assert.equal(snap.posts.length, 2);
  assert(calls.every(x => new URL(x).host === 'graph.instagram.com'));
  assert(calls[2].includes('after=repeat'));
});
test('limit and invalid/out-of-range/duplicate media keep honest partial count', async () => {
  const result = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...opts, limit: 1 },
    transport([], {
      data: [
        row(),
        row(),
        { ...row('124'), permalink: 'https://evil.invalid/' },
        { ...row('125'), timestamp: '2025-01-01T00:00:00Z' },
        row('126'),
      ],
    }),
    now
  );
  assert.equal(result.posts.length, 1);
  assert.equal(result.origin?.examined, 5);
  assert(result.origin?.partial);
  assert(result.origin?.warnings.some(x => x.includes('2개')));
});
test('profile mismatch and provider failures never expose raw credential-bearing errors', async () => {
  await assert.rejects(
    () =>
      collectInstagramSnapshot(
        '999',
        'synthetic-token',
        opts,
        (async () => ok({ user_id: '888', username: 'bad' })) as typeof fetch,
        now
      ),
    /응답 계정/
  );
  await assert.rejects(
    () =>
      collectInstagramSnapshot(
        '999',
        'synthetic-token',
        opts,
        (async () =>
          new Response('synthetic-token provider error', { status: 403 })) as typeof fetch,
        now
      ),
    e => e instanceof Error && !e.message.includes('synthetic-token')
  );
  await assert.rejects(
    () =>
      collectInstagramSnapshot(
        '999',
        'synthetic-token',
        opts,
        (async () => {
          throw new Error('synthetic-token');
        }) as typeof fetch,
        now
      ),
    /자동 재시도하지/
  );
});
test('preview is read-only; accepted receipt preserves facts, earlier snapshots and immutable brief', async () => {
  const f = await setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.client.id),
      p = await previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.client.id), before);
    const saved = acceptInstagramSnapshot(
      f.s,
      f.owner.id,
      f.client.id,
      { version: 1, receipt: p.receipt },
      f.d
    );
    assert.equal(saved.profile.version, 2);
    assert.deepEqual(saved.profile.draft.answers, before.profile.draft.answers);
    assert.deepEqual(saved.profile.draft.knowledge, before.profile.draft.knowledge);
    assert.equal(saved.profile.draft.snapshots[0].source, 'official_api');
    assert.deepEqual(strategyState(f.s, f.owner.id, f.client.id).briefs, before.briefs);
    assert.match(strategyReportHtml(f.s, f.owner.id, f.client.id), /공식 Instagram API 수집 기록/);
    assert.throws(
      () =>
        acceptInstagramSnapshot(
          f.s,
          f.owner.id,
          f.client.id,
          { version: 1, receipt: p.receipt },
          f.d
        ),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('tampered, expired and foreign actor/client receipts cannot save', async () => {
  const f = await setup();
  try {
    const p = await previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    for (const [actor, client, receipt, d] of [
      [f.owner.id, f.client.id, p.receipt + 'x', f.d],
      [f.other.id, f.client.id, p.receipt, f.d],
      [f.owner.id, 'foreign', p.receipt, f.d],
      [f.owner.id, f.client.id, p.receipt, { ...f.d, now: () => now + 600001 }],
    ] as const)
      assert.throws(() => acceptInstagramSnapshot(f.s, actor, client, { version: 1, receipt }, d));
    assert.equal(strategyState(f.s, f.owner.id, f.client.id).profile.version, 1);
  } finally {
    f.s.close();
  }
});
test('binding changes/disconnect while fetching or before acceptance block late writes', async () => {
  const f = await setup();
  try {
    const p = await previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    f.d.accounts.unbind(f.owner.id, f.client.id, f.input.binding);
    assert.throws(
      () =>
        acceptInstagramSnapshot(
          f.s,
          f.owner.id,
          f.client.id,
          { version: 1, receipt: p.receipt },
          f.d
        ),
      /CONFLICT/
    );
    assert.equal(strategyState(f.s, f.owner.id, f.client.id).profile.version, 1);
  } finally {
    f.s.close();
  }
  const g = await setup();
  try {
    const d = {
      ...g.d,
      transport: (async (url: string, init?: RequestInit) => {
        if (url.includes('/media?')) g.d.accounts.unbind(g.owner.id, g.client.id, g.input.binding);
        return g.d.transport(url, init);
      }) as typeof fetch,
    };
    await assert.rejects(
      () => previewInstagramSnapshot(g.s, g.owner.id, g.client.id, g.input, d),
      /CONFLICT/
    );
  } finally {
    g.s.close();
  }
});
test('manual official provenance forging is rejected, unchanged official snapshots can be reordered/removed', async () => {
  const f = await setup();
  try {
    const p = await previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, f.d);
    const draft = strategyState(f.s, f.owner.id, f.client.id).profile.draft;
    assert.throws(
      () =>
        strategyAction(f.s, f.owner.id, f.client.id, {
          action: 'save',
          version: 1,
          draft: { ...draft, snapshots: [p.snapshot] },
        }),
      /공식 수집 자료/
    );
    acceptInstagramSnapshot(f.s, f.owner.id, f.client.id, { version: 1, receipt: p.receipt }, f.d);
    const after = strategyState(f.s, f.owner.id, f.client.id).profile;
    strategyAction(f.s, f.owner.id, f.client.id, {
      action: 'save',
      version: 2,
      draft: after.draft,
    });
    assert.throws(
      () =>
        strategyAction(f.s, f.owner.id, f.client.id, {
          action: 'save',
          version: 3,
          draft: { ...after.draft, snapshots: [{ ...p.snapshot, followers: 999 }] },
        }),
      /공식 수집 자료/
    );
  } finally {
    f.s.close();
  }
});
test('owner and valid input required before any provider read', async () => {
  const f = await setup();
  try {
    await assert.rejects(
      () => previewInstagramSnapshot(f.s, f.other.id, f.client.id, f.input, f.d),
      /NOT_FOUND/
    );
    await assert.rejects(
      () => previewInstagramSnapshot(f.s, f.owner.id, f.client.id, { ...f.input, limit: 51 }, f.d),
      /상한/
    );
    assert.equal(f.calls.length, 0);
  } finally {
    f.s.close();
  }
});

test('focused release permits only the two explicit Instagram read/import actions', () => {
  assert.equal(
    releaseDenial('/api/cora/strategy', 'POST', { action: 'instagram-preview' }, 'focused'),
    null
  );
  assert.equal(
    releaseDenial('/api/cora/strategy', 'POST', { action: 'instagram-accept' }, 'focused'),
    null
  );
  assert.notEqual(
    releaseDenial('/api/cora/strategy', 'POST', { action: 'instagram-publish' }, 'focused'),
    null
  );
});
test('preview reads post insights when the connection was granted the insights scope', async () => {
  const f = await setup();
  try {
    const insights: string[] = [];
    const d = {
      ...f.d,
      transport: (async (url: string, init?: RequestInit) => {
        if (new URL(url).pathname.endsWith('/insights')) {
          insights.push(url);
          return ok({
            data: [
              { name: 'reach', values: [{ value: 5 }] },
              { name: 'saved', values: [{ value: 0 }] },
              { name: 'shares', values: [{ value: 1 }] },
              { name: 'views', values: [{ value: 9 }] },
            ],
          });
        }
        return f.d.transport(url, init);
      }) as typeof fetch,
    };
    const p = await previewInstagramSnapshot(f.s, f.owner.id, f.client.id, f.input, d);
    assert.equal(insights.length, p.snapshot.posts.length);
    assert(insights.length > 0);
    assert.deepEqual(
      [
        p.snapshot.posts[0].reach,
        p.snapshot.posts[0].saves,
        p.snapshot.posts[0].shares,
        p.snapshot.posts[0].views,
      ],
      [5, 0, 1, 9]
    );
  } finally {
    f.s.close();
  }
});
