// 성과 추적 수집(유비 10/30): 갱신 시각이 된 게시물을 모아 연결 원천 → 공개 원천 순서로 수집한다.
// 서버 틱(CORA_TRACKING=1)과 '지금 새로고침'이 같은 함수를 쓴다.
import type { CoraStore } from '@/lib/db/store';
import { unseal } from '@/features/publishing/server';
import { trackingOf, type PostRow } from './store';
import { publicPost, publicBaseline, connectedPost } from './sources';
import {
  nextPollAt,
  MANUAL_GAP,
  DEFAULT_DAILY_CALLS,
  HOUR,
  DAY,
} from '@/features/tracking/utils/model';

type Env = Record<string, string | undefined>;
export type TickDeps = { env?: Env; transport?: typeof fetch; now?: () => number; limit?: number };
const BASELINE_TTL = DAY;

async function collect(
  s: CoraStore,
  p: PostRow,
  deps: TickDeps,
  now: number,
  manual: boolean
): Promise<'ok' | 'held'> {
  const env = deps.env ?? process.env,
    t = trackingOf(s),
    transport = deps.transport ?? fetch,
    signal = AbortSignal.timeout(60_000);
  const schedule = (postedAt: number | null) => nextPollAt(postedAt ?? p.added, now);
  // 1) 크리에이터가 연결한 계정의 게시물이면 인사이트(도달·저장·공유 포함).
  for (const c of t.connections(p.user_id, p.group_id)) {
    if (c.expires_at <= now || (p.username && c.username !== p.username)) continue;
    let token: string;
    try {
      token = unseal(c.token, env.CORA_SECRET_KEY ?? '');
    } catch {
      continue;
    }
    const m = await connectedPost(token, transport, p.shortcode, signal).catch(() => null);
    if (!m) continue;
    t.record(
      p.id,
      { at: now, source: 'connected', ...m.metrics },
      { username: c.username, postedAt: m.postedAt, nextPoll: schedule(m.postedAt), manual }
    );
    return 'ok';
  }
  // 2) 공개 숫자(TikHub). 키가 없거나 하루 한도에 닿으면 미룬다.
  const key = env.TIKHUB_KEY?.trim();
  if (!key) {
    t.hold(
      p.id,
      'waiting',
      '공개 숫자를 가져올 키(TIKHUB_KEY)가 서버에 없어요. 설정되면 이어서 수집해요.',
      now + 6 * HOUR
    );
    return 'held';
  }
  const cap =
    Number.isFinite(Number(env.CORA_TRACK_DAILY_CALLS)) &&
    env.CORA_TRACK_DAILY_CALLS !== '' &&
    env.CORA_TRACK_DAILY_CALLS !== undefined
      ? Number(env.CORA_TRACK_DAILY_CALLS)
      : DEFAULT_DAILY_CALLS;
  if (t.calls(p.user_id, now) >= cap) {
    t.hold(
      p.id,
      'limit',
      `오늘 공개 숫자 수집 한도(${cap}회)에 닿아 내일 이어서 수집해요.`,
      t.nextDay(now)
    );
    return 'held';
  }
  try {
    t.addCalls(p.user_id, now, 1);
    const post = await publicPost(key, transport, p.shortcode);
    const username = post.username || p.username;
    // 평소 기준은 하루에 한 번만 다시 잰다(호출 2회).
    const base = username ? t.baseline(username) : null;
    if (
      username &&
      (!base || now - base.computed > BASELINE_TTL) &&
      t.calls(p.user_id, now) + 2 <= cap
    ) {
      t.addCalls(p.user_id, now, 2);
      try {
        const b = await publicBaseline(key, transport, username, now);
        t.saveBaseline(username, b.median, b.count, now);
      } catch {
        /* 기준 없이 숫자만 */
      }
    }
    t.record(
      p.id,
      { at: now, source: 'public', ...post.metrics },
      { username, postedAt: post.postedAt, nextPoll: schedule(post.postedAt), manual }
    );
    return 'ok';
  } catch (e) {
    const m = e instanceof Error ? e.message : '수집 실패';
    if (m === 'NOT_FOUND')
      t.hold(p.id, 'error', '게시물을 찾을 수 없어요(삭제됐거나 비공개). 추적을 멈췄어요.', null);
    else t.hold(p.id, 'error', m, now + HOUR);
    return 'held';
  }
}

export async function trackingTick(s: CoraStore, deps: TickDeps = {}) {
  const now = (deps.now ?? Date.now)(),
    t = trackingOf(s);
  let collected = 0,
    held = 0;
  for (const p of t.due(now, deps.limit ?? 20)) {
    (await collect(s, p, deps, now, false)) === 'ok' ? collected++ : held++;
  }
  return { collected, held };
}

/** '지금 새로고침'. 게시물당 10분에 한 번. */
export async function refreshPost(
  s: CoraStore,
  owner: string,
  client: string,
  postId: string,
  deps: TickDeps = {}
) {
  const now = (deps.now ?? Date.now)(),
    t = trackingOf(s),
    p = t.post(owner, postId);
  if (!p || t.group(owner, p.group_id)?.client_id !== client) throw new Error('NOT_FOUND');
  if (p.last_manual && now - p.last_manual < MANUAL_GAP)
    throw new Error('같은 게시물은 10분에 한 번 새로고침할 수 있어요.');
  const r = await collect(s, p, deps, now, true);
  if (r === 'held') t.markManual(p.id, now);
  return r;
}
