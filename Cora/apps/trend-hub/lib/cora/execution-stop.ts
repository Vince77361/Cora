import type { CoraStore } from './store';
import { preparationModules } from './preparation-service';

/** Stop local application only. Never promise provider cancellation or a refund. */
export function stopExecution(s: CoraStore, actor: string, input: unknown, now = Date.now()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('INVALID_STOP');
  const b = input as Record<string, unknown>;
  if (
    b.action !== 'stop' ||
    b.confirm !== true ||
    typeof b.clientId !== 'string' ||
    !b.clientId ||
    typeof b.id !== 'string' ||
    !/^[A-Za-z0-9-]{1,80}$/.test(b.id)
  )
    throw new Error('INVALID_STOP');
  const { p } = preparationModules(s);
  return s.withClientAccess(actor, b.clientId, owner => {
    if (actor !== owner) throw new Error('OWNER_REQUIRED');
    const run = p.runById(owner, b.clientId as string, b.id as string);
    if (!run) throw new Error('NOT_FOUND');
    if (run.state === 'unknown' && run.error === 'USER_STOPPED')
      return { id: run.id, state: run.state, reused: true };
    if (run.state !== 'running') throw new Error('CONFLICT');
    p.finish(owner, run.id, 'unknown', 'USER_STOPPED', run.data, now);
    p.pause(owner, run.clientId, now);
    return { id: run.id, state: 'unknown', reused: false };
  });
}
