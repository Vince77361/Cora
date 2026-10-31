// 게시물별 인스타 인사이트(도달·저장·공유·조회)를 읽어 측정 게시물에 채운다.
import { IG_API_VERSION } from '@/lib/cora/publishing/instagram';
import type { MeasuredPost } from '@/lib/cora/strategy-model';

/** 한 번에 함께 요청하는 지표. 각각 MeasuredPost의 기존 필드에 대응한다. */
export const INSIGHT_METRICS = ['reach', 'saved', 'shares', 'views'] as const;
const INSIGHT_FIELD = { reach: 'reach', saved: 'saves', shares: 'shares', views: 'views' } as const;
const INSIGHT_CONCURRENCY = 5;
type InsightMetric = (typeof INSIGHT_METRICS)[number];
/** 권한 범위가 기록된 연결에만 인사이트를 요청한다. 범위를 모르는 옛 행은 있다고 가정하지 않는다. */
export const insightsGranted = (scopes: readonly string[]) =>
  scopes.includes('instagram_business_manage_insights');
const count = (v: unknown): number | null =>
  Number.isSafeInteger(v) && Number(v) >= 0 ? Number(v) : null;

/** 인사이트 한 번 읽기. 던지지 않는다: 제공자 오류·깨진 JSON·전송 실패는 모두 null이고 원문은 버린다. */
async function readInsights(
  mediaId: string,
  metrics: readonly InsightMetric[],
  token: string,
  transport: typeof fetch,
  signal: AbortSignal
): Promise<Partial<Record<InsightMetric, number | null>> | null> {
  const url = new URL(
    'https://graph.instagram.com/' + IG_API_VERSION + '/' + mediaId + '/insights'
  );
  url.searchParams.set('metric', metrics.join(','));
  try {
    const r = await transport(url.toString(), {
      headers: { Authorization: 'Bearer ' + token },
      signal,
      redirect: 'error',
      cache: 'no-store',
    });
    if (!r.ok) return null;
    const text = await r.text();
    if (text.length > 200000) return null;
    const v = JSON.parse(text) as { data?: unknown };
    if (!v || typeof v !== 'object' || !Array.isArray(v.data)) return null;
    const out: Partial<Record<InsightMetric, number | null>> = {};
    for (const raw of v.data) {
      if (!raw || typeof raw !== 'object') continue;
      const m = raw as { name?: unknown; values?: unknown; total_value?: { value?: unknown } };
      if (!metrics.includes(m.name as InsightMetric)) continue;
      const value =
        m.total_value && typeof m.total_value === 'object'
          ? m.total_value.value
          : Array.isArray(m.values) &&
              m.values.length === 1 &&
              m.values[0] &&
              typeof m.values[0] === 'object'
            ? (m.values[0] as { value?: unknown }).value
            : undefined;
      out[m.name as InsightMetric] = count(value);
    }
    return out;
  } catch {
    return null;
  }
}

/** 각 게시물의 reach/saves/shares/views를 제자리에서 채운다. 묶음 요청이 실패하면 지표를 하나씩 다시 묻는다. */
export async function collectMediaInsights(
  posts: MeasuredPost[],
  token: string,
  transport: typeof fetch,
  signal: AbortSignal
) {
  let collected = 0,
    incomplete = 0,
    next = 0;
  async function one(post: MeasuredPost) {
    let values = await readInsights(post.id, INSIGHT_METRICS, token, transport, signal);
    if (!values) {
      values = {};
      for (const metric of INSIGHT_METRICS) {
        const single = await readInsights(post.id, [metric], token, transport, signal);
        values[metric] = single?.[metric] ?? null;
      }
    }
    for (const metric of INSIGHT_METRICS) post[INSIGHT_FIELD[metric]] = values[metric] ?? null;
    const got = INSIGHT_METRICS.filter(metric => post[INSIGHT_FIELD[metric]] !== null).length;
    if (got) collected++;
    if (got < INSIGHT_METRICS.length) incomplete++;
  }
  async function worker() {
    while (next < posts.length) await one(posts[next++]);
  }
  await Promise.all(Array.from({ length: Math.min(INSIGHT_CONCURRENCY, posts.length) }, worker));
  return { collected, incomplete };
}
