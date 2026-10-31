// 참고 콘텐츠 찾기(유비 10/29): 다른 계정의 "평소의 N배" 릴스, 자주 터지는 계정, 브랜드 핵심 해시태그, 광고 라이브러리 링크.
// 판정은 계정 진단과 같은 계산(standoutPosts: 직전 90일 중앙값 대비 배수, 5개 미만·48시간 안 된 것 제외)을 남의 계정에 쓴다.
// 근거: docs/유비_작업/2026-10-28_좋은콘텐츠·인플루언서_찾기_조사.md 1-3절. 화면과 서버가 같이 쓴다(DB·네트워크 없음).
import { standoutPosts, STANDOUT_BIG } from '@/features/tracking/utils/diagnosis-signals';
import type { AccountSnapshot, MeasuredPost } from '@/features/planning';

export const MAX_TAGS = 10,
  MAX_ACCOUNTS = 10;
/** 이 배수 이상이면 '터진' 릴스로 센다(계정 진단의 '크게 잘 됨'과 같은 3배). */
export const HIT_MULTIPLE = STANDOUT_BIG;
/** 자주 터지는 비율을 보여 주려면 배수를 계산한 릴스가 이만큼은 있어야 한다. */
export const MIN_SCORED_FOR_RATE = 3;

export interface FoundPost {
  id: string;
  url: string;
  thumbnail: string;
  caption: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  publishedAt: string;
  reel: boolean;
}
export interface FoundAccount {
  username: string;
  name: string;
  followers: number | null;
  posts: FoundPost[];
}
export interface ScoredReel {
  username: string;
  url: string;
  thumbnail: string;
  caption: string;
  views: number;
  baseline: number;
  multiple: number;
  publishedAt: string;
}
export interface ScoredAccount {
  username: string;
  name: string;
  followers: number | null;
  /** 배수를 계산할 수 있었던 릴스 수 */ scored: number;
  /** 그중 평소의 3배 이상 */ hits: number;
  hitRate: number | null;
  /** 최근 90일 릴스 조회 수 중앙값 */ usual: number | null;
  best: ScoredReel | null;
}

/** '#카페 창업' → '카페창업'. 글자·숫자·밑줄만, 2~30자. 영어는 소문자로. */
export function normalizeTag(v: unknown) {
  const t = (typeof v === 'string' ? v : '')
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
  if (!/^[0-9a-z가-힣_]{2,30}$/.test(t))
    throw new Error(
      `해시태그 "${String(v).slice(0, 40)}"를 확인해 주세요. 띄어쓰기·기호 없이 2~30자로 적어 주세요.`
    );
  return t;
}
export function parseTags(v: unknown) {
  if (!Array.isArray(v)) throw new Error('해시태그 목록을 확인해 주세요.');
  const out = [...new Set(v.map(normalizeTag))];
  if (out.length > MAX_TAGS) throw new Error(`해시태그는 ${MAX_TAGS}개까지예요.`);
  return out;
}
/** '@cafe_haru', 'https://www.instagram.com/cafe_haru/' → 'cafe_haru'. */
export function normalizeUsername(v: unknown) {
  let t = (typeof v === 'string' ? v : '').trim();
  const m = /instagram\.com\/([A-Za-z0-9._]{1,30})/.exec(t);
  if (m) t = m[1];
  t = t.replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(t) || /^\.|\.$|\.\./.test(t))
    throw new Error(`계정 이름 "${String(v).slice(0, 40)}"을 확인해 주세요.`);
  return t;
}
export function parseUsernames(v: unknown) {
  if (!Array.isArray(v)) throw new Error('계정 목록을 확인해 주세요.');
  const out = [...new Set(v.map(normalizeUsername))];
  if (!out.length) throw new Error('분석할 계정 이름을 하나 이상 적어 주세요.');
  if (out.length > MAX_ACCOUNTS) throw new Error(`계정은 한 번에 ${MAX_ACCOUNTS}개까지예요.`);
  return out;
}

