// 작업 14 성과 보고서: 지표 사전(정의·포함 범위·단위·시간대·출처), 기간 집계와 이전 기간 비교.
// 숫자는 저장된 계정 자료(AccountSnapshot)에서만 계산한다. 자료가 없으면 0이 아니라 '자료 없음'이다(D106·D109).
import type { AccountSnapshot, MeasuredPost } from '@/lib/cora/strategy-model';

export type MetricKind = 'count' | 'rate' | 'list';
export type MetricId =
  | 'followers'
  | 'posts'
  | 'reach'
  | 'views'
  | 'likes'
  | 'comments'
  | 'saves'
  | 'shares'
  | 'engagementRate'
  | 'saveRate'
  | 'topPosts'
  | 'formatMix';
export interface MetricDef {
  id: MetricId;
  label: string;
  kind: MetricKind;
  definition: string;
  scope: string;
  unit: string;
  /** 공개 관찰 자료로는 볼 수 없는 비공개 지표(도달·저장). */
  private?: boolean;
}

export const METRIC_DEFS: Record<MetricId, MetricDef> = {
  followers: {
    id: 'followers',
    label: '팔로워',
    kind: 'count',
    definition: '관측 시점의 팔로워 수',
    scope: '기간 끝에 가장 가까운 관측 한 번',
    unit: '명',
  },
  posts: {
    id: 'posts',
    label: '게시물 수',
    kind: 'count',
    definition: '기간 안에 올린 게시물 수',
    scope: '게시 시각이 기간 안인 게시물',
    unit: '개',
  },
  reach: {
    id: 'reach',
    label: '도달',
    kind: 'count',
    definition: '게시물을 본 계정 수의 합',
    scope: '기간 안 게시물 중 도달 값이 있는 것',
    unit: '회',
    private: true,
  },
  views: {
    id: 'views',
    label: '조회',
    kind: 'count',
    definition: '게시물이 재생·표시된 횟수의 합',
    scope: '기간 안 게시물 중 조회 값이 있는 것',
    unit: '회',
  },
  likes: {
    id: 'likes',
    label: '좋아요',
    kind: 'count',
    definition: '좋아요 수의 합',
    scope: '기간 안 게시물 중 좋아요 값이 있는 것',
    unit: '개',
  },
  comments: {
    id: 'comments',
    label: '댓글',
    kind: 'count',
    definition: '댓글 수의 합',
    scope: '기간 안 게시물 중 댓글 값이 있는 것',
    unit: '개',
  },
  saves: {
    id: 'saves',
    label: '저장',
    kind: 'count',
    definition: '저장 수의 합',
    scope: '기간 안 게시물 중 저장 값이 있는 것',
    unit: '개',
    private: true,
  },
  shares: {
    id: 'shares',
    label: '공유',
    kind: 'count',
    definition: '공유 수의 합',
    scope: '기간 안 게시물 중 공유 값이 있는 것',
    unit: '개',
  },
  engagementRate: {
    id: 'engagementRate',
    label: '도달 기준 반응률',
    kind: 'rate',
    definition: '(좋아요+댓글) ÷ 도달 × 100',
    scope: '좋아요·댓글·도달이 모두 있고 도달이 0보다 큰 게시물',
    unit: '%',
    private: true,
  },
  saveRate: {
    id: 'saveRate',
    label: '저장률',
    kind: 'rate',
    definition: '저장 ÷ 도달 × 100',
    scope: '저장·도달이 있고 도달이 0보다 큰 게시물',
    unit: '%',
    private: true,
  },
  topPosts: {
    id: 'topPosts',
    label: '반응 많은 게시물',
    kind: 'list',
    definition: '좋아요+댓글이 많은 순서의 게시물',
    scope: '기간 안 게시물 상위 5개',
    unit: '개',
  },
  formatMix: {
    id: 'formatMix',
    label: '형식별 게시물',
    kind: 'list',
    definition: '형식(릴스·캐러셀 등)별 게시물 수',
    scope: '기간 안 게시물',
    unit: '개',
  },
};
export const METRIC_IDS = Object.keys(METRIC_DEFS) as MetricId[];

