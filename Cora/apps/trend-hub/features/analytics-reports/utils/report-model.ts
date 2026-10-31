// 보고서·위젯·필터 모델과 검사(D137 위젯 시각화 5종·지표 최대 4개, D140 보고서 목록, D142 필터 4종).
import { METRIC_DEFS, METRIC_IDS, type MetricId, type MetricKind } from './metrics';

export const VIZ = ['number', 'line', 'bar', 'table', 'list'] as const;
export type Viz = (typeof VIZ)[number];
export const VIZ_LABEL: Record<Viz, string> = {
  number: '숫자',
  line: '선',
  bar: '막대',
  table: '표',
  list: '목록',
};
export const MAX_WIDGET_METRICS = 4,
  MAX_WIDGETS = 12;
/** 지표 종류별 허용 시각화: 수치·비율은 숫자·선·막대(·표), 게시물 목록은 표·목록. 반원 계기판·원그래프는 두지 않는다. */
export const ALLOWED_VIZ: Record<MetricKind, Viz[]> = {
  count: ['number', 'line', 'bar', 'table'],
  rate: ['number', 'line', 'bar', 'table'],
  list: ['table', 'list'],
};
export const allowedViz = (metricIds: MetricId[]): Viz[] =>
  VIZ.filter(v => metricIds.every(id => ALLOWED_VIZ[METRIC_DEFS[id].kind].includes(v)));

export interface Widget {
  id: string;
  title: string;
  metricIds: MetricId[];
  viz: Viz;
  compareBy: 'none' | 'format' | 'period';
  size: 1 | 2 | 3;
}
export type ReportTemplate = 'monthly' | 'diagnosis' | 'competition';
export const TEMPLATE_LABEL: Record<ReportTemplate, string> = {
  monthly: '월간 성과',
  diagnosis: '계정 진단',
  competition: '경쟁 비교',
};
/** D142 필터: 형식·광고 여부·협업·주제 태그. */
export interface ReportFilters {
  format?: string;
  ad?: 'exclude' | 'only';
  collab?: 'only' | 'exclude';
  topic?: string;
}
export interface Report {
  id: string;
  clientId: string;
  name: string;
  template: ReportTemplate;
  periodDays: 7 | 30 | 90;
  widgets: Widget[];
  filters: ReportFilters;
  pinned: boolean;
  scheduled: boolean;
  shared: boolean;
  author: string;
  createdAt: string;
  updatedAt: string;
}

const w = (
  id: string,
  title: string,
  metricIds: MetricId[],
  viz: Viz,
  size: Widget['size'] = 1,
  compareBy: Widget['compareBy'] = 'period'
): Widget => ({ id, title, metricIds, viz, compareBy, size });
/** 서식별 처음 위젯. 사람이 더하고 빼면서 고친다. */
export function templateWidgets(t: ReportTemplate): Widget[] {
  if (t === 'monthly')
    return [
      w('w1', '팔로워', ['followers'], 'number'),
      w('w2', '도달·조회', ['reach', 'views'], 'number'),
      w('w3', '반응', ['likes', 'comments', 'saves', 'shares'], 'number', 2),
      w('w4', '반응률·저장률', ['engagementRate', 'saveRate'], 'number'),
      w('w5', '형식별 게시물', ['formatMix'], 'table', 1, 'none'),
      w('w6', '반응 많은 게시물', ['topPosts'], 'list', 3, 'none'),
    ];
  if (t === 'diagnosis')
    return [
      w('w1', '팔로워', ['followers'], 'number'),
      w('w2', '게시물 수', ['posts'], 'number'),
      w('w3', '도달 기준 반응률', ['engagementRate'], 'number'),
      w('w4', '형식별 게시물', ['formatMix'], 'table', 1, 'none'),
      w('w5', '반응 많은 게시물', ['topPosts'], 'list', 2, 'none'),
    ];
  return [
    w('w1', '팔로워', ['followers'], 'bar', 2, 'none'),
    w('w2', '도달 기준 반응률', ['engagementRate'], 'bar', 2, 'none'),
    w('w3', '게시물 수', ['posts'], 'bar', 2, 'none'),
  ];
}

