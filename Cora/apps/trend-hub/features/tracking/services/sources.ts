// 성과 추적 수집 원천(유비 10/30). 공개 숫자는 TikHub(참고 콘텐츠 찾기와 같은 호출), 연결한 크리에이터는 Instagram 인사이트.
// 외부 응답은 신뢰하지 않는 자료: 숫자만 꺼내고 나머지는 버린다.
import { tikhubPostInfo, tikhubSource } from '@/features/tracking/discovery/services/sources';
import { collectMediaInsights } from '@/features/tracking/insights/services/insights';
import { IG_API_VERSION } from '@/features/publishing';
import type { MeasuredPost } from '@/features/planning';
import { baselineFrom, type Metrics } from '@/features/tracking/utils/model';

const ms = (iso: string | null | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};
const count = (v: unknown) => (Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null);

/** 공개 숫자: 조회·좋아요·댓글·게시 시각·계정 이름. */
export async function publicPost(key: string, transport: typeof fetch, shortcode: string) {
  const p = await tikhubPostInfo({ key, transport })(shortcode);
  return {
    username: p.username,
    postedAt: ms(p.publishedAt),
    metrics: {
      views: p.views,
      likes: p.likes,
      comments: p.comments,
      reach: null,
      saves: null,
      shares: null,
    } satisfies Metrics,
  };
}
/** 그 계정 평소 조회(최근 릴스 중앙값). TikHub 2회(계정 정보·릴스). */
export async function publicBaseline(
  key: string,
  transport: typeof fetch,
  username: string,
  now: number
) {
  const a = await tikhubSource({ key, transport }).account(username);
  return baselineFrom(
    a.posts.map(p => ({ views: p.views, publishedAt: p.publishedAt })),
    now
  );
}

/** 연결한 크리에이터의 게시물이면 인사이트까지. 그 계정 최근 게시물에 없으면 null. */
export async function connectedPost(
  token: string,
  transport: typeof fetch,
  shortcode: string,
  signal: AbortSignal
) {
  const url = new URL(`https://graph.instagram.com/${IG_API_VERSION}/me/media`);
  url.searchParams.set('fields', 'id,shortcode,permalink,timestamp,like_count,comments_count');
  url.searchParams.set('limit', '50');
  const r = await transport(url.href, {
    headers: { Authorization: 'Bearer ' + token },
    signal,
    redirect: 'error',
    cache: 'no-store',
  });
  if (!r.ok) return null;
  const text = await r.text();
  if (text.length > 500_000) return null;
  let body: { data?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(body.data)) return null;
  const hit = (body.data as Record<string, unknown>[]).find(
    m =>
      m &&
      typeof m === 'object' &&
      (m.shortcode === shortcode ||
        (typeof m.permalink === 'string' && m.permalink.includes(`/${shortcode}/`)))
  );
  if (!hit || typeof hit.id !== 'string' || !/^[0-9]{1,40}$/.test(hit.id)) return null;
  const post: MeasuredPost = {
    id: hit.id,
    url: '',
    publishedAt: String(hit.timestamp ?? ''),
    format: '',
    likes: count(hit.like_count),
    comments: count(hit.comments_count),
    shares: null,
    saves: null,
    views: null,
    reach: null,
  };
  await collectMediaInsights([post], token, transport, signal);
  return {
    postedAt: ms(post.publishedAt),
    metrics: {
      views: post.views,
      likes: post.likes,
      comments: post.comments,
      reach: post.reach,
      saves: post.saves,
      shares: post.shares,
    } satisfies Metrics,
  };
}
