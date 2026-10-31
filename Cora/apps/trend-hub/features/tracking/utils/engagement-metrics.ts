import type { AccountSnapshot } from '@/features/planning';

export const engagementDefinitions = {
  version: 1,
  followers: {
    id: 'likes-comments-per-observed-follower-v1',
    label: '팔로워 기준 좋아요·댓글률',
    numerator: ['likes', 'comments'],
    denominator: 'observed_followers',
    aggregation: 'mean_of_post_rates',
    unit: 'percent',
  },
  reach: {
    id: 'likes-comments-per-post-reach-v1',
    label: '도달 기준 좋아요·댓글률',
    numerator: ['likes', 'comments'],
    denominator: 'post_reach',
    aggregation: 'mean_of_post_rates',
    unit: 'percent',
  },
} as const;
/** A descriptive mean of imported post ratios; neither total engagement nor unique engaged people. */
export function reachEngagement(snapshot: AccountSnapshot) {
  const excluded = { restricted: 0, numeratorMissing: 0, reachMissing: 0, reachZero: 0 };
  const posts = snapshot.posts.map(p => {
    const reason =
      snapshot.source === 'public_observation'
        ? 'restricted'
        : p.likes === null || p.comments === null
          ? 'numeratorMissing'
          : p.reach === null
            ? 'reachMissing'
            : p.reach === 0
              ? 'reachZero'
              : null;
    if (reason) excluded[reason]++;
    return {
      id: p.id,
      url: p.url,
      numerator: p.likes === null || p.comments === null ? null : p.likes + p.comments,
      denominator: snapshot.source === 'public_observation' ? null : p.reach,
      value: reason ? null : (100 * (p.likes! + p.comments!)) / p.reach!,
      excludedReason: reason,
    };
  });
  const valid = posts.filter(p => p.value !== null),
    value = valid.length ? valid.reduce((n, p) => n + p.value!, 0) / valid.length : null;
  return {
    definition: engagementDefinitions.reach,
    value,
    measuredCount: valid.length,
    totalCount: posts.length,
    excluded,
    posts,
    status:
      snapshot.source === 'public_observation'
        ? ('restricted' as const)
        : value === null
          ? ('unavailable' as const)
          : valid.length < 3
            ? ('limited' as const)
            : ('descriptive' as const),
    scope: {
      platform: snapshot.platform,
      source: snapshot.source,
      observedAt: snapshot.observedAt,
      periodStart: snapshot.periodStart,
      periodEnd: snapshot.periodEnd,
      timezone: snapshot.timezone,
    },
    formula: '게시물별 (좋아요 + 댓글) / 해당 게시물 도달 × 100의 산술평균',
    limitations: [
      '좋아요·댓글만 합산하며 저장·공유·클릭·고유 참여 인원은 포함하지 않습니다. 플랫폼의 전체 참여율과 동일한 지표가 아닙니다.',
      '게시물별 비율의 평균입니다. 분자 합계 / 도달 합계의 비율이 아니며 도달 인원의 게시물 간 중복은 제거하지 않습니다.',
      '분자 누락·도달 누락·도달0은 제외하고, 관측된 좋아요0/댓글0은 도달이 양수일 때 유효합니다.',
      '등록한 도달 값의 정의·수집 품질은 별도 확인하며 동급 계정 비교·순위에는 이 지표를 사용하지 않습니다.',
    ],
  };
}
