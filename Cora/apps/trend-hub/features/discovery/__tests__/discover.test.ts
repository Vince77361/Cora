// 참고 콘텐츠 찾기: 해시태그·계정 이름 정리, 평소 대비 배수·자주 터지는 계정, TikHub·Meta 응답 읽기, 저장·하루 한도·소유자, 광고 라이브러리 링크, 출시 범위.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/cora/store';
import { releaseDenial } from '@/lib/cora/release';
import {
  normalizeTag,
  parseTags,
  normalizeUsername,
  scoreAccount,
  adLibraryLinks,
  type FoundAccount,
  type FoundPost,
  type TagPost,
} from '../utils/model';
import { tikhubPost, tikhubSource, metaSource, type DiscoverySource } from '../services/sources';
import { discoverAction, discoverState, DAILY_CALLS } from '../services/discover';

const NOW = Date.parse('2026-10-29T03:00:00Z'),
  DAY = 86400_000;
/** 하루 간격 릴스. views[i]가 i일 전부터 거꾸로가 아니라 오래된 것부터. */
const reels = (views: number[], prefix = 'r'): FoundPost[] =>
  views.map((v, i) => ({
    id: `${prefix}${i}`,
    url: `https://www.instagram.com/reel/${prefix}${i}/`,
    thumbnail: '',
    caption: '',
    views: v,
    likes: 1,
    comments: 1,
    publishedAt: new Date(NOW - (views.length - i + 2) * DAY).toISOString(),
    reel: true,
  }));
const account = (username: string, views: number[]): FoundAccount => ({
  username,
  name: username.toUpperCase(),
  followers: 1000,
  posts: reels(views, username),
});

test('해시태그·계정 이름 정리', () => {
  assert.equal(normalizeTag('#카페 창업'), '카페창업');
  assert.equal(normalizeTag('SeongSu_Cafe'), 'seongsu_cafe');
  assert.throws(() => normalizeTag('#a'), /2~30자/);
  assert.throws(() => normalizeTag('카페!'), /기호 없이/);
  assert.deepEqual(parseTags(['#카페', '카페', '성수']), ['카페', '성수']);
  assert.throws(() => parseTags(Array.from({ length: 11 }, (_, i) => `태그${i}`)), /10개까지/);
  assert.equal(normalizeUsername('https://www.instagram.com/Cafe.Haru/?hl=ko'), 'cafe.haru');
  assert.equal(normalizeUsername('@cafe_haru'), 'cafe_haru');
  assert.throws(() => normalizeUsername('cafe..haru'), /확인해 주세요/);
});

test('평소 대비 배수: 직전 중앙값과 비교하고, 3배 넘은 릴스 비율로 자주 터지는 계정을 센다', () => {
  const r = scoreAccount(account('haru', [100, 100, 100, 100, 100, 500, 100, 400, 100]), NOW);
  assert.equal(r.reels[0].multiple, 5);
  assert.equal(r.reels[0].baseline, 100);
  assert.equal(r.reels[0].username, 'haru');
  assert.equal(r.account.hits, 2);
  assert.equal(r.account.scored, 4);
  assert.equal(r.account.hitRate, 0.5);
  assert.equal(r.account.best!.multiple, 5);
  // 조회 수 있는 릴스가 모자라면 비교하지 않는다
  assert.equal(scoreAccount(account('few', [100, 200, 300]), NOW).reels.length, 0);
  // 48시간 안 된 릴스는 빠진다
  const fresh = account('fresh', [100, 100, 100, 100, 100, 900]);
  fresh.posts[5].publishedAt = new Date(NOW - 3600_000).toISOString();
  assert.equal(
    scoreAccount(fresh, NOW).reels.some(x => x.views === 900),
    false
  );
});

test('TikHub 응답 읽기: items[].media 모양, 조회 수·작성자·썸네일(아바타 아님)', () => {
  const p = tikhubPost({
    media: {
      pk: '123',
      code: 'Cabc',
      product_type: 'clips',
      play_count: 34000,
      like_count: '120',
      comment_count: 4,
      taken_at: 1793000000,
      caption: { text: '성수 신메뉴' },
      image_versions2: { candidates: [{ url: 'https://cdn.example/thumb.jpg' }] },
      user: {
        username: 'Cafe_Haru',
        full_name: '하루',
        follower_count: 5200,
        profile_pic_url: 'https://cdn.example/face.jpg',
      },
    },
  })!;
  assert.equal(p.url, 'https://www.instagram.com/reel/Cabc/');
  assert.equal(p.views, 34000);
  assert.equal(p.likes, 120);
  assert.equal(p.reel, true);
  assert.equal(p.username, 'cafe_haru');
  assert.equal(p.thumbnail, 'https://cdn.example/thumb.jpg');
  assert.equal(p.caption, '성수 신메뉴');
  assert.equal(p.publishedAt, new Date(1793000000 * 1000).toISOString());
  assert.equal(tikhubPost({ media: {} }), null);
});

