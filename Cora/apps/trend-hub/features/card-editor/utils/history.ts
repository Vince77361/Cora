import type { Draft } from './model';

/** 실행 취소·다시 실행 기록. past의 마지막이 가장 최근에 되돌릴 수 있는 판이다. */
export type History = { past: Draft[]; future: Draft[] };
export const emptyHistory: History = { past: [], future: [] };

/** 같은 작업의 600ms 안 연속 입력(글자 치기)은 한 기록으로 묶는다. */
export const GROUP_MS = 600;
/** 기록은 최대 50개. */
export const HISTORY_LIMIT = 50;

/**
 * 판이 바뀌었을 때 직전 판(prev)을 기록에 넣는다. 시간은 인자로 받는다(now: 이번 변경, at: 직전 변경).
 * 처음 입력이거나 마지막 변경 뒤 600ms가 넘게 지났으면 새 기록을 만들고, 아니면 앞 기록에 묶는다.
 * 새 변경은 늘 다시 실행 목록을 지운다.
 */
export function pushHistory(h: History, prev: Draft, now: number, at: number): History {
  const past =
    now - at > GROUP_MS || !h.past.length ? [...h.past.slice(-(HISTORY_LIMIT - 1)), prev] : h.past;
  return { past, future: [] };
}
