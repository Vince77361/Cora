'use client';
// 재생 시계: 시각을 React 상태 밖에 두고 뷰어·재생선만 구독한다(초당 60번 편집기 전체를 다시 그리지 않게).
import { useSyncExternalStore, useEffect, useRef } from 'react';

export interface Clock {
  time: () => number;
  playing: () => boolean;
  seek: (t: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  setTotal: (n: number) => void;
  subscribe: (f: () => void) => () => void;
}

export function createClock(): Clock {
  let t = 0,
    total = 0,
    playing = false,
    raf = 0,
    last = 0;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach(f => f());
  const tick = (now: number) => {
    t = Math.min(total, t + (now - last) / 1000);
    last = now;
    if (t >= total) {
      playing = false;
      emit();
      return;
    }
    emit();
    raf = requestAnimationFrame(tick);
  };
  const clock: Clock = {
    time: () => t,
    playing: () => playing,
    seek: n => {
      t = Math.max(0, Math.min(total, n));
      emit();
    },
    play: () => {
      if (playing) return;
      if (t >= total - 1e-3) t = 0;
      playing = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
      emit();
    },
    pause: () => {
      if (!playing) return;
      playing = false;
      cancelAnimationFrame(raf);
      emit();
    },
    toggle: () => (playing ? clock.pause() : clock.play()),
    setTotal: n => {
      total = n;
      if (t > total) {
        t = total;
        emit();
      }
    },
    subscribe: f => {
      subs.add(f);
      return () => subs.delete(f);
    },
  };
  return clock;
}
export function useClock() {
  const ref = useRef<Clock | null>(null);
  if (!ref.current) ref.current = createClock();
  useEffect(() => () => ref.current?.pause(), []);
  return ref.current;
}
/** 시각·재생 여부를 구독한다. */
export const useTime = (c: Clock) => useSyncExternalStore(c.subscribe, c.time, c.time);
export const usePlaying = (c: Clock) => useSyncExternalStore(c.subscribe, c.playing, c.playing);
/** 0:12.4 */
export const timecode = (t: number) =>
  `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