/** 지표 값 하나. status: 관측·추정·자료 없음·공식 연결 필요(D109). */
export type MetricStatus = 'observed' | 'estimated' | 'missing' | 'needs_connection';
export interface MetricValue {
  value: number | null;
  previous: number | null;
  deltaPct: number | null;
  /** 증감률을 쓰지 않은 이유(이전 값이 작음 등). */
  deltaNote?: string;
  /** 비율 지표는 %p(차이), 나머지는 %(증감률). */
  deltaUnit?: 'pct' | 'pp';
  status: MetricStatus;
  /** 계산에 쓴 게시물 수 / 기간 안 게시물 수. */
  basis?: { used: number; total: number };
}
/** 증감률은 이전 기간 값이 이 값보다 작으면 생략한다(D105). */
export const DELTA_MIN_BASELINE = 10;

export interface Period {
  start: string;
  end: string;
}
/** 화면·PDF에 쓰는 한국 날짜(YYYY-MM-DD). */
export const kstDate = (iso: string) =>
  new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
/** 끝 날짜에서 거슬러 n일, 그 바로 앞 n일. 끝은 그날 23:59:59(Asia/Seoul)로 본다. */
export function periodsFor(end: Date, days: number): { current: Period; previous: Period } {
  // 한국 날짜 기준 그날 끝(UTC 날짜로 자르면 오전 9시 전에는 하루 앞 날짜가 된다).
  const endMs = Date.parse(
      new Date(end.getTime() + 9 * 3600_000).toISOString().slice(0, 10) + 'T23:59:59+09:00'
    ),
    len = days * 86400_000;
  const iso = (ms: number) => new Date(ms).toISOString();
  return {
    current: { start: iso(endMs - len + 1000), end: iso(endMs) },
    previous: { start: iso(endMs - 2 * len + 1000), end: iso(endMs - len) },
  };
}
const inPeriod = (p: MeasuredPost, period: Period) => {
  const t = Date.parse(p.publishedAt);
  return t >= Date.parse(period.start) && t <= Date.parse(period.end);
};

export function delta(
  value: number | null,
  previous: number | null
): Pick<MetricValue, 'deltaPct' | 'deltaNote'> {
  if (value === null || previous === null) return { deltaPct: null };
  if (previous < DELTA_MIN_BASELINE)
    return { deltaPct: null, deltaNote: '이전 기간 값이 작아 비율 비교 생략' };
  return { deltaPct: Math.round(((value - previous) / previous) * 1000) / 10 };
}

type NumKey = 'reach' | 'views' | 'likes' | 'comments' | 'saves' | 'shares';
const sum = (posts: MeasuredPost[], k: NumKey) => {
  const xs = posts.map(p => p[k]).filter((v): v is number => v !== null);
  return { value: xs.length ? xs.reduce((a, b) => a + b, 0) : null, used: xs.length };
};
function rate(posts: MeasuredPost[], num: (p: MeasuredPost) => number | null) {
  let n = 0,
    d = 0,
    used = 0;
  for (const p of posts) {
    const a = num(p);
    if (a === null || p.reach === null || p.reach <= 0) continue;
    n += a;
    d += p.reach;
    used++;
  }
  return { value: d ? Math.round((n / d) * 10000) / 100 : null, used };
}
function periodValue(id: MetricId, posts: MeasuredPost[]): { value: number | null; used: number } {
  switch (id) {
    case 'posts':
      return { value: posts.length, used: posts.length };
    case 'engagementRate':
      return rate(posts, p =>
        p.likes === null || p.comments === null ? null : p.likes + p.comments
      );
    case 'saveRate':
      return rate(posts, p => p.saves);
    case 'reach':
    case 'views':
    case 'likes':
    case 'comments':
    case 'saves':
    case 'shares':
      return sum(posts, id);
    default:
      return { value: null, used: 0 };
  }
}

