import { engagementDefinitions, reachEngagement } from './engagement-metrics';
import { reachRates, standoutPosts } from './diagnosis-signals';
import {
  diagnose,
  comparePeers,
  comparisonFormat,
  snapshotForFormat,
  snapshotFormats,
  type AccountSnapshot,
} from '@/features/planning';

const metrics = ['likes', 'comments', 'views', 'shares', 'saves', 'reach'] as const;
/** Descriptive groups of the saved human labels, never inferred from URLs or performance. */
export function topicBreakdown(snapshot: AccountSnapshot) {
  const groups = new Map<string | null, AccountSnapshot['posts']>();
  for (const post of snapshot.posts) {
    const topic = post.topic?.trim() || null;
    const group = groups.get(topic) ?? [];
    group.push(post);
    groups.set(topic, group);
  }
  return [...groups]
    .sort(([a, ap], [b, bp]) =>
      a === null ? 1 : b === null ? -1 : bp.length - ap.length || a.localeCompare(b)
    )
    .map(([topic, posts]) => {
      const d = diagnose({ ...snapshot, posts });
      return {
        topic,
        postCount: posts.length,
        measuredCount: d.measuredCount,
        missingEngagementCount: posts.length - d.measuredCount,
        engagementRate: d.engagementRate,
        averageViews: d.averageViews,
        viewCount: d.viewCount,
        status:
          d.engagementRate === null
            ? ('unavailable' as const)
            : d.measuredCount < 3
              ? ('limited' as const)
              : ('descriptive' as const),
        formats: [...new Set(posts.map(p => p.format.trim().toLowerCase()))].sort(),
        posts: [...posts]
          .sort(
            (a, b) =>
              Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || a.id.localeCompare(b.id)
          )
          .slice(0, 3),
        selectionMethod:
          '해당 주제에서 최근 발행일 순 최대 3건입니다. 성과 우수 사례로 선정한 것이 아닙니다.',
      };
    });
}
export const referencePostSelection =
  '이 계정의 선택 범위 게시물 중 좋아요+댓글 합계가 큰 순 최대 2건입니다. 게시 경과일·팔로워 규모 보정이 없는 관측 시점의 원시 반응 수이며, 성장 원인이나 내 브랜드 적합성을 판정한 것이 아닙니다.';
export const targetInsufficientNote =
  '대상 계정의 참여율 유효 게시물이 3개 미만이거나 팔로워 값이 없어 비교 사례를 고르지 않았습니다. 대상 계정 자료를 먼저 보완하세요.';
