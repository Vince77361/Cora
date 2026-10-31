// 크리에이터 연결 링크(유비 10/30): 브랜드가 만든 링크(7일)로 크리에이터가 Cora 가입 없이 Instagram 읽기 권한을 연결한다.
// 기존 콜백 주소를 그대로 쓰고, state가 이 표에 있을 때만 이 흐름으로 처리한다. 토큰은 그 묶음 추적에만 쓴다.
import { randomBytes } from 'node:crypto';
import type { CoraStore } from '@/lib/cora/store';
import { igConfig, seal, IG_READ_SCOPES } from '@/lib/cora/instagram-connect';
import { igOf } from '@/lib/cora/instagram-connect';
import { trackingOf } from './store';

type Env = Record<string, string | undefined>;
type Exchange = (
  code: unknown
) => Promise<{ token: string; expiresIn: number; igId: string; username: string }>;
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/** 링크 화면에 보여 줄 것: 브랜드·묶음 이름, 유효 여부, 연결된 계정 이름. 토큰·계정 ID는 내보내지 않는다. */
export function inviteView(s: CoraStore, token: string, now = Date.now()) {
  const inv = TOKEN.test(token) ? trackingOf(s).invite(token) : null;
  if (!inv)
    return {
      valid: false,
      brand: '',
      group: '',
      connected: null as string | null,
      expiresAt: null as string | null,
    };
  const brand = s.clients.get(inv.user_id, inv.client_id)?.name ?? '';
  const conn =
    trackingOf(s)
      .connections(inv.user_id, inv.group_id)
      .find(c => c.invite === token) ?? null;
  return {
    valid: inv.expires > now || !!conn,
    brand,
    group: inv.name,
    connected: conn?.username ?? null,
    expiresAt: new Date(inv.expires).toISOString(),
  };
}

export function isCreatorState(s: CoraStore, state: unknown) {
  return typeof state === 'string' && state.length <= 256 && trackingOf(s).hasState(state);
}

/** Instagram 승인 주소. 읽기 권한(기본 정보·인사이트)만, 게시 권한은 없다. */
export function creatorStart(
  s: CoraStore,
  token: string,
  now = Date.now(),
  env: Env = process.env
) {
  const inv = TOKEN.test(token) ? trackingOf(s).invite(token) : null;
  if (!inv || inv.expires <= now)
    throw new Error('연결 링크가 만료됐어요. 브랜드에 새 링크를 요청해 주세요.');
  const c = igConfig(env);
  if (!c.appId || !c.redirect) throw new Error('이 서버는 아직 Instagram 연결 준비가 안 됐어요.');
  const state = randomBytes(24).toString('base64url');
  trackingOf(s).putState(state, token, now);
  const u = new URL('https://www.instagram.com/oauth/authorize');
  u.searchParams.set('client_id', c.appId);
  u.searchParams.set('redirect_uri', c.redirect);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', IG_READ_SCOPES.join(','));
  u.searchParams.set('state', state);
  return u.href;
}

/** 콜백 처리. 돌아갈 화면 경로를 돌려준다(코드·토큰·state는 경로에 넣지 않는다). */
export async function creatorFinish(
  s: CoraStore,
  q: { code: unknown; state: unknown; denied: boolean },
  now = Date.now(),
  env: Env = process.env,
  exchange?: Exchange
) {
  const t = trackingOf(s),
    token = typeof q.state === 'string' ? t.takeState(q.state, now) : null;
  if (!token) return '/?creator=expired';
  const inv = t.invite(token);
  if (!inv) return '/?creator=expired';
  const back = (result: string) => `/creator/connect/${token}?result=${result}`;
  if (q.denied) return back('denied');
  try {
    const r = await (exchange ?? ((code: unknown) => igOf(s).exchangeCode(code)))(q.code);
    t.saveConnection(
      {
        userId: inv.user_id,
        groupId: inv.group_id,
        igUserId: r.igId,
        username: r.username,
        token: seal(r.token, env.CORA_SECRET_KEY ?? ''),
        expiresAt: now + r.expiresIn * 1000,
        scopes: IG_READ_SCOPES.join(','),
        invite: token,
      },
      now
    );
    t.useInvite(token, now);
    return back('connected');
  } catch {
    return back('failed');
  }
}

/** 크리에이터가 같은 링크에서 연결을 끊는다. 저장된 토큰을 지운다. */
export function creatorDisconnect(s: CoraStore, token: string) {
  return TOKEN.test(token) && trackingOf(s).removeConnectionByInvite(token);
}
