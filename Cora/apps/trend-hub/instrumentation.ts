/** Next.js instrumentation hook: starts the opt-in Cora background scheduler in the Node runtime only. */
// 서버 전용 모듈은 반드시 `process.env.NEXT_RUNTIME==='nodejs'` 블록 안에서만 불러온다(엣지 빌드가 이 조건으로 코드를 걸러 낸다).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.CORA_SCHEDULER === '1' && process.env.CORA_PRODUCT_MODE === 'labs') {
      const m = await import('@/features/publishing/server');
      m.startScheduler();
    }
    // 작업 9: 하루 한 번 자동 백업(CORA_AUTO_BACKUP=0이면 끔)과 처리되지 않은 오류 알림(CORA_ALERT_WEBHOOK이 있을 때만).
    const { sendAlert } = await import('@/lib/ops/ops-alerts');
    const { startAutoBackup } = await import('@/lib/db/auto-backup');
    startAutoBackup(process.env, e => void sendAlert('자동 백업', e));
    // 보관 기한 정리(개인정보처리방침의 보유 기간): 휴지통·끊은 연결·AI 답변 사본·이전 사본.
    const { startRetention, runRetention } = await import('@/lib/db/retention');
    const { store } = await import('@/lib/db/store');
    const { aiCacheRoot } = await import('@/lib/ai/portable-gateway');
    const { dataDirOf } = await import('@/lib/db/boot');
    startRetention(
      process.env,
      () =>
        store().module(
          'retention',
          db => () =>
            runRetention(db, { dataDir: dataDirOf(process.env), aiCacheDir: aiCacheRoot() })
        )(),
      e => void sendAlert('보관 기한 정리', e)
    );
    process.on(
      'unhandledRejection',
      e => void sendAlert('처리되지 않은 오류(unhandledRejection)', e)
    );
  }
}

/** 요청 처리 중 오류(Next.js 15): 운영자에게 알린다. 응답은 Next가 그대로 처리한다. */
export async function onRequestError(error: unknown, request: { path: string; method: string }) {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { sendAlert } = await import('@/lib/ops/ops-alerts');
    await sendAlert(`${request.method} ${request.path.split('?')[0]}`, error);
  }
}
