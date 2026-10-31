// 보고서를 숫자·그래프·표로 만든다. 브라우저 화면, PDF, AI 해석이 모두 이 결과 하나를 쓴다.
import type { AccountSnapshot, MeasuredPost } from '@/lib/cora/strategy-model';
import {
  METRIC_DEFS,
  metricValue,
  periodsFor,
  accountHistory,
  accountPosts,
  type MetricId,
  type MetricValue,
  type Period,
  type MetricStatus,
} from '../utils/metrics';
import { filterSentence, type Report, type Widget } from '../utils/report-model';

export interface SeriesPoint {
  label: string;
  value: number | null;
  status: MetricStatus;
}
export interface BuiltWidget {
  widget: Widget;
  numbers?: { metric: MetricId; value: MetricValue }[];
  series?: { metric: MetricId; points: SeriesPoint[] }[];
  bars?: { label: string; values: { metric: MetricId; value: number | null }[] }[];
  table?: { columns: string[]; rows: (string | number | null)[][] };
  list?: { title: string; meta: string; url: string }[];
  /** 자료가 없을 때: 가짜 숫자 대신 이유와 다음 행동(D106). */
  empty?: { message: string; actions: ('paste' | 'connect')[] };
}
export interface BuiltReport {
  report: Report;
  period: { current: Period; previous: Period };
  account: {
    handle: string;
    platform: string;
    source: string;
    timezone: string;
    observedAt: string;
  } | null;
  filterText: string;
  widgets: BuiltWidget[];
  noData: boolean;
  /** AI 해석에 넘기는 집계표(숫자는 이것만 쓴다). */
  aiTable: {
    metric: string;
    value: number;
    previous: number | null;
    deltaPct: number | null;
    unit: string;
  }[];
}

const fmtDate = (iso: string) =>
  new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(5, 10).replace('-', '/');
function applyFilters(posts: MeasuredPost[], r: Report) {
  return posts.filter(
    p =>
      (!r.filters.format || p.format === r.filters.format) &&
      (!r.filters.topic || p.topic === r.filters.topic)
  );
}
/** 기간을 주 단위로 잘라 합계(선 그래프). 관측 값이 하나도 없는 주는 끊는다(D109). */
function weeklySeries(
  id: MetricId,
  posts: MeasuredPost[],
  period: Period,
  history: AccountSnapshot[]
): SeriesPoint[] {
  const start = Date.parse(period.start),
    end = Date.parse(period.end),
    week = 7 * 86400_000,
    out: SeriesPoint[] = [];
  const partial = history.some(s => s.origin?.partial);
  for (let t = start; t < end; t += week) {
    const p = {
      start: new Date(t).toISOString(),
      end: new Date(Math.min(end, t + week - 1000)).toISOString(),
    };
    const v = metricValue(id, history, { current: p, previous: p }, posts);
    out.push({
      label: fmtDate(p.start),
      value: v.value,
      status: v.value === null ? 'missing' : partial ? 'estimated' : 'observed',
    });
  }
  return out;
}
function followerSeries(history: AccountSnapshot[], period: Period): SeriesPoint[] {
  return history
    .filter(
      s =>
        s.followers !== null &&
        Date.parse(s.observedAt) >= Date.parse(period.start) &&
        Date.parse(s.observedAt) <= Date.parse(period.end)
    )
    .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt))
    .map(s => ({
      label: fmtDate(s.observedAt),
      value: s.followers,
      status: s.origin?.partial ? 'estimated' : 'observed',
    }));
}

