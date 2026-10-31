// 참고 콘텐츠 찾기 서버: 브랜드 핵심 해시태그 저장, 해시태그 → 인기 릴스 → 작성자 계정 → "평소의 N배" 계산, 직접 적은 계정 분석.
// 수집 호출은 돈이 든다(TikHub 요청당 약 0.002달러). 같은 요청은 24시간 저장해 다시 쓰고, 사용자마다 하루 호출 수를 막는다.
// 결과는 브랜드마다 마지막 것 하나를 저장해 다시 열 때 보여 준다. 소유자만 해시태그를 바꾸고 수집한다.
import type { CoraStore } from '@/lib/db/store';
import {
  parseTags,
  parseUsernames,
  scoreAccount,
  rankAccounts,
  rankReels,
  adLibraryLinks,
  type FoundAccount,
  type ScoredAccount,
  type ScoredReel,
  type TagPost,
} from '@/features/tracking/discovery/utils/model';
import { tikhubSource, type DiscoverySource } from './sources';

/** 하루에 새로 부르는 수집 횟수(저장해 둔 결과를 다시 쓰는 것은 세지 않는다). */
export const DAILY_CALLS = 60;
/** 해시태그 결과에서 분석할 작성자 수(조회 수가 높은 순). */
export const AUTHORS_PER_RUN = 8;
export const CACHE_HOURS = 24;

export interface DiscoverResult {
  createdAt: string;
  mode: 'tags' | 'accounts';
  source: 'tikhub' | 'meta';
  tags: { tag: string; posts: number }[];
  reels: ScoredReel[];
  accounts: ScoredAccount[];
  /** 해시태그 인기 릴스(배수 계산 전, 조회 수 순). */ tagTop: TagPost[];
  /** 분석하지 못한 계정과 이유. */ skipped: { username: string; reason: string }[];
  calls: number;
  cached: number;
}

const day = (now: number) => new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
const db = (s: CoraStore) =>
  s.module('discover', d => {
    d.exec(`CREATE TABLE IF NOT EXISTS cora_discover_tags(user_id TEXT NOT NULL,client_id TEXT NOT NULL,tags TEXT NOT NULL,updated TEXT NOT NULL,PRIMARY KEY(user_id,client_id));
  CREATE TABLE IF NOT EXISTS cora_discover_cache(key TEXT PRIMARY KEY,data TEXT NOT NULL,fetched INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS cora_discover_calls(user_id TEXT NOT NULL,day TEXT NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(user_id,day));
  CREATE TABLE IF NOT EXISTS cora_discover_results(user_id TEXT NOT NULL,client_id TEXT NOT NULL,data TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(user_id,client_id));`);
    return {
      tags: (u: string, c: string) => {
        const r = d
          .prepare('SELECT tags FROM cora_discover_tags WHERE user_id=? AND client_id=?')
          .get(u, c) as { tags: string } | undefined;
        return r ? (JSON.parse(r.tags) as string[]) : [];
      },
      saveTags: (u: string, c: string, tags: string[]) =>
        d
          .prepare(
            'INSERT INTO cora_discover_tags VALUES(?,?,?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET tags=excluded.tags,updated=excluded.updated'
          )
          .run(u, c, JSON.stringify(tags), new Date().toISOString()),
      cached: (key: string, now: number) => {
        const r = d.prepare('SELECT data,fetched FROM cora_discover_cache WHERE key=?').get(key) as
          { data: string; fetched: number } | undefined;
        return r && now - r.fetched < CACHE_HOURS * 3600_000
          ? (JSON.parse(r.data) as unknown)
          : undefined;
      },
      cache: (key: string, data: unknown, now: number) => {
        d.prepare(
          'INSERT INTO cora_discover_cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data,fetched=excluded.fetched'
        ).run(key, JSON.stringify(data), now);
        d.prepare('DELETE FROM cora_discover_cache WHERE fetched<?').run(now - 7 * 86400_000);
      },
      used: (u: string, now: number) =>
        Number(
          (
            d
              .prepare('SELECT count FROM cora_discover_calls WHERE user_id=? AND day=?')
              .get(u, day(now)) as { count: number } | undefined
          )?.count ?? 0
        ),
      add: (u: string, now: number, n: number) => {
        if (n > 0)
          d.prepare(
            'INSERT INTO cora_discover_calls VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET count=count+excluded.count'
          ).run(u, day(now), n);
      },
      result: (u: string, c: string) => {
        const r = d
          .prepare('SELECT data FROM cora_discover_results WHERE user_id=? AND client_id=?')
          .get(u, c) as { data: string } | undefined;
        return r ? (JSON.parse(r.data) as DiscoverResult) : null;
      },
      saveResult: (u: string, c: string, r: DiscoverResult) =>
        d
          .prepare(
            'INSERT INTO cora_discover_results VALUES(?,?,?,?) ON CONFLICT(user_id,client_id) DO UPDATE SET data=excluded.data,created=excluded.created'
          )
          .run(u, c, JSON.stringify(r), r.createdAt),
    };
  });

