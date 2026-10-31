// 자동 게시 화면의 상태와 동작(유비 10/30). 고객사 소유자만 설정·취소한다.
import type { CoraStore } from '@/lib/db/store';
import { igOf } from './instagram-connect';
import { preparationModules } from '@/features/planning/server';
import { toSeoulLocal } from '@/features/publishing/utils/ops-time';
import { autopostOf } from './after-approval';
import { validateSettings, liveGate, PUBLISH_SCOPE } from '@/features/publishing/utils/rules';

type Env = Record<string, string | undefined>;
function ownerOf(s: CoraStore, actor: string, client: string) {
  if (typeof client !== 'string' || !client || client.length > 80)
    throw new Error('브랜드를 골라 주세요.');
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('브랜드 소유자만 자동 게시를 설정할 수 있어요.');
    return owner;
  });
}

export function autopostState(s: CoraStore, actor: string, client: string, env: Env = process.env) {
  const owner = ownerOf(s, actor, client),
    auto = autopostOf(s),
    settings = auto.settings(owner, client);
  const raw = igOf(s).accounts(owner);
  const accounts = raw.map(a => ({
    igUserId: a.igUserId,
    username: a.username,
    active: a.active,
    canPublish: a.scopes.includes(PUBLISH_SCOPE),
  }));
  const chosen = raw.find(a => a.igUserId === settings.igUserId);
  const gate = liveGate({ env, scopes: chosen?.scopes ?? [], allowLive: settings.allowLive });
  const plans = auto.targets(owner, client).map(t => {
    const q = s.publicationQueue.get(owner, t.queueId),
      draft = q?.draft_id ? s.publications(owner, q.draft_id)[0] : null,
      at = draft ? Date.parse(draft.scheduledAt) : NaN;
    return {
      queueId: t.queueId,
      state: q?.state ?? 'unknown',
      live: t.live,
      scheduledLocal: Number.isFinite(at) ? toSeoulLocal(at).replace('T', ' ') : '',
      accountLabel: draft?.accountLabel ?? '',
      title: draft?.title ?? '',
      publicUrl: q?.public_url ?? null,
      attempts: q?.attempts ?? 0,
    };
  });
  const prof = preparationModules(s).p.profile(owner, client);
  return {
    owner: true,
    settings,
    accounts,
    gate,
    plans,
    preparation: {
      enabled: prof.settings.enabled,
      cadence: prof.settings.cadence,
      nextAt: prof.nextAt,
    },
    running: env.CORA_SCHEDULER === '1' && env.CORA_AUTOPOST === '1',
  };
}

export function autopostAction(
  s: CoraStore,
  actor: string,
  client: string,
  b: Record<string, unknown>,
  now = Date.now(),
  env: Env = process.env
) {
  const owner = ownerOf(s, actor, client),
    auto = autopostOf(s);
  if (b.action === 'save-settings') {
    const settings = validateSettings(b.settings);
    if (
      settings.igUserId &&
      !igOf(s)
        .accounts(owner)
        .some(a => a.igUserId === settings.igUserId)
    )
      throw new Error('게시할 Instagram 계정을 연결된 계정 중에서 골라 주세요.');
    auto.save(owner, client, settings, now);
  } else if (b.action === 'cancel') {
    const id = typeof b.queueId === 'string' ? b.queueId : '';
    if (auto.targetOf(owner, id)?.clientId !== client) throw new Error('NOT_FOUND');
    if (!s.publicationQueue.cancel(owner, id, now))
      throw new Error('이미 올리는 중이거나 끝난 예약은 취소할 수 없어요.');
  } else throw new Error('지원하지 않는 작업입니다.');
  return autopostState(s, actor, client, env);
}
