// 게시물 목록 줄에 보여 줄 지표 문장을 만든다.
import type { MeasuredPost } from '@/lib/cora/strategy-model';

const number = (n: number | null) => (n === null ? '자료 없음' : n.toLocaleString('ko-KR'));
const INSIGHTS = [
  ['reach', '도달'],
  ['saves', '저장'],
  ['shares', '공유'],
  ['views', '조회'],
] as const;

/** 좋아요·댓글은 항상, 인사이트 지표는 관측된 것만 보여 준다. */
export function postMetricText(
  p: Pick<MeasuredPost, 'likes' | 'comments' | 'shares' | 'saves' | 'views' | 'reach'>
) {
  return [
    `좋아요 ${number(p.likes)}`,
    `댓글 ${number(p.comments)}`,
    ...INSIGHTS.filter(([k]) => p[k] !== null).map(([k, label]) => `${label} ${number(p[k])}`),
  ].join(' / ');
}
