// 참고 콘텐츠의 데이터 경로 두 가지(유비 10/29 "둘 다"):
// - TikHub: 지금 바로 쓰는 유료 수집 서비스(트렌드 수집이 이미 쓰는 키). 비공식 수집이라 약관·법률 확인이 필요하다.
// - Meta 공식(Business Discovery·해시태그 검색): 인스타그램 로그인 연결로는 열리지 않는다. Unified Login(또는 페이스북 로그인) 앱과
//   앱 심사가 끝나면 그 연결의 토큰으로 같은 모양의 데이터를 돌려준다.
// 두 경로 모두 정해진 공식 주소만 부르고, 응답 크기·시간을 제한하며, 공급사 원문 오류를 화면에 그대로 넘기지 않는다.
import type { FoundAccount, FoundPost, TagPost } from '@/features/tracking/discovery/utils/model';

export interface DiscoverySource {
  id: 'tikhub' | 'meta';
  /** 계정의 최근 릴스(조회 수 포함). */
  account(username: string): Promise<FoundAccount>;
  /** 해시태그 인기 게시물. 계정 이름을 알 수 없으면(Meta 해시태그 API) username이 빈 글. */
  hashtag(tag: string): Promise<TagPost[]>;
}
type Fetch = typeof fetch;
const MAX_BYTES = 3_000_000;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
const text = (v: unknown, max = 300) =>
  typeof v === 'string'
    ? Array.from(v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''))
        .slice(0, max)
        .join('')
    : '';
const https = (v: unknown) =>
  typeof v === 'string' && /^https:\/\//.test(v) ? v.slice(0, 2000) : '';
function iso(v: unknown) {
  if (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) {
    const n = Number(v);
    return new Date(n < 1e11 ? n * 1000 : n).toISOString();
  }
  if (typeof v === 'string' && Number.isFinite(Date.parse(v)))
    return new Date(Date.parse(v)).toISOString();
  return '';
}
const pick = (o: unknown, paths: string[]): unknown => {
  for (const p of paths) {
    let v: unknown = o;
    for (const k of p.split('.')) {
      v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
    }
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
};
const list = (o: unknown, paths: string[]) => {
  const v = pick(o, paths);
  return Array.isArray(v) ? v : [];
};

async function getJson(
  transport: Fetch,
  url: string,
  headers: Record<string, string>,
  what: string
) {
  let r: Response;
  try {
    r = await transport(url, {
      headers,
      signal: AbortSignal.timeout(25_000),
      redirect: 'error',
      cache: 'no-store',
    });
  } catch {
    throw new Error(`${what}을 가져오지 못했어요(시간 초과·연결 문제). 잠시 뒤 다시 해 주세요.`);
  }
  const body = await r.text();
  if (body.length > MAX_BYTES) throw new Error(`${what} 응답이 너무 커요.`);
  if (r.status === 404) throw new Error('NOT_FOUND');
  if (!r.ok) throw new Error(`${what}을 가져오지 못했어요(${r.status}).`);
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error(`${what} 응답 형식이 올바르지 않아요.`);
  }
}

// ── TikHub (인스타 앱 내부 응답과 같은 모양: items[].media 또는 items[]) ──
const TIKHUB = 'https://api.tikhub.io/api/v1/instagram/v2';
/** TikHub 릴스·게시물 하나 → FoundPost. 작성자 이름도 함께. */
export function tikhubPost(
  it: unknown
): (FoundPost & { username: string; name: string; followers: number | null }) | null {
  const node = (pick(it, ['media', 'node']) ?? it) as Record<string, unknown>;
  if (!node || typeof node !== 'object') return null;
  const code = text(pick(node, ['code', 'shortcode']), 40),
    id = text(String(pick(node, ['pk', 'id']) ?? code), 40);
  if (!id) return null;
  const user = (pick(node, ['user', 'owner']) ?? {}) as Record<string, unknown>;
  const productType = text(pick(node, ['product_type', 'media_product_type']), 20).toLowerCase();
  const views = num(pick(node, ['play_count', 'ig_play_count', 'view_count', 'video_view_count']));
  return {
    id,
    url: code ? `https://www.instagram.com/reel/${code}/` : https(pick(node, ['permalink', 'url'])),
    thumbnail: https(
      pick(node, [
        'thumbnail_url',
        'image_versions2.candidates.0.url',
        'image_versions.items.0.url',
        'display_url',
      ])
    ),
    caption: text(pick(node, ['caption.text', 'caption_text', 'caption']), 300),
    views,
    likes: num(pick(node, ['like_count', 'edge_liked_by.count'])),
    comments: num(pick(node, ['comment_count', 'comments_count', 'edge_media_to_comment.count'])),
    publishedAt: iso(pick(node, ['taken_at', 'taken_at_timestamp', 'timestamp'])),
    reel:
      productType === 'clips' ||
      productType === 'reels' ||
      (views !== null && Number(pick(node, ['media_type'])) === 2),
    username: text(pick(user, ['username']), 30).toLowerCase(),
    name: text(pick(user, ['full_name']), 60),
    followers: num(pick(user, ['follower_count', 'edge_followed_by.count'])),
  };
}
export function tikhubSource(o: { key: string; transport?: Fetch }): DiscoverySource {
  const t = o.transport ?? fetch,
    headers = { Authorization: `Bearer ${o.key}` };
  const call = (path: string, params: Record<string, string>, what: string) =>
    getJson(t, `${TIKHUB}${path}?${new URLSearchParams(params)}`, headers, what);
  return {
    id: 'tikhub',
    async account(username) {
      const [info, reels] = await Promise.all([
        call('/fetch_user_info', { username }, '계정 정보'),
        call('/fetch_user_reels', { username }, '계정 릴스'),
      ]);
      const u = (pick(info, ['data.data', 'data.user', 'data']) ?? {}) as Record<string, unknown>;
      const posts = list(reels, ['data.data.items', 'data.items', 'data.reels', 'data'])
        .map(tikhubPost)
        .filter((p): p is NonNullable<typeof p> => !!p);
      if (pick(u, ['is_private']) === true)
        throw new Error(`@${username}은 비공개 계정이라 볼 수 없어요.`);
      return {
        username,
        name: text(pick(u, ['full_name']), 60) || posts[0]?.name || '',
        followers:
          num(pick(u, ['follower_count', 'edge_followed_by.count'])) ??
          posts.find(p => p.followers !== null)?.followers ??
          null,
        posts: posts.map(p => ({ ...p, reel: true })),
      };
    },
    async hashtag(tag) {
      const v = await call(
        '/fetch_hashtag_posts',
        { keyword: tag, feed_type: 'reels' },
        '해시태그 게시물'
      );
      return list(v, ['data.data.items', 'data.items', 'data'])
        .map(tikhubPost)
        .filter((p): p is NonNullable<typeof p> => !!p && !!p.username)
        .map(({ name: _n, followers: _f, ...p }) => ({ ...p, tag }));
    },
  };
}