/** 계정 하나의 릴스마다 평소 대비 배수를 계산한다. 조회 수가 있는 릴스만 쓴다. */
export function scoreAccount(
  a: FoundAccount,
  now: number
): { account: ScoredAccount; reels: ScoredReel[] } {
  const byId = new Map(a.posts.map(p => [p.id, p]));
  const posts: MeasuredPost[] = a.posts
    .filter(p => p.reel && p.views !== null && Number.isFinite(Date.parse(p.publishedAt)))
    .map(p => ({
      id: p.id,
      url: p.url,
      publishedAt: p.publishedAt,
      format: 'reel',
      likes: p.likes,
      comments: p.comments,
      shares: null,
      saves: null,
      views: p.views,
      reach: null,
    }));
  const snapshot = {
    platform: 'instagram',
    handle: a.username,
    accountType: 'professional',
    source: 'public_observation',
    observedAt: new Date(now).toISOString(),
    periodStart: '',
    periodEnd: '',
    timezone: 'Asia/Seoul',
    theme: '',
    followers: a.followers,
    posts,
  } as unknown as AccountSnapshot;
  const st = standoutPosts(snapshot);
  const reels: ScoredReel[] =
    st.metric !== 'views'
      ? []
      : st.posts.map(p => {
          const f = byId.get(p.id)!;
          return {
            username: a.username,
            url: f.url,
            thumbnail: f.thumbnail,
            caption: f.caption,
            views: p.value,
            baseline: p.baseline,
            multiple: p.multiple,
            publishedAt: p.publishedAt,
          };
        });
  const hits = reels.filter(r => r.multiple >= HIT_MULTIPLE).length;
  return {
    reels,
    account: {
      username: a.username,
      name: a.name,
      followers: a.followers,
      scored: reels.length,
      hits,
      hitRate:
        reels.length >= MIN_SCORED_FOR_RATE ? Math.round((hits / reels.length) * 100) / 100 : null,
      usual: st.metric === 'views' ? st.usual : null,
      best: reels[0] ?? null,
    },
  };
}
export const rankReels = (r: ScoredReel[]) =>
  [...r].sort((a, b) => b.multiple - a.multiple || b.views - a.views);
export const rankAccounts = (a: ScoredAccount[]) =>
  [...a].sort(
    (x, y) =>
      (y.hitRate ?? -1) - (x.hitRate ?? -1) ||
      y.hits - x.hits ||
      (y.best?.multiple ?? 0) - (x.best?.multiple ?? 0)
  );

/** 계정 이름이 보이는 해시태그 인기 게시물(배수 계산 전, 조회 수 순). */
export interface TagPost extends FoundPost {
  username: string;
  tag: string;
}

/**
 * Meta 광고 라이브러리 링크. 키워드 광고 검색은 주소로 바로 연다.
 * '브랜디드 콘텐츠(유료 파트너십)' 검색은 주소 형식이 공개되지 않아 첫 화면을 열고 고르는 방법을 안내한다.
 */
export function adLibraryLinks(keyword: string, country = 'KR') {
  const q = keyword.trim().slice(0, 100);
  const ads = new URL('https://www.facebook.com/ads/library/');
  for (const [k, v] of Object.entries({
    active_status: 'active',
    ad_type: 'all',
    country,
    q,
    search_type: 'keyword_unordered',
    media_type: 'all',
  }))
    ads.searchParams.set(k, v);
  return [
    {
      label: `"${q}" 광고 보기`,
      url: ads.toString(),
      how: '지금 돌아가는 광고 가운데 이 말이 들어간 것을 보여 줘요.',
    },
    {
      label: '유료 파트너십(브랜디드 콘텐츠) 찾기',
      url: 'https://www.facebook.com/ads/library/',
      how: `열린 화면에서 광고 종류를 '브랜디드 콘텐츠'로 바꾸고 "${q}"나 계정 이름을 넣으세요. 이미 브랜드 협업을 하는 크리에이터를 찾을 수 있어요.`,
    },
  ];
}