export interface DiscoverDeps {
  source?: DiscoverySource | null;
  now?: () => number;
  env?: Record<string, string | undefined>;
}
/** 쓸 수 있는 데이터 경로. Meta 공식 탐색 연결이 생기면 그것을 먼저 쓴다(지금은 연결 화면이 없어 TikHub만). */
export function discoverySource(deps: DiscoverDeps = {}): DiscoverySource | null {
  if (deps.source !== undefined) return deps.source;
  const key = (deps.env ?? process.env).TIKHUB_KEY?.trim();
  return key ? tikhubSource({ key }) : null;
}
const SOURCE_OFF =
  '지금은 다른 계정의 릴스를 가져올 수 없어요. 운영자가 수집 키(TIKHUB_KEY)를 넣거나 Meta 공식 탐색 연결(심사 필요)을 마쳐야 해요.';

export function discoverState(
  s: CoraStore,
  actor: string,
  client: string,
  deps: DiscoverDeps = {}
) {
  return s.withClientAccess(actor, client, owner => {
    const st = db(s),
      now = (deps.now ?? Date.now)(),
      src = discoverySource(deps);
    return {
      owner: owner === actor,
      tags: st.tags(owner, client),
      source: src?.id ?? null,
      sourceNote: src
        ? src.id === 'tikhub'
          ? 'TikHub 수집(비공식 수집 서비스)으로 가져와요. Meta 공식 탐색 연결이 끝나면 공식 데이터로 바뀌어요.'
          : 'Meta 공식 데이터로 가져와요.'
        : SOURCE_OFF,
      used: st.used(actor, now),
      limit: DAILY_CALLS,
      result: st.result(owner, client),
    };
  });
}

/** 같은 요청은 저장한 결과를 쓰고, 새로 부를 때만 하루 횟수를 센다. */
function counted(
  s: CoraStore,
  actor: string,
  now: number,
  stat: { calls: number; cached: number }
) {
  const st = db(s);
  return async <T>(key: string, cost: number, fetcher: () => Promise<T>): Promise<T> => {
    const hit = st.cached(key, now);
    if (hit !== undefined) {
      stat.cached++;
      if (hit && typeof hit === 'object' && (hit as { missing?: true }).missing)
        throw new Error('NOT_FOUND');
      return hit as T;
    }
    if (st.used(actor, now) + cost > DAILY_CALLS)
      throw new Error(
        `오늘 수집 한도(${DAILY_CALLS}회)를 다 썼어요. 내일 다시 하거나, 이미 가져온 결과를 보세요.`
      );
    st.add(actor, now, cost);
    stat.calls += cost;
    // 없는·비공개 계정도 하루 동안 기억한다(다시 물어도 돈만 든다).
    let v: T;
    try {
      v = await fetcher();
    } catch (e) {
      if ((e as Error).message === 'NOT_FOUND') st.cache(key, { missing: true }, now);
      throw e;
    }
    st.cache(key, v, now);
    return v;
  };
}

