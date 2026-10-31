// 성과 추적 화면의 상태와 동작(유비 10/30). 브랜드 소유자만 쓴다. 크리에이터 토큰·계정 ID는 내보내지 않는다.
import type { CoraStore } from '@/lib/db/store';
import { trackingOf } from './store';
import {
  parsePostUrl,
  multipleOf,
  totals,
  downsample,
  DEFAULT_DAILY_CALLS,
  DAY,
  type Metrics,
} from '@/features/tracking/utils/model';

type Env = Record<string, string | undefined>;
export const INVITE_TTL = 7 * DAY;
const iso = (n: number | null) => (n === null ? null : new Date(n).toISOString());

function ownerOf(s: CoraStore, actor: string, client: string) {
  if (typeof client !== 'string' || !client || client.length > 80)
    throw new Error('브랜드를 골라 주세요.');
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('브랜드 소유자만 성과 추적을 쓸 수 있어요.');
    return owner;
  });
}

export function trackingState(
  s: CoraStore,
  actor: string,
  client: string,
  env: Env = process.env,
  now = Date.now()
) {
  const owner = ownerOf(s, actor, client),
    t = trackingOf(s);
  const groups = t.groups(owner, client).map(g => {
    const posts = t.posts(owner, g.id).map(p => {
      const snaps = t.snapshots(p.id),
        last = snaps.at(-1),
        latest: Metrics | null = last
          ? {
              views: last.views,
              likes: last.likes,
              comments: last.comments,
              reach: last.reach,
              saves: last.saves,
              shares: last.shares,
            }
          : null;
      const baseline = p.username ? (t.baseline(p.username)?.median ?? null) : null;
      return {
        id: p.id,
        shortcode: p.shortcode,
        url: p.url,
        username: p.username,
        postedAt: iso(p.posted_at),
        source: p.source as 'public' | 'connected' | null,
        status: p.status,
        error: p.error,
        lastPolledAt: iso(p.last_polled),
        nextPollAt: iso(p.next_poll),
        latest,
        baseline,
        multiple: multipleOf(latest?.views ?? null, baseline),
        series: downsample(snaps).map(x => ({
          at: new Date(x.at).toISOString(),
          views: x.views,
          likes: x.likes,
        })),
      };
    });
    const connections = t.connections(owner, g.id).map(c => ({
      id: c.id,
      username: c.username,
      connectedAt: new Date(c.connected).toISOString(),
      active: c.expires_at > now,
      insights: c.scopes.split(',').includes('instagram_business_manage_insights'),
    }));
    const invites = t
      .invites(owner, g.id)
      .filter(i => !i.used && i.expires > now)
      .map(i => ({
        path: `/creator/connect/${i.token}`,
        expiresAt: new Date(i.expires).toISOString(),
      }));
    return {
      id: g.id,
      name: g.name,
      posts,
      totals: totals(posts.map(p => p.latest).filter((m): m is Metrics => !!m)),
      connections,
      invites,
    };
  });
  const limit = env.CORA_TRACK_DAILY_CALLS
    ? Number(env.CORA_TRACK_DAILY_CALLS)
    : DEFAULT_DAILY_CALLS;
  return {
    owner: true,
    groups,
    calls: { used: t.calls(owner, now), limit },
    keyReady: !!env.TIKHUB_KEY?.trim(),
    running: env.CORA_SCHEDULER === '1' && env.CORA_TRACKING === '1',
  };
}

export function trackingAction(
  s: CoraStore,
  actor: string,
  client: string,
  b: Record<string, unknown>,
  now = Date.now(),
  env: Env = process.env
) {
  const owner = ownerOf(s, actor, client),
    t = trackingOf(s);
  const group = () => {
    const id = typeof b.groupId === 'string' ? b.groupId : '';
    const g = t.group(owner, id);
    if (!g || g.client_id !== client) throw new Error('NOT_FOUND');
    return g;
  };
  if (b.action === 'create-group') {
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!name || Array.from(name).length > 40)
      throw new Error('추적 묶음 이름을 1~40자로 적어 주세요.');
    if (t.groups(owner, client).length >= 30)
      throw new Error('추적 묶음은 브랜드마다 30개까지예요.');
    t.createGroup(owner, client, name, now);
  } else if (b.action === 'add-post') {
    const g = group(),
      code = parsePostUrl(b.url);
    if (t.posts(owner, g.id).length >= 100) throw new Error('한 묶음에 게시물은 100개까지예요.');
    t.addPost(owner, g.id, code, `https://www.instagram.com/p/${code}/`, now);
  } else if (b.action === 'remove-post') {
    const id = typeof b.postId === 'string' ? b.postId : '';
    const p = t.post(owner, id);
    if (!p || t.group(owner, p.group_id)?.client_id !== client || !t.removePost(owner, id))
      throw new Error('NOT_FOUND');
  } else if (b.action === 'create-invite') {
    t.createInvite(owner, group().id, now, INVITE_TTL);
  } else if (b.action === 'remove-connection') {
    const id = typeof b.connectionId === 'string' ? b.connectionId : '';
    const g = group();
    if (!t.connections(owner, g.id).some(c => c.id === id) || !t.removeConnection(owner, id))
      throw new Error('NOT_FOUND');
  } else throw new Error('지원하지 않는 작업입니다.');
  return trackingState(s, actor, client, env, now);
}