test('TikHub 수집: 정해진 주소만, 계정은 정보+릴스 두 번, 해시태그는 릴스만', async () => {
  const urls: string[] = [];
  const transport = (async (url: string, init?: RequestInit) => {
    urls.push(url);
    assert.equal((init!.headers as Record<string, string>).Authorization, 'Bearer synthetic-key');
    if (url.includes('/fetch_user_info'))
      return new Response(JSON.stringify({ data: { full_name: '하루', follower_count: 5200 } }));
    if (url.includes('/fetch_user_reels'))
      return new Response(
        JSON.stringify({
          data: {
            items: [{ media: { pk: '1', code: 'A', play_count: 10, taken_at: 1793000000 } }],
          },
        })
      );
    return new Response(
      JSON.stringify({
        data: {
          items: [
            {
              media: {
                pk: '2',
                code: 'B',
                play_count: 99,
                taken_at: 1793000000,
                user: { username: 'other' },
              },
            },
            { media: { pk: '3', code: 'C' } },
          ],
        },
      })
    );
  }) as typeof fetch;
  const src = tikhubSource({ key: 'synthetic-key', transport });
  const a = await src.account('cafe_haru');
  assert.equal(a.followers, 5200);
  assert.equal(a.posts.length, 1);
  assert.equal(a.posts[0].reel, true);
  const t = await src.hashtag('성수카페');
  assert.equal(t.length, 1, '작성자 없는 게시물은 뺀다');
  assert.equal(t[0].username, 'other');
  assert.equal(t[0].tag, '성수카페');
  assert.ok(urls.every(u => u.startsWith('https://api.tikhub.io/api/v1/instagram/v2/')));
  assert.match(urls.at(-1)!, /feed_type=reels/);
});

test('Meta 공식: Business Discovery 필드와 해시태그 인기 게시물(계정 이름 없음)', async () => {
  const urls: string[] = [];
  const transport = (async (url: string) => {
    urls.push(url);
    if (url.includes('business_discovery'))
      return new Response(
        JSON.stringify({
          business_discovery: {
            name: '하루',
            followers_count: 5200,
            media: {
              data: [
                {
                  id: '9',
                  permalink: 'https://www.instagram.com/reel/X/',
                  view_count: 500,
                  like_count: 5,
                  comments_count: 1,
                  media_product_type: 'REELS',
                  timestamp: '2026-10-20T00:00:00+0000',
                },
              ],
            },
          },
        })
      );
    if (url.includes('ig_hashtag_search'))
      return new Response(JSON.stringify({ data: [{ id: '1784' }] }));
    return new Response(
      JSON.stringify({
        data: [
          {
            id: '7',
            permalink: 'https://www.instagram.com/p/Y/',
            like_count: 30,
            comments_count: 2,
            timestamp: '2026-10-21T00:00:00+0000',
          },
        ],
      })
    );
  }) as typeof fetch;
  const src = metaSource({ igUserId: '17841400000000000', token: 'synthetic-token', transport });
  const a = await src.account('cafe_haru');
  assert.equal(a.posts[0].views, 500);
  assert.equal(a.posts[0].reel, true);
  assert.equal(a.followers, 5200);
  assert.match(
    decodeURIComponent(urls[0]),
    /business_discovery\.username\(cafe_haru\)\{username,name,followers_count,media\.limit\(40\)\{.*view_count/
  );
  const t = await src.hashtag('카페');
  assert.equal(t[0].username, '');
  assert.equal(t[0].likes, 30);
  assert.ok(urls.every(u => u.startsWith('https://graph.facebook.com/v26.0/')));
  assert.throws(() => metaSource({ igUserId: 'abc', token: 't' }), /연결을 확인/);
});

/** 시험용 수집원: 부른 횟수를 센다. */
function fakeSource(accounts: Record<string, FoundAccount>, tagPosts: Record<string, TagPost[]>) {
  const calls = { account: 0, hashtag: 0 };
  const src: DiscoverySource = {
    id: 'tikhub',
    async account(u) {
      calls.account++;
      if (!accounts[u]) throw new Error('NOT_FOUND');
      return accounts[u];
    },
    async hashtag(t) {
      calls.hashtag++;
      return tagPosts[t] ?? [];
    },
  };
  return { src, calls };
}
const tagPost = (username: string, views: number, tag: string, id = username + tag): TagPost => ({
  id,
  url: `https://www.instagram.com/reel/${id}/`,
  thumbnail: '',
  caption: '',
  views,
  likes: 0,
  comments: 0,
  publishedAt: new Date(NOW - 5 * DAY).toISOString(),
  reel: true,
  username,
  tag,
});

test('해시태그로 찾기: 저장한 해시태그 → 작성자 → 계정 분석, 결과 저장, 같은 요청은 하루 동안 다시 부르지 않음', async () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('discover@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, {
      name: '하루카페',
      audience: '',
      goal: '',
      voice: '',
      visualRules: '',
      pillars: '',
      avoid: '',
      accent: '#205b4a',
    });
  try {
    const { src, calls } = fakeSource(
      {
        haru: account('haru', [100, 100, 100, 100, 100, 600, 100]),
        tiny: account('tiny', [5, 5]),
        big: account('big', [1000, 1000, 1000, 1000, 1000, 1100, 900]),
      },
      {
        성수카페: [
          tagPost('big', 9000, '성수카페'),
          tagPost('haru', 600, '성수카페'),
          tagPost('ghost', 10, '성수카페'),
        ],
        카페창업: [tagPost('tiny', 50, '카페창업'), tagPost('haru', 600, '카페창업', 'dup')],
      }
    );
    const deps = { source: src, now: () => NOW };
    await assert.rejects(
      discoverAction(s, u.id, c.id, { action: 'collect' }, deps),
      /먼저 브랜드 핵심 해시태그/
    );
    await discoverAction(
      s,
      u.id,
      c.id,
      { action: 'save-tags', tags: ['#성수카페', '카페창업'] },
      deps
    );
    const r = (await discoverAction(s, u.id, c.id, { action: 'collect', mode: 'tags' }, deps))
      .result!;
    assert.deepEqual(r.tags, [
      { tag: '성수카페', posts: 3 },
      { tag: '카페창업', posts: 2 },
    ]);
    assert.equal(r.reels[0].username, 'haru');
    assert.equal(r.reels[0].multiple, 6);
    assert.deepEqual(r.accounts.map(a => a.username).sort(), ['big', 'haru']);
    assert.deepEqual(r.skipped.map(x => x.username).sort(), ['ghost', 'tiny']);
    assert.equal(r.calls, 2 + 4 * 2, '해시태그 2번 + 계정 4개 × 2');
    assert.equal(
      discoverState(s, u.id, c.id, deps).result!.reels[0].username,
      'haru',
      '마지막 결과를 저장'
    );
    const again = (await discoverAction(s, u.id, c.id, { action: 'collect', mode: 'tags' }, deps))
      .result!;
    assert.equal(again.calls, 0);
    assert.equal(calls.hashtag, 2, '해시태그를 다시 부르지 않음');
    assert.equal(discoverState(s, u.id, c.id, deps).used, 10);
  } finally {
    s.close();
  }
});

