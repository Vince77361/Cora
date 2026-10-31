// 인스타 공식 연결: 응답의 account_type으로 비즈니스·크리에이터를 구분해 동급 계정 비교에 넣는다(모르면 프로페셔널·미확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectInstagramSnapshot, igAccountType } from '@/lib/cora/instagram-snapshot';
import { comparePeers, validateSnapshot } from '@/lib/cora/strategy-model';

const now = Date.parse('2026-10-09T12:00:00Z');
const opts = {
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-10-01T00:00:00Z',
  timezone: 'UTC',
  theme: '먹방',
  limit: 20,
};
const rows = [1, 2, 3].map(n => ({
  id: String(100 + n),
  media_type: 'VIDEO',
  media_product_type: 'REELS',
  permalink: `https://www.instagram.com/reel/r${n}/`,
  timestamp: `2026-09-1${n}T00:00:00Z`,
  like_count: 40,
  comments_count: 2,
}));
const transport = (type?: string) =>
  (async (url: string) =>
    new Response(
      JSON.stringify(
        url.includes('/media?')
          ? { data: rows }
          : {
              user_id: '999',
              username: 'eats',
              followers_count: 1000,
              ...(type === undefined ? {} : { account_type: type }),
            }
      )
    )) as typeof fetch;

test('account_type 값을 진단 계정 유형으로 바꾼다', () => {
  assert.equal(igAccountType('BUSINESS'), 'business');
  assert.equal(igAccountType('Business'), 'business');
  assert.equal(igAccountType('MEDIA_CREATOR'), 'creator');
  assert.equal(igAccountType('Media_Creator'), 'creator');
  for (const v of [undefined, null, '', ' PERSONAL', 42])
    assert.equal(igAccountType(v), 'professional');
});

test('공식 수집은 account_type을 요청하고, 확인된 크리에이터는 같은 유형의 비교 계정과 비교된다', async () => {
  const calls: string[] = [];
  const t = (async (url: string) => {
    calls.push(url);
    return transport('MEDIA_CREATOR')(url);
  }) as typeof fetch;
  const snap = await collectInstagramSnapshot('999', 'synthetic-token', opts, t, now);
  assert.match(new URL(calls[0]).searchParams.get('fields')!, /account_type/);
  assert.equal(snap.accountType, 'creator');
  assert.ok(snap.origin!.warnings.some(w => w.includes('크리에이터')));
  const peer = validateSnapshot({
    platform: 'instagram',
    handle: 'peer',
    accountType: 'creator',
    source: 'public_observation',
    observedAt: '2026-10-09T11:00:00Z',
    periodStart: opts.periodStart,
    periodEnd: opts.periodEnd,
    timezone: 'UTC',
    theme: '먹방',
    followers: 1200,
    posts: rows.map(r => ({
      id: 'p' + r.id,
      url: r.permalink.replace('/r', '/p'),
      publishedAt: r.timestamp,
      format: 'reel',
      likes: 50,
      comments: 3,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    })),
  });
  const c = comparePeers(snap, [peer]);
  assert.ok(
    !c.audit[0].reasons.some(r => r.includes('세부 계정 유형 미확인')),
    c.audit[0].reasons.join(',')
  );
});

test('account_type이 없으면 지금처럼 프로페셔널·미확인으로 두고 비교에서 뺀다', async () => {
  const snap = await collectInstagramSnapshot('999', 'synthetic-token', opts, transport(), now);
  assert.equal(snap.accountType, 'professional');
  assert.ok(snap.origin!.warnings.some(w => w.includes('동급 계정 비교에서 빠집니다')));
});