function buildWidget(
  w: Widget,
  r: Report,
  snapshots: AccountSnapshot[],
  history: AccountSnapshot[],
  posts: MeasuredPost[],
  periods: { current: Period; previous: Period }
): BuiltWidget {
  const target = history[0];
  if (!target)
    return { widget: w, empty: { message: '아직 자료가 없습니다', actions: ['paste', 'connect'] } };
  const inCur = posts.filter(p => {
    const t = Date.parse(p.publishedAt);
    return t >= Date.parse(periods.current.start) && t <= Date.parse(periods.current.end);
  });
  if (r.template === 'competition') {
    // 경쟁 비교: 등록한 계정마다 같은 기간 값(대상 계정이 첫째).
    const handles = [...new Map(snapshots.map(s => [s.platform + ':' + s.handle, s])).values()];
    const bars = handles.map(s => {
      const h = accountHistory([s, ...snapshots.filter(x => x !== s)]),
        ps = applyFilters(accountPosts(h), r);
      return {
        label: s.handle,
        values: w.metricIds.map(id => ({
          metric: id,
          value: metricValue(id, h, periods, ps).value,
        })),
      };
    });
    if (bars.length < 2)
      return {
        widget: w,
        empty: { message: '비교할 다른 계정 자료가 없습니다', actions: ['paste'] },
      };
    return { widget: w, bars };
  }
  const def0 = METRIC_DEFS[w.metricIds[0]];
  if (def0.kind === 'list') {
    if (!inCur.length)
      return {
        widget: w,
        empty: { message: '이 기간에 게시물이 없습니다', actions: ['paste', 'connect'] },
      };
    if (w.metricIds[0] === 'formatMix') {
      const m = new Map<string, number>();
      for (const p of inCur) m.set(p.format, (m.get(p.format) ?? 0) + 1);
      const rows = [...m.entries()].sort((a, b) => b[1] - a[1]).map(([f, n]) => [f, n]);
      return w.viz === 'list'
        ? { widget: w, list: rows.map(([f, n]) => ({ title: String(f), meta: `${n}개`, url: '' })) }
        : { widget: w, table: { columns: ['형식', '게시물'], rows } };
    }
    const top = [...inCur]
      .filter(p => p.likes !== null || p.comments !== null)
      .sort((a, b) => (b.likes ?? 0) + (b.comments ?? 0) - ((a.likes ?? 0) + (a.comments ?? 0)))
      .slice(0, 5);
    if (!top.length)
      return {
        widget: w,
        empty: { message: '반응 수가 있는 게시물이 없습니다', actions: ['paste', 'connect'] },
      };
    return w.viz === 'table'
      ? {
          widget: w,
          table: {
            columns: ['게시일', '형식', '좋아요', '댓글', '도달'],
            rows: top.map(p => [
              p.publishedAt.slice(0, 10),
              p.format,
              p.likes,
              p.comments,
              p.reach,
            ]),
          },
        }
      : {
          widget: w,
          list: top.map(p => ({
            title: `${p.publishedAt.slice(0, 10)} · ${p.format}${p.topic ? ' · ' + p.topic : ''}`,
            meta: `좋아요 ${p.likes ?? '자료 없음'} · 댓글 ${p.comments ?? '자료 없음'}${p.reach !== null ? ' · 도달 ' + p.reach : ''}`,
            url: p.url,
          })),
        };
  }
  const values = w.metricIds.map(id => ({
    metric: id,
    value: metricValue(id, history, periods, posts),
  }));
  if (w.viz === 'number' || w.viz === 'table') {
    if (values.every(v => v.value.status === 'missing'))
      return {
        widget: w,
        empty: { message: '아직 자료가 없습니다', actions: ['paste', 'connect'] },
      };
    if (w.viz === 'table')
      return {
        widget: w,
        table: {
          columns: ['지표', '이번 기간', '이전 기간', '증감'],
          rows: values.map(v => [
            METRIC_DEFS[v.metric].label,
            v.value.value,
            v.value.previous,
            v.value.deltaPct === null ? (v.value.deltaNote ?? null) : v.value.deltaPct,
          ]),
        },
        numbers: values,
      };
    return { widget: w, numbers: values };
  }
  if (w.viz === 'line') {
    const series = w.metricIds.map(id => ({
      metric: id,
      points:
        id === 'followers'
          ? followerSeries(history, periods.current)
          : weeklySeries(id, posts, periods.current, history),
    }));
    if (series.every(s => s.points.every(p => p.value === null)))
      return {
        widget: w,
        empty: { message: '그래프로 그릴 관측 값이 없습니다', actions: ['paste', 'connect'] },
      };
    return { widget: w, series };
  }
  // 막대: 형식별 또는 이번·이전 기간.
  if (w.compareBy === 'format') {
    const formats = [...new Set(inCur.map(p => p.format))];
    if (!formats.length)
      return {
        widget: w,
        empty: { message: '이 기간에 게시물이 없습니다', actions: ['paste', 'connect'] },
      };
    return {
      widget: w,
      bars: formats.map(f => ({
        label: f,
        values: w.metricIds.map(id => ({
          metric: id,
          value: metricValue(
            id,
            history,
            periods,
            posts.filter(p => p.format === f)
          ).value,
        })),
      })),
    };
  }
  if (values.every(v => v.value.status === 'missing'))
    return { widget: w, empty: { message: '아직 자료가 없습니다', actions: ['paste', 'connect'] } };
  return {
    widget: w,
    bars: [
      {
        label: '이전 기간',
        values: values.map(v => ({ metric: v.metric, value: v.value.previous })),
      },
      {
        label: '이번 기간',
        values: values.map(v => ({ metric: v.metric, value: v.value.value })),
      },
    ],
  };
}

export function buildReport(
  r: Report,
  snapshots: AccountSnapshot[],
  now = new Date()
): BuiltReport {
  const history = accountHistory(snapshots),
    target = history[0];
  // 기간 끝은 오늘이 아니라 자료의 관측 끝(자료보다 미래를 '자료 없음'으로 채우지 않게).
  const end = target ? new Date(Math.min(now.getTime(), Date.parse(target.periodEnd))) : now;
  const periods = periodsFor(end, r.periodDays),
    posts = applyFilters(accountPosts(history), r);
  const widgets = r.widgets.map(w => buildWidget(w, r, snapshots, history, posts, periods));
  const aiTable = widgets
    .flatMap(b => b.numbers ?? [])
    .filter(n => n.value.status === 'observed' && n.value.value !== null)
    .filter((n, i, a) => a.findIndex(x => x.metric === n.metric) === i)
    .map(n => ({
      metric: METRIC_DEFS[n.metric].label,
      value: n.value.value!,
      previous: n.value.previous,
      deltaPct: n.value.deltaPct,
      unit: METRIC_DEFS[n.metric].unit,
    }));
  return {
    report: r,
    period: periods,
    account: target
      ? {
          handle: target.handle,
          platform: target.platform,
          source: target.source,
          timezone: target.timezone,
          observedAt: target.observedAt,
        }
      : null,
    filterText: filterSentence(r.filters),
    widgets,
    noData: !target || widgets.every(w => !!w.empty),
    aiTable,
  };
}