export function validateWidget(v: unknown): Widget {
  const x = v as Record<string, unknown>;
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^[\w-]{1,40}$/.test(x.id))
    throw new Error('위젯 아이디를 확인해 주세요.');
  if (typeof x.title !== 'string' || !x.title.trim() || x.title.length > 40)
    throw new Error('위젯 이름은 1~40자입니다.');
  if (!Array.isArray(x.metricIds) || !x.metricIds.length)
    throw new Error('위젯에 지표를 하나 이상 고르세요.');
  if (x.metricIds.length > MAX_WIDGET_METRICS)
    throw new Error(`위젯 하나에 지표는 최대 ${MAX_WIDGET_METRICS}개입니다.`);
  const ids = x.metricIds as MetricId[];
  if (!ids.every(id => METRIC_IDS.includes(id)) || new Set(ids).size !== ids.length)
    throw new Error('지표를 확인해 주세요.');
  if (!(VIZ as readonly unknown[]).includes(x.viz) || !allowedViz(ids).includes(x.viz as Viz))
    throw new Error('이 지표에 쓸 수 없는 시각화입니다.');
  if (!['none', 'format', 'period'].includes(x.compareBy as string))
    throw new Error('비교 기준을 확인해 주세요.');
  if (![1, 2, 3].includes(x.size as number)) throw new Error('위젯 크기를 확인해 주세요.');
  return {
    id: x.id,
    title: x.title.trim(),
    metricIds: ids,
    viz: x.viz as Viz,
    compareBy: x.compareBy as Widget['compareBy'],
    size: x.size as Widget['size'],
  };
}
export function validateFilters(v: unknown): ReportFilters {
  const x = (v ?? {}) as Record<string, unknown>,
    out: ReportFilters = {};
  const text = (k: 'format' | 'topic') => {
    const s = x[k];
    if (s === undefined || s === '') return;
    if (typeof s !== 'string' || s.length > 80) throw new Error('필터 값을 확인해 주세요.');
    out[k] = s;
  };
  text('format');
  text('topic');
  if (x.ad !== undefined && x.ad !== '') {
    if (x.ad !== 'exclude' && x.ad !== 'only') throw new Error('광고 여부 필터를 확인해 주세요.');
    out.ad = x.ad;
  }
  if (x.collab !== undefined && x.collab !== '') {
    if (x.collab !== 'only' && x.collab !== 'exclude')
      throw new Error('협업 필터를 확인해 주세요.');
    out.collab = x.collab;
  }
  return out;
}
/** 보고서 머리에 붙는 적용 필터 문장(D142). 필터가 없으면 빈 문자열. */
export function filterSentence(f: ReportFilters) {
  const parts = [
    f.format,
    f.ad === 'exclude' ? '광고 제외' : f.ad === 'only' ? '광고만' : '',
    f.collab === 'only' ? '협업만' : f.collab === 'exclude' ? '협업 제외' : '',
    f.topic ? `주제 '${f.topic}'` : '',
  ].filter(Boolean);
  return parts.length ? '적용 필터: ' + parts.join(' · ') : '';
}
/** 자료 출처가 지원하지 않는 필터는 사유와 함께 끈다(D133 방식). */
export function filterSupport(
  source: 'owner_export' | 'public_observation' | 'official_api' | undefined,
  hasAdColumn: boolean
) {
  return {
    format: { ok: true, reason: '' },
    topic: { ok: true, reason: '' },
    ad: hasAdColumn
      ? { ok: true, reason: '' }
      : { ok: false, reason: '자료에 광고 여부 열이 없음' },
    collab:
      source === 'official_api'
        ? { ok: false, reason: '공식 연결에서 협업 정보를 아직 받지 않음' }
        : { ok: false, reason: '공식 연결 필요' },
  };
}