export function diagnosisBundle(
  snapshot: AccountSnapshot,
  peers: AccountSnapshot[],
  format?: string
) {
  comparisonFormat(snapshot, format);
  const scoped = snapshotForFormat(snapshot, format),
    diagnosis = diagnose(scoped),
    comparison = comparePeers(snapshot, peers, format);
  const coverage = metrics.map(key => ({
    key,
    available: scoped.posts.filter(p => p[key] !== null).length,
    total: scoped.posts.length,
    restricted: snapshot.source === 'public_observation' && (key === 'saves' || key === 'reach'),
  }));
  const next: string[] = [];
  if (snapshot.accountType === 'professional')
    next.push(
      '비교하려면 대상의 세부 계정 유형을 확인한 별도 자료를 등록하세요. 공식 수집 원본은 자동 변경하지 않습니다.'
    );
  if (!scoped.posts.length)
    next.push(
      '선택 범위의 게시물 자료를 등록하세요. 자료 없이도 컨셉·목표를 정해 제작을 시작할 수 있습니다.'
    );
  if (!snapshot.followers)
    next.push(
      '관측 시각의 팔로워 값과 출처를 확인하세요. 누락 또는 0이면 참여율을 계산하지 않습니다.'
    );
  if (diagnosis.measuredCount < scoped.posts.length)
    next.push('좋아요와 댓글이 모두 있는 게시물을 확인하세요. 누락은 0으로 채우지 않습니다.');
  if (diagnosis.measuredCount > 0 && diagnosis.measuredCount < 3)
    next.push(
      '참여율은 계산되지만 유효 게시물이 적어 상대 위치를 표시하지 않습니다. 비교 범위를 보완하세요.'
    );
  if (comparison.eligible.length < 5)
    next.push(
      '표본 내 상대 위치를 보려면 같은 조건의 다른 계정 자료가 필요합니다. 제외 사유를 먼저 확인하세요.'
    );
  if (!format && snapshotFormats(snapshot).length > 1)
    next.push('형식이 섞인 평균 대신 캐러셀·영상 등 한 형식을 선택해 확인하세요.');
  // A ranked reference list is anchored on the target's own measurable rate; without it no ranking is produced.
  const targetMeasurable = diagnosis.engagementRate !== null && diagnosis.measuredCount >= 3;
  const referenceStatus: 'shown' | 'target_insufficient' | 'no_eligible' = !targetMeasurable
    ? 'target_insufficient'
    : comparison.eligible.length
      ? 'shown'
      : 'no_eligible';
  if (!targetMeasurable) next.push(targetInsufficientNote);
  const ages = scoped.posts.map(
    p => (Date.parse(snapshot.observedAt) - Date.parse(p.publishedAt)) / 86400000
  );
  const assessment = {
    scope: format ?? null,
    loadedPostCount: snapshot.posts.length,
    scopedPostCount: scoped.posts.length,
    formats: snapshotFormats(snapshot),
    status: !scoped.posts.length
      ? 'no_posts'
      : diagnosis.engagementRate === null
        ? 'unavailable'
        : diagnosis.measuredCount < 3
          ? 'limited'
          : 'descriptive',
    coverage,
    ageDays: ages.length ? { min: Math.min(...ages), max: Math.max(...ages) } : null,
    next,
    metricDefinitions: engagementDefinitions,
    reachEngagement: reachEngagement(scoped),
    topics: topicBreakdown(scoped),
    topicBasis:
      '저장 자료의 사람이 입력한 게시물 주제 태그입니다. 주제는 하나이며 빈 태그는 미분류로 보존합니다. 자동 분류·주제 적합성·성과 순위는 검증하지 않았습니다.',
    limitations: [
      '가져온 게시물만 분석합니다. 계정의 전체 게시물 중 얼마를 수집했는지는 이 입력으로 확인할 수 없습니다.',
      '관측 시점의 누적 반응이며 팔로워 증가·전환·콘텐츠 품질·성장 인과를 평가하지 않습니다.',
    ],
  };
  const references = (referenceStatus === 'shown' ? [...comparison.eligible] : [])
    .sort(
      (a, b) =>
        diagnose(b).engagementRate! - diagnose(a).engagementRate! ||
        a.handle.localeCompare(b.handle)
    )
    .slice(0, 3)
    .map(s => {
      const d = diagnose(s),
        measured = s.posts.filter(p => p.likes !== null && p.comments !== null);
      return {
        handle: s.handle,
        platform: s.platform,
        accountType: s.accountType,
        source: s.source,
        followers: s.followers,
        engagementRate: d.engagementRate,
        measuredCount: d.measuredCount,
        observedAt: s.observedAt,
        observationGapDays:
          Math.abs(Date.parse(s.observedAt) - Date.parse(snapshot.observedAt)) / 86400000,
        reason:
          '비교 조건을 통과한 등록 표본에서 참여율이 높은 순으로 고른 검토 사례입니다. 성장 성공이나 따라 할 콘텐츠의 적합성을 검증한 추천은 아닙니다.',
        postsConsidered: measured.length,
        postSelectionMethod: referencePostSelection,
        posts: measured
          .sort(
            (a, b) => b.likes! + b.comments! - (a.likes! + a.comments!) || a.id.localeCompare(b.id)
          )
          .slice(0, 2),
      };
    });
  // 1·3단계: 도달 대비 저장·공유율, 평소 대비 배수로 잘 된 게시물(선택 형식 안).
  const signals = { rates: reachRates(scoped), standouts: standoutPosts(scoped) };
  return {
    analysisVersion: 'format-cohort-topics-v3' as const,
    scope: { format: format ?? null },
    diagnosis,
    comparison,
    assessment,
    signals,
    referenceStatus,
    references,
  };
}