/** 게시물 하나(성과 추적용, 유비 10/30). shortcode로 조회·좋아요·댓글·게시 시각·계정 이름을 읽는다. 호출당 과금. */
export function tikhubPostInfo(o: { key: string; transport?: Fetch }) {
  const t = o.transport ?? fetch,
    headers = { Authorization: `Bearer ${o.key}` };
  return async (shortcode: string) => {
    const v = await getJson(
      t,
      `${TIKHUB}/fetch_post_info?${new URLSearchParams({ code_or_url: shortcode })}`,
      headers,
      '게시물 정보'
    );
    const p = tikhubPost(pick(v, ['data.data.items.0', 'data.items.0', 'data.data', 'data']));
    if (!p) throw new Error('게시물 정보를 읽지 못했어요.');
    return p;
  };
}

// ── Meta 공식 (graph.facebook.com, Unified Login·페이스북 로그인 토큰) ──
export const META_GRAPH_VERSION = 'v26.0';
const MEDIA_FIELDS =
  'id,permalink,caption,like_count,comments_count,view_count,media_type,media_product_type,timestamp,thumbnail_url';
export function metaSource(o: {
  igUserId: string;
  token: string;
  transport?: Fetch;
}): DiscoverySource {
  if (!/^\d{1,40}$/.test(o.igUserId) || !o.token)
    throw new Error('공식 탐색 연결을 확인해 주세요.');
  const t = o.transport ?? fetch,
    headers = { Authorization: `Bearer ${o.token}` },
    base = `https://graph.facebook.com/${META_GRAPH_VERSION}`;
  const post = (m: Record<string, unknown>): FoundPost => ({
    id: text(m.id, 40),
    url: https(m.permalink),
    thumbnail: https(m.thumbnail_url),
    caption: text(m.caption, 300),
    views: num(m.view_count),
    likes: num(m.like_count),
    comments: num(m.comments_count),
    publishedAt: iso(m.timestamp),
    reel: String(m.media_product_type).toUpperCase() === 'REELS',
  });
  return {
    id: 'meta',
    async account(username) {
      const fields = `business_discovery.username(${username}){username,name,followers_count,media.limit(40){${MEDIA_FIELDS}}}`;
      const v = await getJson(
        t,
        `${base}/${o.igUserId}?${new URLSearchParams({ fields })}`,
        headers,
        '계정 정보'
      );
      const d = (pick(v, ['business_discovery']) ?? {}) as Record<string, unknown>;
      return {
        username,
        name: text(d.name, 60),
        followers: num(d.followers_count),
        posts: list(d, ['media.data'])
          .map(m => post(m as Record<string, unknown>))
          .filter(p => p.id),
      };
    },
    async hashtag(tag) {
      // 해시태그 API는 게시물 주인의 계정 이름을 주지 않는다. 인기 게시물만 보여 주고 계정 분석에는 쓰지 않는다.
      const found = await getJson(
        t,
        `${base}/ig_hashtag_search?${new URLSearchParams({ user_id: o.igUserId, q: tag })}`,
        headers,
        '해시태그'
      );
      const id = text(pick(found, ['data.0.id']), 40);
      if (!/^\d+$/.test(id)) return [];
      const v = await getJson(
        t,
        `${base}/${id}/top_media?${new URLSearchParams({ user_id: o.igUserId, fields: 'id,permalink,caption,like_count,comments_count,media_type,timestamp', limit: '50' })}`,
        headers,
        '해시태그 게시물'
      );
      return list(v, ['data'])
        .map(m => ({ ...post(m as Record<string, unknown>), username: '', tag }))
        .filter(p => p.id);
    },
  };
}
