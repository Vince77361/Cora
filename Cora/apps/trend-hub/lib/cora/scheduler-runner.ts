import { preparationTick } from './preparation-service';
import { productMode } from './release';
import { store } from './store';
import { schedulerHandlers } from './scheduler-handlers';
import { generateText } from './gateway';
import { notifyUser } from './notifier';
import { loopDailyTick } from './loop-service';
import { autopostProviderFor } from '@/features/autopost/server';
import { trackingTick } from '@/features/creator-tracking/server';

/** 자동 게시(유비 10/30): 예약 게시 틱. 데모 서버는 기본 꺼짐. */
const autopostOn = () => process.env.CORA_AUTOPOST === '1';
/** 인플루언서 성과 추적 수집(유비 10/30). TikHub 호출 비용이 들어 데모 서버는 기본 꺼짐. */
const trackingOn = () => process.env.CORA_TRACKING === '1';
async function trackingStep() {
  if (trackingOn()) {
    try {
      await trackingTick(store());
    } catch {
      /* 게시물마다 상태에 남는다 */
    }
  }
}

/**
 * In-process worker loop. Started once per Node process from instrumentation.ts when
 * CORA_SCHEDULER=1; otherwise jobs only advance through the manual "run now" API action.
 * Leases in the database make an overlapping second process safe; this loop is not a
 * distributed scheduler and must be replaced by a dedicated worker before public operation.
 */
const g = globalThis as unknown as {
  coraSchedulerTimer?: NodeJS.Timeout;
  coraSchedulerBusy?: boolean;
};
export const TICK_MS = Number(process.env.CORA_SCHEDULER_TICK_MS) || 15000;
export function handlers() {
  return schedulerHandlers(store(), {
    generate: generateText,
    autopost: autopostOn(),
    providerFor: autopostProviderFor(store()),
  });
}
export async function runOnce(user?: string) {
  if (productMode() === 'focused') {
    if (g.coraSchedulerBusy) return [];
    g.coraSchedulerBusy = true;
    try {
      const prepared = await preparationTick(
        store(),
        {
          generate: (owner, prompt) => generateText(owner, prompt, 'json'),
          automaticEnabled:
            process.env.CORA_SCHEDULER === '1' && process.env.CORA_SCHEDULER_AI === '1',
        },
        user
      );
      // 자동 게시: 승인 후 예약된 게시 틱만 돈다(레시피 실행은 focused에서 계속 건너뜀).
      if (autopostOn()) {
        try {
          await store().scheduler.runDue(handlers(), { user });
        } catch {
          /* 작업별 실행 기록에 남는다 */
        }
      }
      if (!user) await trackingStep();
      return prepared;
    } finally {
      g.coraSchedulerBusy = false;
    }
  }
  if (g.coraSchedulerBusy) return [];
  g.coraSchedulerBusy = true;
  try {
    const results = await store().scheduler.runDue(handlers(), { user });
    for (const r of results) {
      if (r.outcome !== 'failed') continue;
      const job = store()
        .scheduler.list(r.userId)
        .find(j => j.id === r.id);
      if (job?.state === 'failed')
        notifyUser(r.userId, 'schedule_failed', {
          title: '예약 작업이 3회 실패해 멈췄습니다',
          body: r.kind === 'recipe_run' ? '레시피 반복 실행' : '모의 게시 자동 진행',
          link: '/studio',
        });
    }
    try {
      await loopDailyTick(store());
    } catch {
      /* daily loop review must never stop the job loop */
    }
    if (!user) await trackingStep();
    return results;
  } finally {
    g.coraSchedulerBusy = false;
  }
}
export function startScheduler() {
  if (
    productMode() === 'focused' &&
    process.env.CORA_SCHEDULER_AI !== '1' &&
    !autopostOn() &&
    !trackingOn()
  )
    return false;
  if (g.coraSchedulerTimer || process.env.CORA_SCHEDULER !== '1') return false;
  g.coraSchedulerTimer = setInterval(() => {
    void runOnce().catch(() => {
      /* run log already records per-job failures; never crash the server */
    });
  }, TICK_MS);
  g.coraSchedulerTimer.unref();
  return true;
}
export function schedulerEnabled() {
  return (
    process.env.CORA_SCHEDULER === '1' &&
    (productMode() === 'labs' ||
      process.env.CORA_SCHEDULER_AI === '1' ||
      autopostOn() ||
      trackingOn())
  );
}
