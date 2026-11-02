// 결과 화면 한 목록: 카드뉴스 저장본과 영상 문서를 고친 시각 순으로 섞는다. 영상 쪽을 먼저 다룬다.
export interface VideoSummary {
  id: string;
  title: string;
  clientId: string | null;
  version: number;
  updatedAt: string;
  scenes: number;
  seconds: number;
  /** 가장 최근 최종 MP4. stale이면 저장본이 그 뒤로 바뀌었다. */
  final: { id: string; version: number; createdAt: string; stale: boolean } | null;
}
export interface CardSummary {
  id: string;
  title: string;
  clientId?: string;
  version: number;
  updatedAt: string;
  brand: string;
  count: number;
  workStatus?: string;
  ownerEmail?: string;
}
export type LibraryKind = 'all' | 'video' | 'card';
export type LibraryItem = ({ kind: 'video' } & VideoSummary) | ({ kind: 'card' } & CardSummary);
/** 주소의 kind(video·card)로 결과 화면 처음 탭을 고른다. 모르는 값은 전체. */
export function libraryKindFrom(search: string): LibraryKind {
  const k = new URLSearchParams(search).get('kind');
  return k === 'video' || k === 'card' ? k : 'all';
}
export const LIBRARY_KINDS: [LibraryKind, string][] = [
  ['all', '전체'],
  ['video', '영상'],
  ['card', '카드뉴스'],
];
/** client: ''=전체, 'unassigned'=고객사 미지정, 그 밖=그 고객사. 상태 필터는 카드에만 있어 고르면 영상은 빠진다. */
export function libraryItems(
  cards: CardSummary[],
  videos: VideoSummary[],
  f: { kind: LibraryKind; client: string; status: string }
): LibraryItem[] {
  const byClient = (c: string | null | undefined) =>
    !f.client || (f.client === 'unassigned' ? !c : c === f.client);
  const out: LibraryItem[] = [
    ...(f.kind === 'card' || f.status
      ? []
      : videos.filter(v => byClient(v.clientId)).map(v => ({ kind: 'video' as const, ...v }))),
    ...(f.kind === 'video'
      ? []
      : cards
          .filter(
            c => byClient(c.clientId) && (!f.status || (c.workStatus ?? 'draft') === f.status)
          )
          .map(c => ({ kind: 'card' as const, ...c }))),
  ];
  return out.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
/** 영상 줄의 상태 문장. */
export function videoStatus(v: VideoSummary) {
  if (!v.final) return 'MP4 아직 없음';
  return v.final.stale
    ? `MP4는 v${v.final.version} · 저장본 v${v.version}로 다시 만들기 필요`
    : 'MP4 완성';
}
