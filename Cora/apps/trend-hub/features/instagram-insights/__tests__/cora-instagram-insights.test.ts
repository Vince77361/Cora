// 인스타 인사이트 수집(권한 확인, 묶음·개별 요청, 경고 문구)의 동작을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectInstagramSnapshot } from '@/lib/cora/instagram-snapshot';
import { INSIGHT_METRICS, insightsGranted } from '../server';
import { validateSnapshot } from '@/lib/cora/strategy-model';

const now = Date.parse('2026-10-09T12:00:00Z');
const base = {
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-10-01T00:00:00Z',
  timezone: 'UTC',
  theme: '교육',
  limit: 20,
};
const row = (id: string, type = 'IMAGE') => ({
  id,
  media_type: type,
  permalink: 'https://www.instagram.com/p/test' + id + '/',
  timestamp: '2026-09-15T00:00:00Z',
  like_count: 3,
  comments_count: 1,
});
const ok = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const lifetime = (values: Record<string, unknown>) => ({
  data: Object.entries(values).map(([name, value]) => ({
    name,
    period: 'lifetime',
    values: [{ value }],
  })),
});
type Handler = (media: string, metrics: string[]) => Response;
/** Synthetic Graph API: profile, one media page, and per-media insights answered by `insights`. */
function graph(calls: string[], media: unknown[], insights: Handler) {
  return (async (url: string, init?: RequestInit) => {
    calls.push(url);
    const u = new URL(url);
    assert.equal(u.host, 'graph.instagram.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-token');
    assert.equal(u.searchParams.has('access_token'), false);
    assert.equal(init?.redirect, 'error');
    if (u.pathname.endsWith('/insights')) {
      const id = u.pathname.split('/').at(-2)!;
      return insights(id, (u.searchParams.get('metric') ?? '').split(','));
    }
    if (u.pathname.endsWith('/media')) return ok({ data: media });
    return ok({ user_id: '999', username: 'synthetic_account', followers_count: 100 });
  }) as typeof fetch;
}
const insightCalls = (calls: string[]) =>
  calls.filter(c => new URL(c).pathname.endsWith('/insights'));

test('게시물마다 도달·저장·공유·조회를 한 번의 호출로 묻는다', () => {
  assert.deepEqual([...INSIGHT_METRICS], ['reach', 'saved', 'shares', 'views']);
});

test('인사이트 권한이 없으면 지표를 묻지 않고 비공개 지표는 비워 둔다', async () => {
  const calls: string[] = [];
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    base,
    graph(calls, [row('101')], () => {
      throw new Error('must not be called');
    }),
    now
  );
  assert.equal(insightCalls(calls).length, 0);
  assert.equal(snap.posts[0].reach, null);
  assert.equal(snap.posts[0].saves, null);
  assert(
    snap.origin?.warnings.some(w => w.includes('인사이트 권한')),
    'explains why private metrics are empty'
  );
});

test('인사이트 권한이 있으면 게시물마다 도달·저장·공유·조회를 채우고 관측된 0은 0으로 둔다', async () => {
  const calls: string[] = [];
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    graph(calls, [row('101'), row('102', 'VIDEO')], id =>
      ok(
        lifetime(
          id === '101'
            ? { reach: 120, saved: 0, shares: 4, views: 300 }
            : { reach: 50, saved: 2, shares: 0, views: 90 }
        )
      )
    ),
    now
  );
  assert.equal(insightCalls(calls).length, 2);
  for (const c of insightCalls(calls))
    assert.equal(new URL(c).searchParams.get('metric'), 'reach,saved,shares,views');
  const [a, b] = snap.posts;
  assert.deepEqual(
    { reach: a.reach, saves: a.saves, shares: a.shares, views: a.views },
    { reach: 120, saves: 0, shares: 4, views: 300 }
  );
  assert.deepEqual(
    { reach: b.reach, saves: b.saves, shares: b.shares, views: b.views },
    { reach: 50, saves: 2, shares: 0, views: 90 }
  );
  assert.equal(a.likes, 3);
  assert.deepEqual(validateSnapshot(snap), snap);
  assert.equal(JSON.stringify(snap).includes('synthetic-token'), false);
  assert(
    snap.origin?.warnings.some(w => w.includes('인사이트') && w.includes('2개')),
    'reports how many posts have insights'
  );
});