/** 같은 계정의 관측들 중 기준 시각 이하에서 가장 가까운 팔로워 값. */
function followersAt(history: AccountSnapshot[], at: number) {
  const xs = history
    .filter(s => s.followers !== null && Date.parse(s.observedAt) <= at)
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
  return xs[0] ?? null;
}

/**
 * 지표 값: 기간 안 게시물로 계산하고 바로 앞 같은 길이의 기간과 비교한다.
 * history는 같은 계정의 관측 기록(관측 시각이 다른 스냅숏들), 첫째가 진단 대상.
 */
export function metricValue(
  id: MetricId,
  history: AccountSnapshot[],
  periods: { current: Period; previous: Period },
  posts: MeasuredPost[]
): MetricValue {
  const def = METRIC_DEFS[id],
    target = history[0];
  if (!target) return { value: null, previous: null, deltaPct: null, status: 'missing' };
  if (def.private && target.source === 'public_observation')
    return { value: null, previous: null, deltaPct: null, status: 'needs_connection' };
  if (id === 'followers') {
    const cur = followersAt(history, Date.parse(periods.current.end)),
      prev = followersAt(history, Date.parse(periods.previous.end));
    if (!cur) return { value: null, previous: null, deltaPct: null, status: 'missing' };
    const previous = prev && prev !== cur ? prev.followers : null;
    return {
      value: cur.followers,
      previous,
      ...delta(cur.followers, previous),
      status: 'observed',
    };
  }
  const cur = posts.filter(p => inPeriod(p, periods.current)),
    prev = posts.filter(p => inPeriod(p, periods.previous));
  const a = periodValue(id, cur),
    b = periodValue(id, prev);
  // 자료가 이전 기간까지 덮지 않으면 이전 값을 비워 둔다(0으로 비교하지 않는다).
  const covered = history.some(
    s => Date.parse(s.periodStart) <= Date.parse(periods.previous.start) + 86400_000
  );
  const previous = covered ? b.value : null;
  if (a.value === null)
    return {
      value: null,
      previous,
      deltaPct: null,
      status: 'missing',
      basis: { used: 0, total: cur.length },
    };
  // 비율 지표: 증감률 대신 %p 차이. 이전 기간 계산 게시물이 3개 미만이면 비교하지 않는다.
  if (def.kind === 'rate') {
    const d =
      previous === null
        ? { deltaPct: null }
        : b.used < 3
          ? { deltaPct: null, deltaNote: '이전 기간 게시물이 적어 비교 생략' }
          : { deltaPct: Math.round((a.value - previous) * 100) / 100 };
    return {
      value: a.value,
      previous,
      ...d,
      deltaUnit: 'pp',
      status: 'observed',
      basis: { used: a.used, total: cur.length },
    };
  }
  return {
    value: a.value,
    previous,
    ...delta(a.value, previous),
    deltaUnit: 'pct',
    status: 'observed',
    basis: { used: a.used, total: cur.length },
  };
}

/** 같은 플랫폼·계정의 관측을 최근 관측 순으로 모은다(진단 대상이 첫째). */
export function accountHistory(snapshots: AccountSnapshot[]) {
  const target = snapshots[0];
  if (!target) return [];
  return snapshots
    .filter(s => s.platform === target.platform && s.handle === target.handle)
    .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
}
/** 같은 계정의 게시물을 한데 모은다(같은 게시물은 나중 관측 값). */
export function accountPosts(history: AccountSnapshot[]) {
  const byId = new Map<string, MeasuredPost>();
  for (const s of [...history].reverse()) for (const p of s.posts) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => Date.parse(a.publishedAt) - Date.parse(b.publishedAt));
}
