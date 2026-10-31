// 인플루언서 성과 추적 규칙(유비 10/30). 화면·서버가 같이 쓰는 순수 함수만 둔다.
export const HOUR = 3600_000,
  DAY = 24 * HOUR;
/** 게시 후 경과에 따른 갱신 간격. 마지막 구간이 끝나면 추적을 멈춘다. */
export const POLL_RULES = [
  { until: 48 * HOUR, every: HOUR },
  { until: 7 * DAY, every: 6 * HOUR },
  { until: 30 * DAY, every: DAY },
] as const;
/** '지금 새로고침'은 게시물당 10분에 한 번. */
export const MANUAL_GAP = 10 * 60_000;
/** 공개 숫자(TikHub) 하루 호출 기본 한도(사용자당). */
export const DEFAULT_DAILY_CALLS = 200;
export const BASELINE_MIN = 5,
  BASELINE_FRESH = 48 * HOUR;

export type Metrics = {
  views: number | null;
  likes: number | null;
  comments: number | null;
  reach: number | null;
  saves: number | null;
  shares: number | null;
};
export const METRIC_KEYS = ['views', 'likes', 'comments', 'reach', 'saves', 'shares'] as const;

/** Instagram 게시물·릴스 링크 또는 shortcode → shortcode. */
export function parsePostUrl(value: unknown) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (/^[A-Za-z0-9_-]{5,40}$/.test(v)) return v;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error('Instagram 게시물이나 릴스 링크를 붙여 넣어 주세요.');
  }
  if (!/^(www\.)?instagram\.com$/.test(u.hostname))
    throw new Error('Instagram 게시물 링크만 추적할 수 있어요.');
  const m = /\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})(?:\/|$)/.exec(u.pathname);
  if (!m) throw new Error('계정 주소가 아니라 게시물이나 릴스 링크를 붙여 넣어 주세요.');
  return m[1];
}

/** 다음 수집 시각. 게시 시각(모르면 추가한 시각) 기준. 30일이 지나면 null(멈춤). */
export function nextPollAt(postedAt: number, now: number) {
  const age = now - postedAt;
  for (const r of POLL_RULES) if (age < r.until) return now + r.every;
  return null;
}

export function median(xs: number[]) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b),
    m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
/** 그 크리에이터 평소 조회: 올린 지 48시간 지난 릴스 조회 중앙값. 5개 미만이면 판정하지 않는다. */
export function baselineFrom(posts: { views: number | null; publishedAt: string }[], now: number) {
  const ok = posts
    .filter(
      p =>
        p.views !== null &&
        Number.isFinite(Date.parse(p.publishedAt)) &&
        now - Date.parse(p.publishedAt) >= BASELINE_FRESH
    )
    .map(p => p.views as number);
  return { median: ok.length >= BASELINE_MIN ? median(ok) : null, count: ok.length };
}
/** 평소 대비 배수(소수 한 자리). */
export function multipleOf(views: number | null, baseline: number | null) {
  return views === null || baseline === null || !(baseline > 0)
    ? null
    : Math.round((views / baseline) * 10) / 10;
}
export function totals(list: Metrics[]): Metrics {
  const out = {} as Metrics;
  for (const k of METRIC_KEYS) {
    const xs = list.map(m => m[k]).filter((v): v is number => v !== null);
    out[k] = xs.length ? xs.reduce((a, b) => a + b, 0) : null;
  }
  return out;
}
/** 추이 그래프용으로 점 수를 줄인다(처음과 끝은 남긴다). */
export function downsample<T>(xs: T[], max = 48) {
  if (xs.length <= max) return xs;
  return Array.from({ length: max }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (max - 1))]);
}
/** 1234 → '1,234', 12345 → '1.2만'. */
export function compact(n: number | null) {
  if (n === null) return '—';
  if (n >= 10000) return `${(Math.round(n / 1000) / 10).toLocaleString('ko-KR')}만`;
  return n.toLocaleString('ko-KR');
}