export async function discoverAction(
  s: CoraStore,
  actor: string,
  client: string,
  b: Record<string, unknown>,
  deps: DiscoverDeps = {}
) {
  const owner = s.withClientAccess(actor, client, o => o);
  if (owner !== actor) throw new Error('참고 콘텐츠 찾기는 브랜드 소유자만 할 수 있어요.');
  const st = db(s),
    now = (deps.now ?? Date.now)();
  if (b.action === 'save-tags') {
    st.saveTags(owner, client, parseTags(b.tags));
    return discoverState(s, actor, client, deps);
  }
  if (b.action !== 'collect') throw new Error('지원하지 않는 작업입니다.');
  const src = discoverySource(deps);
  if (!src) throw new Error(SOURCE_OFF);
  const stat = { calls: 0, cached: 0 },
    get = counted(s, actor, now, stat),
    skipped: DiscoverResult['skipped'] = [];
  const mode = b.mode === 'accounts' ? ('accounts' as const) : ('tags' as const);
  let usernames: string[] = [],
    tagTop: TagPost[] = [];
  const tags: DiscoverResult['tags'] = [];
  if (mode === 'tags') {
    const saved = b.tags === undefined ? st.tags(owner, client) : parseTags(b.tags);
    if (!saved.length) throw new Error('먼저 브랜드 핵심 해시태그를 저장해 주세요.');
    for (const tag of saved) {
      const posts = await get(`${src.id}:tag:${tag}`, 1, () => src.hashtag(tag));
      tags.push({ tag, posts: posts.length });
      tagTop.push(...posts);
    }
    // 같은 릴스가 여러 해시태그에 나오면 한 번만. 작성자는 가장 많이 본 릴스 순으로.
    const seen = new Set<string>();
    tagTop = tagTop
      .filter(p => !seen.has(p.id) && !!seen.add(p.id))
      .sort((x, y) => (y.views ?? -1) - (x.views ?? -1));
    const best = new Map<string, number>();
    for (const p of tagTop)
      if (p.username && !best.has(p.username)) best.set(p.username, p.views ?? 0);
    usernames = [...best.keys()].slice(0, AUTHORS_PER_RUN);
  } else usernames = parseUsernames(b.usernames);
  const scored: ScoredAccount[] = [],
    reels: ScoredReel[] = [];
  for (const u of usernames) {
    let a: FoundAccount;
    try {
      a = await get(`${src.id}:account:${u}`, 2, () => src.account(u));
    } catch (e) {
      const m = (e as Error).message;
      if (m.startsWith('오늘 수집 한도')) {
        skipped.push({ username: u, reason: '오늘 수집 한도' });
        break;
      }
      skipped.push({
        username: u,
        reason: m === 'NOT_FOUND' ? '계정을 찾을 수 없어요(비공개·없는 계정).' : m,
      });
      continue;
    }
    const r = scoreAccount(a, now);
    if (!r.reels.length) {
      skipped.push({
        username: u,
        reason: '조회 수가 있는 최근 릴스가 6개보다 적어 평소와 비교할 수 없어요.',
      });
      continue;
    }
    scored.push(r.account);
    reels.push(...r.reels);
  }
  const result: DiscoverResult = {
    createdAt: new Date(now).toISOString(),
    mode,
    source: src.id,
    tags,
    reels: rankReels(reels).slice(0, 40),
    accounts: rankAccounts(scored),
    tagTop: tagTop.slice(0, 24),
    skipped,
    ...stat,
  };
  st.saveResult(owner, client, result);
  return { ...discoverState(s, actor, client, deps), result };
}
export { adLibraryLinks };
