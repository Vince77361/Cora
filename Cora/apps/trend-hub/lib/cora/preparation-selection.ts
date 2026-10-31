/** Open a fresh server snapshot only after preserving the previous edit. */
export async function openPreparationSelection<
  T extends { id: string; project: unknown | null },
>(options: {
  itemId: string;
  checkpoint: () => Promise<unknown>;
  read: () => Promise<{ items: T[] } | undefined>;
  isCurrent: () => boolean;
  apply: (item: T) => void;
}): Promise<boolean> {
  await options.checkpoint();
  if (!options.isCurrent()) return false;
  const snapshot = await options.read();
  if (!snapshot || !options.isCurrent()) return false;
  const item = snapshot.items.find(item => item.id === options.itemId);
  if (!item?.project)
    throw new Error(
      '현재 고객사에서 이 콘텐츠를 열 수 없습니다. 삭제·이동 또는 권한 변경을 확인해 주세요.'
    );
  options.apply(item);
  return true;
}
