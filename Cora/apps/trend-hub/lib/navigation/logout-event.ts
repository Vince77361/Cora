// 로그아웃 한 곳(10/31): 위 메뉴의 로그아웃이 열린 화면들에 먼저 묻는다.
// 화면은 cancel()로 막거나(미저장 변경 확인을 거절), waitFor()로 끝날 때까지 기다리게(복구함 보관) 할 수 있다.
export interface LogoutRequest {
  cancel(): void;
  waitFor(work: Promise<unknown>): void;
}
type Handler = (r: LogoutRequest) => void;
const handlers = new Set<Handler>();

export function onLogout(handler: Handler) {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** 모든 화면이 허락하고 기다릴 일이 모두 끝나면 true. 하나라도 막거나 실패하면 false(로그아웃하지 않는다). */
export async function requestLogout() {
  let cancelled = false;
  const work: Promise<unknown>[] = [];
  for (const h of [...handlers]) {
    h({
      cancel: () => {
        cancelled = true;
      },
      waitFor: p => {
        work.push(p);
      },
    });
    if (cancelled) return false;
  }
  try {
    await Promise.all(work);
  } catch {
    return false;
  }
  return true;
}
