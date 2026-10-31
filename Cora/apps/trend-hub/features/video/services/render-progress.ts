// D41 렌더 진행 상태(서버 메모리). 렌더 요청이 끝날 때까지 같은 사용자·문서로 읽는다. 다른 사용자는 볼 수 없다.
import type { RenderProgress } from '../render/scene-video';
const live = new Map<string, RenderProgress & { since: number }>();
const key = (user: string, doc: string) => user + '\u0000' + doc;
export const setRenderProgress = (
  user: string,
  doc: string,
  p: RenderProgress,
  now = Date.now()
) => {
  const k = key(user, doc),
    old = live.get(k);
  live.set(k, { ...p, since: old?.since ?? now });
};
export const getRenderProgress = (user: string, doc: string) => live.get(key(user, doc)) ?? null;
export const clearRenderProgress = (user: string, doc: string) => {
  live.delete(key(user, doc));
};
