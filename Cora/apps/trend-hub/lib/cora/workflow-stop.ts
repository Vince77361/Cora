import type { CoraStore } from './store';
import { strategyChatModule } from './strategy-chat';
import { brandReviewModule } from './brand-review';
import { strategyModule } from './strategy';

/** Stops local result application; reservations and provider processing are retained. */
export function stopWorkflow(s: CoraStore, actor: string, input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_STOP');
  const b = input as Record<string, unknown>;
  if (
    b.action !== 'stop' ||
    b.confirm !== true ||
    typeof b.clientId !== 'string' ||
    !b.clientId ||
    typeof b.id !== 'string' ||
    !/^[A-Za-z0-9-]{1,80}$/.test(b.id) ||
    !['chat', 'brand_profile', 'brand_memory'].includes(String(b.kind))
  )
    throw new Error('INVALID_STOP');
  const kind = b.kind,
    chat = kind === 'chat' ? strategyChatModule(s) : null,
    brand = kind !== 'chat' ? brandReviewModule(s) : null,
    strategy = strategyModule(s);
  return s.withClientAccess(actor, b.clientId, owner => {
    if (actor !== owner) throw new Error('OWNER_REQUIRED');
    const client = b.clientId as string,
      id = b.id as string;
    if (chat) {
      const t = chat.get(owner, client, id);
      if (t.status === 'failed' && t.errorCode === 'USER_STOPPED')
        return { id, state: 'unknown', reused: true };
      if (t.status !== 'running') throw new Error('CONFLICT');
      chat.finish(owner, client, id, 'failed', null, 'USER_STOPPED');
      strategy.finish(owner, client, 'chat:' + t.requestKey, 'unknown');
    } else {
      const t = brand!.get(owner, client, id);
      if (t.kind !== (kind === 'brand_profile' ? 'profile' : 'memory') || t.method === 'human')
        throw new Error('NOT_FOUND');
      if (t.status === 'failed' && t.errorCode === 'USER_STOPPED')
        return { id, state: 'unknown', reused: true };
      if (t.status !== 'running') throw new Error('CONFLICT');
      brand!.update(owner, client, {
        ...t,
        status: 'failed',
        result: null,
        errorCode: 'USER_STOPPED',
        errorDetail: null,
      });
      strategy.finish(owner, client, 'review:' + t.requestKey, 'unknown');
    }
    return { id, state: 'unknown', reused: false };
  });
}
