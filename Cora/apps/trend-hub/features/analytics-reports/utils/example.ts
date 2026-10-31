// '예시 보기'(D106) 전용 자료. 화면에는 모든 카드에 '예시' 배지를 붙이고 회색 글자로만 보여 준다. 저장·PDF·AI 해석에는 쓰지 않는다.
import type { AccountSnapshot, MeasuredPost } from '@/lib/cora/strategy-model';

export function exampleSnapshot(now = new Date()): AccountSnapshot {
  const end = now.getTime(),
    posts: MeasuredPost[] = [];
  for (let i = 0; i < 20; i++) {
    const t = end - (58 - i * 3) * 86400_000,
      day = new Date(t).toISOString();
    posts.push({
      id: '예시-' + i,
      url: 'https://www.instagram.com/',
      publishedAt: day,
      format: i % 3 === 0 ? 'reel' : 'carousel',
      topic: i % 2 ? '메뉴 소개' : '매장 이야기',
      likes: 40 + i * 4,
      comments: 3 + (i % 4),
      shares: 2 + (i % 3),
      saves: 15 + i,
      views: 800 + i * 60,
      reach: 900 + i * 50,
    });
  }
  return {
    platform: 'instagram',
    handle: 'example.cafe',
    accountType: 'business',
    source: 'owner_export',
    observedAt: now.toISOString(),
    periodStart: new Date(end - 62 * 86400_000).toISOString(),
    periodEnd: now.toISOString(),
    timezone: 'Asia/Seoul',
    theme: '예시 카페',
    followers: 1840,
    posts,
  };
}
