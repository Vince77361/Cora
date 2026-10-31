// 인플루언서 성과 추적(유비 10/30): 링크를 붙여 넣으면 공개 숫자(TikHub)로, 크리에이터가 연결했으면 인사이트로 수집한다.
// 실제 TikHub·Instagram은 부르지 않는다(가짜 transport).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { seal } from '@/features/publishing/services/instagram-connect';
import { HOUR, DAY } from '@/features/tracking/utils/model';
import { trackingOf } from '@/features/tracking/services/store';
import { trackingTick, refreshPost } from '@/features/tracking/services/tick';
import { trackingState, trackingAction } from '@/features/tracking/services/api';

const NOW = Date.parse('2026-10-30T03:00:00Z'),
  KEY = 'k'.repeat(40);
const ENV = { TIKHUB_KEY: 'tikhub-synthetic', CORA_SECRET_KEY: KEY, CORA_TRACK_DAILY_CALLS: '200' };

/** 가짜 TikHub: 게시물 하나(조회 수는 부를 때마다 늘어난다)와 그 계정 최근 릴스(평소 기준 1,200). */
function fakeTikhub() {
  const calls: string[] = [];
  let views = 5000;
  const reel = (code: string, v: number, ageH: number) => ({
    code,
    play_count: v,
    like_count: 10,
    comment_count: 1,
    taken_at: Math.floor((NOW - ageH * HOUR) / 1000),
    product_type: 'clips',
    user: { username: 'watch.kim' },
  });
  const transport = (async (url: string) => {
    calls.push(url);
    const u = new URL(url),
      json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (u.pathname.endsWith('/fetch_post_info')) {
      views += 1000;
      return json({
        data: {
          data: {
            ...reel(u.searchParams.get('code_or_url')!, views, 30),
            like_count: 420,
            comment_count: 37,
          },
        },
      });
    }
    if (u.pathname.endsWith('/fetch_user_info'))
      return json({
        data: { data: { username: 'watch.kim', full_name: 'Watch Kim', follower_count: 8200 } },
      });
    if (u.pathname.endsWith('/fetch_user_reels'))
      return json({
        data: {
          data: {
            items: [800, 1000, 1200, 1400, 1600].map((v, i) => reel(`r${i}`, v, 72 + i * 24)),
          },
        },
      });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { calls, transport };
}

function setup() {
  const s = new CoraStore(':memory:'),
    a = s.signup('brand@synthetic.test', 'synthetic-password'),
    o = s.signup('other@synthetic.test', 'synthetic-password');
  const c = s.clients.save(a.id, {
    name: '하루시계',
    audience: '',
    goal: '',
    voice: '',
    visualRules: '',
    pillars: '',
    avoid: '',
    accent: '#205b4a',
  });
  const t = trackingOf(s);
  return { s, a, o, c, t };
}

test('묶음과 게시물: 같은 게시물은 한 번, 다른 사용자와 섞이지 않는다', () => {
  const f = setup();
  const st = trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'create-group', name: '10월 시계 협찬' },
    NOW,
    ENV
  );
  const g = st.groups[0];
  assert.equal(g.name, '10월 시계 협찬');
  trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'add-post', groupId: g.id, url: 'https://www.instagram.com/reel/DRhvwVLAHAG/' },
    NOW,
    ENV
  );
  const again = trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    {
      action: 'add-post',
      groupId: g.id,
      url: 'https://www.instagram.com/reel/DRhvwVLAHAG/?igsh=x',
    },
    NOW,
    ENV
  );
  assert.equal(again.groups[0].posts.length, 1);
  assert.throws(() => trackingState(f.s, f.o.id, f.c.id, ENV), /찾을 수|소유자|NOT_FOUND/);
  assert.throws(
    () =>
      trackingAction(
        f.s,
        f.a.id,
        f.c.id,
        { action: 'add-post', groupId: g.id, url: 'https://www.instagram.com/watch.kim/' },
        NOW,
        ENV
      ),
    /게시물/
  );
});

test('공개 숫자 수집: 조회·좋아요·댓글, 평소 기준(중앙값 1,200)으로 배수, 다음 갱신은 게시 30시간 뒤라 1시간 뒤', async () => {
  const f = setup(),
    tk = fakeTikhub();
  const g = trackingAction(f.s, f.a.id, f.c.id, { action: 'create-group', name: '협찬' }, NOW, ENV)
    .groups[0];
  trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'add-post', groupId: g.id, url: 'DRhvwVLAHAG' },
    NOW,
    ENV
  );
  const done = await trackingTick(f.s, { env: ENV, transport: tk.transport, now: () => NOW });
  assert.equal(done.collected, 1);
  const p = trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].posts[0];
  assert.equal(p.username, 'watch.kim');
  assert.equal(p.source, 'public');
  assert.deepEqual(
    [p.latest!.views, p.latest!.likes, p.latest!.comments, p.latest!.reach],
    [6000, 420, 37, null]
  );
  assert.equal(p.baseline, 1200);
  assert.equal(p.multiple, 5);
  assert.equal(p.nextPollAt, new Date(NOW + HOUR).toISOString());
  // 시각이 안 됐으면 다시 부르지 않는다
  const before = tk.calls.length;
  await trackingTick(f.s, { env: ENV, transport: tk.transport, now: () => NOW + 10 * 60_000 });
  assert.equal(tk.calls.length, before);
  // 한 시간 뒤: 새 시점이 쌓여 추이가 된다(기준선은 하루 동안 다시 부르지 않음)
  await trackingTick(f.s, { env: ENV, transport: tk.transport, now: () => NOW + HOUR + 1 });
  const p2 = trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].posts[0];
  assert.equal(p2.series.length, 2);
  assert.equal(p2.latest!.views, 7000);
  assert.equal(tk.calls.filter(u => u.includes('fetch_user_reels')).length, 1);
  const tot = trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].totals;
  assert.equal(tot.views, 7000);
});