test('하루 한도·소유자·수집원 없음', async () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('limit@synthetic.test', 'synthetic-password'),
    other = s.signup('other@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, {
      name: 'b',
      audience: '',
      goal: '',
      voice: '',
      visualRules: '',
      pillars: '',
      avoid: '',
      accent: '#205b4a',
    });
  try {
    const names = Array.from({ length: 10 }, (_, i) => `acc${i}`),
      accs = Object.fromEntries(names.map(n => [n, account(n, [1, 1, 1, 1, 1, 9])]));
    const { src } = fakeSource(accs, {});
    let t = NOW;
    // 계정 하나에 2회. 10개씩 세 번(이름이 달라 저장한 결과를 못 씀) = 60회 = 하루 한도.
    const any: DiscoverySource = {
      ...src,
      account: async (x: string) => account(x, [1, 1, 1, 1, 1, 9]),
    };
    for (const suffix of ['', '_', '__'])
      await discoverAction(
        s,
        u.id,
        c.id,
        { action: 'collect', mode: 'accounts', usernames: names.map(n => n + suffix) },
        { source: any, now: () => t }
      );
    assert.equal(discoverState(s, u.id, c.id, { source: src, now: () => t }).used, DAILY_CALLS);
    const r = (
      await discoverAction(
        s,
        u.id,
        c.id,
        { action: 'collect', mode: 'accounts', usernames: ['newone'] },
        { source: src, now: () => t }
      )
    ).result!;
    assert.equal(r.skipped[0].reason, '오늘 수집 한도');
    assert.equal(r.calls, 0);
    t += DAY;
    assert.equal(
      discoverState(s, u.id, c.id, { source: src, now: () => t }).used,
      0,
      '다음 날 다시'
    );
    await assert.rejects(
      discoverAction(s, other.id, c.id, { action: 'save-tags', tags: ['카페'] }, { source: src }),
      /NOT_FOUND|소유자/
    );
    await assert.rejects(
      discoverAction(
        s,
        u.id,
        c.id,
        { action: 'collect', mode: 'accounts', usernames: ['a'] },
        { source: null }
      ),
      /TIKHUB_KEY/
    );
    assert.equal(discoverState(s, u.id, c.id, { env: {} }).source, null);
    assert.equal(discoverState(s, u.id, c.id, { env: { TIKHUB_KEY: 'k' } }).source, 'tikhub');
  } finally {
    s.close();
  }
});

test('광고 라이브러리 링크와 출시 범위', () => {
  const [ads, branded] = adLibraryLinks('성수 카페');
  const u = new URL(ads.url);
  assert.equal(u.origin + u.pathname, 'https://www.facebook.com/ads/library/');
  assert.equal(u.searchParams.get('q'), '성수 카페');
  assert.equal(u.searchParams.get('country'), 'KR');
  assert.match(branded.how, /브랜디드 콘텐츠/);
  assert.equal(releaseDenial('/api/cora/discover', 'GET', undefined, 'focused'), null);
  assert.equal(releaseDenial('/api/cora/discover', 'POST', { action: 'collect' }, 'focused'), null);
  assert.notEqual(
    releaseDenial('/api/cora/discover', 'POST', { action: 'delete' }, 'focused'),
    null
  );
});
