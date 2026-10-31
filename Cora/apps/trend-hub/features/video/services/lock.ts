/** One FFmpeg job per user at a time across render, motion and clip routes (same rule the original render route had). */
const active = new Set<string>();
export class BusyError extends Error {
  constructor() {
    super('이미 영상 작업 중입니다. 끝난 뒤 다시 시도해 주세요.');
  }
}

/**
 * 작업 15: 서버 전체에서 동시에 도는 FFmpeg 작업 수. 최종 렌더 하나가 FFmpeg만 약 470MB를 쓰므로
 * 계정 5개가 한꺼번에 렌더하면 메모리가 넘친다. 넘치는 작업은 거절하지 않고 차례를 기다린다.
 */
export const renderSlots = () => {
  const n = Number(process.env.CORA_RENDER_CONCURRENCY);
  return Number.isInteger(n) && n > 0 ? n : 1;
};
let running = 0;
const waiting: (() => void)[] = [];
export const renderQueue = () => ({ running, waiting: waiting.length });
async function slot() {
  if (running < renderSlots()) {
    running++;
    return;
  }
  await new Promise<void>(resolve => waiting.push(resolve)); // release()가 자리를 넘겨준다(running 그대로)
}
function release() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

export async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  if (active.has(userId)) throw new BusyError();
  active.add(userId);
  try {
    await slot();
    try {
      return await fn();
    } finally {
      release();
    }
  } finally {
    active.delete(userId);
  }
}
