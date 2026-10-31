'use client';
// AI 글쓰기 켜짐 여부(서버 설정). 꺼진 서버면 AI 버튼을 누르기 전에 이유를 보여 준다. 한 번만 묻는다.
import { useEffect, useState } from 'react';

export type TextAi = { enabled: boolean; reason: string };
let cached: Promise<TextAi | null> | null = null;
const load = () =>
  (cached ??= fetch('/api/cora/session', { cache: 'no-store' })
    .then(r => r.json())
    .then(v => v.textAi ?? null)
    .catch(() => null));

/** 모르는 동안은 null(켜진 것으로 다룬다). */
export function useTextAi() {
  const [v, setV] = useState<TextAi | null>(null);
  useEffect(() => {
    let live = true;
    void load().then(x => {
      if (live) setV(x);
    });
    return () => {
      live = false;
    };
  }, []);
  return v;
}
/** 꺼져 있으면 그 이유, 아니면 null. */
export const textAiOff = (v: TextAi | null) => (v && !v.enabled ? v.reason : null);
