// 인플루언서 성과 추적 규칙(유비 10/30): 링크 읽기, 갱신 주기(48시간 1시간·7일 6시간·30일 하루), 평소 대비 배수, 합계.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parsePostUrl,
  nextPollAt,
  baselineFrom,
  multipleOf,
  totals,
  downsample,
  HOUR,
  DAY,
} from '@/features/tracking/utils/model';

const NOW = Date.parse('2026-10-30T03:00:00Z');

test('게시물 링크: p·reel·reels·tv 주소와 shortcode만 받는다', () => {
  assert.equal(parsePostUrl('https://www.instagram.com/reel/DRhvwVLAHAG/?igsh=abc'), 'DRhvwVLAHAG');
  assert.equal(parsePostUrl('https://instagram.com/p/C9x_y-Z1/'), 'C9x_y-Z1');
  assert.equal(parsePostUrl('https://www.instagram.com/reels/DRhvwVLAHAG'), 'DRhvwVLAHAG');
  assert.equal(
    parsePostUrl('https://www.instagram.com/haru.cafe/reel/DRhvwVLAHAG/'),
    'DRhvwVLAHAG'
  );
  assert.equal(parsePostUrl(' DRhvwVLAHAG '), 'DRhvwVLAHAG');
  assert.throws(() => parsePostUrl('https://www.instagram.com/haru.cafe/'), /게시물/);
  assert.throws(() => parsePostUrl('https://evil.example/reel/DRhvwVLAHAG/'), /Instagram/);
  assert.throws(() => parsePostUrl(''), /게시물/);
});

test('갱신 주기: 게시 후 48시간은 1시간, 7일까지 6시간, 30일까지 하루, 그 뒤 멈춤', () => {
  assert.equal(nextPollAt(NOW - 2 * HOUR, NOW), NOW + HOUR);
  assert.equal(nextPollAt(NOW - 47 * HOUR, NOW), NOW + HOUR);
  assert.equal(nextPollAt(NOW - 3 * DAY, NOW), NOW + 6 * HOUR);
  assert.equal(nextPollAt(NOW - 10 * DAY, NOW), NOW + DAY);
  assert.equal(nextPollAt(NOW - 31 * DAY, NOW), null);
});

test('평소 기준: 48시간 지난 릴스 조회 중앙값, 5개 미만이면 판정 안 함', () => {
  const post = (views: number | null, ageH: number) => ({
    views,
    publishedAt: new Date(NOW - ageH * HOUR).toISOString(),
  });
  assert.deepEqual(
    baselineFrom(
      [post(100, 72), post(300, 80), post(200, 90), post(400, 100), post(500, 120), post(9999, 5)],
      NOW
    ),
    { median: 300, count: 5 }
  );
  assert.deepEqual(baselineFrom([post(100, 72), post(200, 90), post(null, 95)], NOW), {
    median: null,
    count: 2,
  });
});

test('배수·합계·추이 줄이기', () => {
  assert.equal(multipleOf(5400, 1200), 4.5);
  assert.equal(multipleOf(100, null), null);
  assert.equal(multipleOf(null, 100), null);
  assert.deepEqual(
    totals([
      { views: 100, likes: 5, comments: 1, reach: null, saves: null, shares: null },
      { views: 50, likes: null, comments: 2, reach: 80, saves: 3, shares: 1 },
    ]),
    { views: 150, likes: 5, comments: 3, reach: 80, saves: 3, shares: 1 }
  );
  assert.deepEqual(totals([]), {
    views: null,
    likes: null,
    comments: null,
    reach: null,
    saves: null,
    shares: null,
  });
  const xs = Array.from({ length: 100 }, (_, i) => i);
  const d = downsample(xs, 48);
  assert.equal(d.length, 48);
  assert.equal(d[0], 0);
  assert.equal(d.at(-1), 99);
});