test('하루 한도·키 없음: 한도에 닿으면 다음 날로 미루고, 키가 없으면 기다림 상태', async () => {
  const f = setup(),
    tk = fakeTikhub();
  const g = trackingAction(f.s, f.a.id, f.c.id, { action: 'create-group', name: '협찬' }, NOW, ENV)
    .groups[0];
  trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'add-post', groupId: g.id, url: 'DRhvwVLAHAG' },
    NOW,
    ENV
  );
  await trackingTick(f.s, {
    env: { ...ENV, CORA_TRACK_DAILY_CALLS: '0' },
    transport: tk.transport,
    now: () => NOW,
  });
  let p = trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].posts[0];
  assert.equal(tk.calls.length, 0);
  assert.equal(p.status, 'limit');
  assert.ok(Date.parse(p.nextPollAt!) > NOW + HOUR);
  const g2 = setup(),
    tk2 = fakeTikhub();
  const gg = trackingAction(
    g2.s,
    g2.a.id,
    g2.c.id,
    { action: 'create-group', name: '협찬' },
    NOW,
    ENV
  ).groups[0];
  trackingAction(
    g2.s,
    g2.a.id,
    g2.c.id,
    { action: 'add-post', groupId: gg.id, url: 'DRhvwVLAHAG' },
    NOW,
    ENV
  );
  await trackingTick(g2.s, {
    env: { ...ENV, TIKHUB_KEY: '' },
    transport: tk2.transport,
    now: () => NOW,
  });
  p = trackingState(g2.s, g2.a.id, g2.c.id, ENV).groups[0].posts[0];
  assert.equal(p.status, 'waiting');
  assert.match(p.error!, /TIKHUB_KEY/);
});

test('지금 새로고침: 게시물당 10분에 한 번', async () => {
  const f = setup(),
    tk = fakeTikhub();
  const g = trackingAction(f.s, f.a.id, f.c.id, { action: 'create-group', name: '협찬' }, NOW, ENV)
    .groups[0];
  const post = trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'add-post', groupId: g.id, url: 'DRhvwVLAHAG' },
    NOW,
    ENV
  ).groups[0].posts[0];
  await refreshPost(f.s, f.a.id, f.c.id, post.id, {
    env: ENV,
    transport: tk.transport,
    now: () => NOW,
  });
  await assert.rejects(
    () =>
      refreshPost(f.s, f.a.id, f.c.id, post.id, {
        env: ENV,
        transport: tk.transport,
        now: () => NOW + 5 * 60_000,
      }),
    /10분/
  );
  await refreshPost(f.s, f.a.id, f.c.id, post.id, {
    env: ENV,
    transport: tk.transport,
    now: () => NOW + 11 * 60_000,
  });
  assert.equal(trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].posts[0].series.length, 2);
});

test('연결한 크리에이터: 그 계정 게시물이면 인사이트(도달·저장·공유)로 수집하고 TikHub는 부르지 않는다', async () => {
  const f = setup(),
    tk = fakeTikhub();
  const g = trackingAction(f.s, f.a.id, f.c.id, { action: 'create-group', name: '협찬' }, NOW, ENV)
    .groups[0];
  trackingAction(
    f.s,
    f.a.id,
    f.c.id,
    { action: 'add-post', groupId: g.id, url: 'DRhvwVLAHAG' },
    NOW,
    ENV
  );
  f.t.saveConnection(
    {
      userId: f.a.id,
      groupId: g.id,
      igUserId: '555',
      username: 'watch.kim',
      token: seal('creator-token', KEY),
      expiresAt: NOW + 30 * DAY,
      scopes: 'instagram_business_basic,instagram_business_manage_insights',
    },
    NOW
  );
  const graph = (async (url: string) => {
    const u = new URL(url),
      json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (u.pathname.endsWith('/me/media'))
      return json({
        data: [
          {
            id: '17900000001',
            shortcode: 'OTHER',
            timestamp: '2026-10-28T00:00:00+0000',
            like_count: 1,
            comments_count: 0,
          },
          {
            id: '17900000002',
            shortcode: 'DRhvwVLAHAG',
            timestamp: '2026-10-28T21:00:00+0000',
            like_count: 430,
            comments_count: 40,
          },
        ],
      });
    if (u.pathname.endsWith('/17900000002/insights'))
      return json({
        data: [
          { name: 'reach', values: [{ value: 9100 }] },
          { name: 'saved', values: [{ value: 210 }] },
          { name: 'shares', values: [{ value: 95 }] },
          { name: 'views', values: [{ value: 12000 }] },
        ],
      });
    return tk.transport(url);
  }) as typeof fetch;
  await trackingTick(f.s, { env: ENV, transport: graph, now: () => NOW });
  const p = trackingState(f.s, f.a.id, f.c.id, ENV).groups[0].posts[0];
  assert.equal(p.source, 'connected');
  assert.deepEqual(
    [p.latest!.views, p.latest!.likes, p.latest!.reach, p.latest!.saves, p.latest!.shares],
    [12000, 430, 9100, 210, 95]
  );
  assert.equal(tk.calls.filter(u => u.includes('fetch_post_info')).length, 0);
  const st = trackingState(f.s, f.a.id, f.c.id, ENV);
  assert.deepEqual(
    st.groups[0].connections.map(c => c.username),
    ['watch.kim']
  );
  assert.equal(JSON.stringify(st).includes('creator-token'), false, '토큰은 화면에 안 나감');
});