test('lifetime 값뿐 아니라 total_value 응답도 읽는다', async () => {
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    graph([], [row('101')], () =>
      ok({
        data: [
          { name: 'reach', total_value: { value: 7 } },
          { name: 'saved', total_value: { value: 1 } },
          { name: 'shares', total_value: { value: 0 } },
          { name: 'views', total_value: { value: 9 } },
        ],
      })
    ),
    now
  );
  assert.deepEqual(
    {
      reach: snap.posts[0].reach,
      saves: snap.posts[0].saves,
      shares: snap.posts[0].shares,
      views: snap.posts[0].views,
    },
    { reach: 7, saves: 1, shares: 0, views: 9 }
  );
});

test('미디어 종류가 지원하지 않는 지표는 하나씩 다시 묻고 비워 둔다', async () => {
  const calls: string[] = [];
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    graph(calls, [row('101', 'CAROUSEL_ALBUM')], (_id, metrics) =>
      metrics.includes('shares')
        ? ok(
            {
              error: {
                message:
                  '(#100) metric shares is not supported for CAROUSEL_ALBUM; token synthetic-token',
              },
            },
            400
          )
        : ok(
            lifetime(
              Object.fromEntries(metrics.map(m => [m, m === 'reach' ? 11 : m === 'saved' ? 2 : 5]))
            )
          )
    ),
    now
  );
  assert.equal(insightCalls(calls).length, 5, 'one combined call, then one per metric');
  const p = snap.posts[0];
  assert.deepEqual(
    { reach: p.reach, saves: p.saves, shares: p.shares, views: p.views },
    { reach: 11, saves: 2, shares: null, views: 5 }
  );
  assert(
    snap.origin?.warnings.some(w => w.includes('일부 지표')),
    'reports missing metrics'
  );
  assert.equal(
    JSON.stringify(snap).includes('not supported'),
    false,
    'provider error text is never kept'
  );
  assert.equal(JSON.stringify(snap).includes('synthetic-token'), false);
});

test('실패한 게시물이 진단을 막지 않고 형식이 틀린 값은 버린다', async () => {
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    graph([], [row('101'), row('102'), row('103')], id =>
      id === '101'
        ? ok({ error: { message: 'down' } }, 500)
        : id === '102'
          ? ok(lifetime({ reach: -1, saved: '3', shares: 1.5, views: 8 }))
          : new Response('not json')
    ),
    now
  );
  assert.equal(snap.posts.length, 3);
  assert.deepEqual(
    snap.posts.map(p => p.reach),
    [null, null, null]
  );
  assert.equal(snap.posts[1].views, 8);
  assert.equal(snap.posts[1].saves, null);
  assert.equal(snap.posts[1].shares, null);
  assert.deepEqual(validateSnapshot(snap), snap);
});

test('인사이트 네트워크 실패는 흡수하고 요청 수는 제한된다', async () => {
  const calls: string[] = [];
  const media = Array.from({ length: 20 }, (_, i) => row(String(200 + i)));
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    graph(calls, media, () => {
      throw new TypeError('fetch failed');
    }),
    now
  );
  assert.equal(snap.posts.length, 20);
  assert(
    insightCalls(calls).length <= 20 * 5,
    'at most one combined and four single-metric calls per post'
  );
  assert(snap.posts.every(p => p.reach === null));
  assert(snap.origin?.warnings.some(w => w.includes('일부 지표') || w.includes('인사이트')));
});

test('인사이트 요청은 동시에 최대 다섯 개만 실행한다', async () => {
  let active = 0,
    peak = 0;
  const media = Array.from({ length: 12 }, (_, i) => row(String(300 + i)));
  const slow = graph([], media, () => ok(lifetime({ reach: 1, saved: 1, shares: 1, views: 1 })));
  const wrapped = (async (url: string, init?: RequestInit) => {
    if (!url.includes('/insights')) return slow(url, init);
    active++;
    peak = Math.max(peak, active);
    await new Promise(r => setTimeout(r, 5));
    active--;
    return slow(url, init);
  }) as typeof fetch;
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    { ...base, insights: true },
    wrapped,
    now
  );
  assert.equal(snap.posts.length, 12);
  assert(peak <= 5, 'peak concurrency ' + peak);
  assert(peak > 1, 'requests overlap');
});

test('인사이트 권한을 기록한 연결만 허용된 것으로 본다', () => {
  assert.equal(
    insightsGranted(['instagram_business_basic', 'instagram_business_manage_insights']),
    true
  );
  assert.equal(insightsGranted(['instagram_business_basic']), false);
  assert.equal(
    insightsGranted([]),
    false,
    'older rows with unknown scopes are not assumed to have insights'
  );
});
