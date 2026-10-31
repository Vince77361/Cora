import type { AccountSnapshot } from './strategy-model';
/** Human annotations live beside collected measurements; never in the API source copy. */
export interface PostTopicNote {
  snapshotKey: string;
  postId: string;
  topic: string;
}
export const topicSnapshotKey = (s: AccountSnapshot) =>
  JSON.stringify([
    s.platform,
    s.handle.toLowerCase(),
    s.observedAt,
    s.periodStart,
    s.periodEnd,
    s.origin?.accountId ?? null,
  ]);
export function validatePostTopicNotes(
  value: unknown,
  snapshots: AccountSnapshot[]
): PostTopicNote[] {
  if (!Array.isArray(value) || value.length > 1000)
    throw new Error('공식 자료 주제 메모는 1000개 이내입니다.');
  const seen = new Set<string>();
  return value.map(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('주제 메모 형식을 확인해 주세요.');
    const n = raw as Record<string, unknown>;
    if (
      Object.keys(n).some(k => !['snapshotKey', 'postId', 'topic'].includes(k)) ||
      typeof n.snapshotKey !== 'string' ||
      typeof n.postId !== 'string' ||
      typeof n.topic !== 'string' ||
      n.topic.length > 80 ||
      !n.topic.trim() ||
      /[\r\n\u0000-\u001f\u007f]/.test(n.topic)
    )
      throw new Error('주제 메모는 게시물에 대응하는 80자 이내 한 줄이어야 합니다.');
    const s = snapshots.find(
      s => s.source === 'official_api' && topicSnapshotKey(s) === n.snapshotKey
    );
    if (!s || !s.posts.some(p => p.id === n.postId))
      throw new Error('주제 메모의 공식 관측 자료와 게시물을 확인해 주세요.');
    const key = JSON.stringify([n.snapshotKey, n.postId]);
    if (seen.has(key)) throw new Error('같은 게시물 주제 메모가 중복되어 있습니다.');
    seen.add(key);
    return { snapshotKey: n.snapshotKey, postId: n.postId, topic: n.topic.trim() };
  });
}
export function applyPostTopicNotes(
  s: AccountSnapshot,
  notes: PostTopicNote[] = []
): AccountSnapshot {
  if (s.source !== 'official_api') return s;
  const key = topicSnapshotKey(s),
    tags = new Map(notes.filter(n => n.snapshotKey === key).map(n => [n.postId, n.topic]));
  return {
    ...s,
    posts: s.posts.map(p => (tags.has(p.id) ? { ...p, topic: tags.get(p.id)! } : p)),
  };
}
export function setPostTopicNote(
  notes: PostTopicNote[] | undefined,
  s: AccountSnapshot,
  postId: string,
  topic: string
): PostTopicNote[] {
  const snapshotKey = topicSnapshotKey(s),
    next = (notes ?? []).filter(n => n.snapshotKey !== snapshotKey || n.postId !== postId);
  return topic.trim() ? [...next, { snapshotKey, postId, topic }] : next;
}
