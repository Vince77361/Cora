// 계정 진단 1·3단계: 도달 대비 저장·공유율, 이상치 배수(Sandcastles 정의: 직전 90일 게시물 중앙값, 48시간 제외, 직전 5개 미만 제외).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSnapshot,
  type AccountSnapshot,
} from '@/features/planning/services/strategy-model';
import { reachRates, standoutPosts } from '@/features/tracking/utils/diagnosis-signals';
import { diagnosisBundle } from '@/features/tracking/utils/diagnosis-model';

const day = 86400_000,
  observed = new Date(Date.now() - 3600_000).toISOString();
type P = {
  views?: number | null;
  likes?: number;
  comments?: number;
  saves?: number | null;
  shares?: number | null;
  reach?: number | null;
  format?: string;
  ago: number;
};
function snap(posts: P[], source: AccountSnapshot['source'] = 'owner_export') {
  return validateSnapshot({
    platform: 'instagram',
    handle: 'eats',
    accountType: 'creator',
    source,
    observedAt: observed,
    periodStart: new Date(Date.parse(observed) - 150 * day).toISOString(),
    periodEnd: observed,
    timezone: 'Asia/Seoul',
    theme: '먹방',
    followers: 8200,
    posts: posts.map((p, i) => ({
      id: `p${i}`,
      url: `https://www.instagram.com/reel/p${i}/`,
      publishedAt: new Date(Date.parse(observed) - p.ago * day).toISOString(),
      format: p.format ?? 'reel',
      likes: p.likes ?? 100,
      comments: p.comments ?? 10,
      views: p.views === undefined ? null : p.views,
      saves: source === 'public_observation' ? null : p.saves === undefined ? null : p.saves,
      shares: p.shares === undefined ? null : p.shares,
      reach: source === 'public_observation' ? null : p.reach === undefined ? null : p.reach,
    })),
  });
}

test('도달 대비 저장률·공유율은 도달이 있는 게시물만 합으로 계산', () => {
  const r = reachRates(
    snap([
      { ago: 5, saves: 10, shares: 5, reach: 1000 },
      { ago: 6, saves: 30, shares: null, reach: 1000 },
      { ago: 7, saves: 5, shares: 5, reach: 0 },
      { ago: 8, saves: null, shares: null, reach: null },
    ])
  );
  assert.equal(r.save.value, 2);
  assert.equal(r.save.measuredCount, 2);
  assert.equal(r.save.totalCount, 4);
  assert.equal(r.share.value, 0.5);
  assert.equal(r.saveShare.value, 1.5);
  assert.equal(reachRates(snap([{ ago: 3 }], 'public_observation')).restricted, true);
});

test('이상치 배수는 직전 90일 게시물의 중앙값과 비교한다(뒤에 올린 게시물·90일 밖·48시간 안 된 게시물은 쓰지 않음)', () => {
  const posts: P[] = [30, 29, 28, 27, 26, 25, 24].map(ago => ({ ago, views: 1000 }));
  posts.push(
    { ago: 20, views: 12000 },
    { ago: 10, views: 500 },
    { ago: 0.5, views: 90000 },
    { ago: 140, views: 999999 }
  );
  const s = standoutPosts(snap(posts));
  assert.equal(s.metric, 'views');
  assert.equal(s.excludedFresh, 1);
  const top = s.top[0];
  assert.equal(top.id, 'p7');
  assert.equal(top.multiple, 12);
  assert.equal(top.band, 'big');
  assert.equal(top.baseline, 1000);
  assert.equal(top.comparedWith, 7);
  const low = s.posts.find(p => p.id === 'p8')!;
  assert.equal(low.band, 'down');
  assert.equal(low.multiple, 0.5);
  // 직전 게시물이 5개 미만인 앞쪽 게시물과, 직전 90일에 아무것도 없는 오래된 게시물은 빠진다.
  assert.ok(!s.posts.some(p => ['p0', 'p4', 'p10'].includes(p.id)));
  assert.equal(s.posts.find(p => p.id === 'p5')!.comparedWith, 5);
  assert.equal(s.usual, 1000);
  assert.equal(s.bigCount, 1);
  assert.equal(s.postsPerWeek, 3.2);
  assert.match(s.definition, /직전 90일/);
  assert.ok(!s.top.some(p => p.band === 'down' || p.band === 'normal'));
});

test('조회수가 5개 미만이면 좋아요+댓글로, 직전 게시물이 5개 미만이면 계산하지 않는다', () => {
  const few = standoutPosts(snap([1, 2, 3, 4].map(n => ({ ago: 2 + n, views: 1000 }))));
  assert.equal(few.metric, 'engagement');
  assert.equal(few.posts.length, 0);
  assert.equal(few.top.length, 0);
  assert.equal(few.postsPerWeek, null);
  const eng = standoutPosts(
    snap([
      ...[15, 14, 13, 12, 11].map(ago => ({ ago, likes: 100, comments: 0 })),
      { ago: 9, likes: 400, comments: 20 },
    ])
  );
  assert.equal(eng.metric, 'engagement');
  assert.equal(eng.top[0].id, 'p5');
  assert.equal(eng.top[0].multiple, 4.2);
});

test('진단 묶음에 들어가 선택 형식 범위를 따른다', () => {
  const s = snap([
    ...[8, 7, 6, 5, 4, 3].map(ago => ({ ago, views: 1000, saves: 20, reach: 1000 })),
    { ago: 2.5, views: 5000, saves: 50, reach: 1000 },
    { ago: 2.6, views: 9000, format: 'carousel' },
  ]);
  const b = diagnosisBundle(s, [], 'reel');
  assert.equal(b.signals.rates.save.value, 2.43);
  assert.equal(b.signals.standouts.top[0].multiple, 5);
});
