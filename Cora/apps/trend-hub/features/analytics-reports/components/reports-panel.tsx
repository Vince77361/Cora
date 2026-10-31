'use client';
// 작업 14 성과 보고서 화면: 보고서 목록(D140) → 보고서(기간·이전 기간 비교, 필터 D142, 위젯 D137, 지표 정의 패널, 자료 없음 D106·D109) → PDF·AI 해석.
import React, { useEffect, useMemo, useState } from 'react';
import { Panel, Empty, Note, Badge, Menu } from '@/components/cora/ui';
import {
  METRIC_DEFS,
  METRIC_IDS,
  kstDate,
  type MetricId,
  type MetricValue,
} from '../utils/metrics';
import {
  allowedViz,
  VIZ,
  VIZ_LABEL,
  TEMPLATE_LABEL,
  MAX_WIDGET_METRICS,
  MAX_WIDGETS,
  filterSupport,
  type Report,
  type Widget,
  type ReportTemplate,
  type Viz,
} from '../utils/report-model';
import { buildReport, type BuiltReport, type BuiltWidget } from '../services/build';
import { lineChartSvg, barChartSvg, browserText, short, PALETTE } from '../utils/charts';
import { exampleSnapshot } from '../utils/example';

const SOURCE: Record<string, string> = {
  owner_export: '소유자 내보내기 자료',
  public_observation: '공개 관찰 자료',
  official_api: 'Instagram 공식 연결',
};
async function call<T>(data: Record<string, unknown>): Promise<T> {
  const r = await fetch('/api/cora/reports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const v = await r.json();
  if (!r.ok) throw new Error(v.error ?? '보고서 요청에 실패했습니다.');
  return v as T;
}
const dt = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' }) : '';

/** 지표 정의 패널: 정의·포함 범위·계산 단위·시간대·데이터 출처. */
function Definition({ id, built }: { id: MetricId; built: BuiltReport }) {
  const d = METRIC_DEFS[id];
  return (
    <details className="rp-def">
      <summary aria-label={`${d.label} 정의 보기`}>ⓘ</summary>
      <dl>
        <dt>정의</dt>
        <dd>{d.definition}</dd>
        <dt>포함 범위</dt>
        <dd>{d.scope}</dd>
        <dt>계산 단위</dt>
        <dd>{d.unit}</dd>
        <dt>시간대</dt>
        <dd>{built.account?.timezone ?? '자료 없음'}</dd>
        <dt>데이터 출처</dt>
        <dd>
          {built.account ? (SOURCE[built.account.source] ?? built.account.source) : '자료 없음'}
        </dd>
      </dl>
    </details>
  );
}
function NumberCard({
  id,
  v,
  built,
  example,
  onGoAccount,
}: {
  id: MetricId;
  v: MetricValue;
  built: BuiltReport;
  example: boolean;
  onGoAccount: () => void;
}) {
  const d = METRIC_DEFS[id],
    val = v.value === null ? null : short(v.value) + (d.unit === '%' ? '%' : '');
  return (
    <div className="rp-card" data-example={example || undefined}>
      <div className="rp-card-head">
        <span>{d.label}</span>
        {example && <Badge tone="neutral">예시</Badge>}
        <Definition id={id} built={built} />
      </div>
      {v.status === 'needs_connection' ? (
        <>
          <p className="rp-value rp-muted">공식 연결 필요</p>
          <button type="button" className="ui-link" onClick={onGoAccount}>
            계정 연결
          </button>
        </>
      ) : val === null ? (
        <p className="rp-value rp-muted">{id === 'followers' ? '이력 없음' : '자료 없음'}</p>
      ) : (
        <p className="rp-value">{val}</p>
      )}
      {v.value !== null && (
        <p className="rp-prev">
          {v.previous === null ? (
            '이전 기간 자료 없음'
          ) : (
            <>
              이전 기간 {short(v.previous)}
              {d.unit === '%' ? '%' : ''} ·{' '}
              {v.deltaPct === null ? (
                (v.deltaNote ?? '증감 없음')
              ) : (
                <b data-up={v.deltaPct > 0 || undefined}>
                  증감 {v.deltaPct > 0 ? '+' : ''}
                  {v.deltaPct}
                  {v.deltaUnit === 'pp' ? '%p' : '%'}
                </b>
              )}
            </>
          )}
        </p>
      )}
      {v.basis && v.basis.used < v.basis.total && (
        <p className="rp-prev">
          계산에 쓴 게시물 {v.basis.used} / {v.basis.total}
        </p>
      )}
    </div>
  );
}
function WidgetView({
  b,
  built,
  example,
  onGoAccount,
  onPaste,
}: {
  b: BuiltWidget;
  built: BuiltReport;
  example: boolean;
  onGoAccount: () => void;
  onPaste: () => void;
}) {
  if (b.empty)
    return (
      <div className="rp-empty">
        <p>
          <b>{b.empty.message}</b>
        </p>
        <div className="row">
          {b.empty.actions.includes('paste') && (
            <button type="button" onClick={onPaste}>
              게시물 수치 붙여 넣기
            </button>
          )}
          {b.empty.actions.includes('connect') && (
            <button type="button" onClick={onGoAccount}>
              계정 연결
            </button>
          )}
        </div>
      </div>
    );
  if (b.numbers && b.widget.viz === 'number')
    return (
      <div className="rp-numbers">
        {b.numbers.map(n => (
          <NumberCard
            key={n.metric}
            id={n.metric}
            v={n.value}
            built={built}
            example={example}
            onGoAccount={onGoAccount}
          />
        ))}
      </div>
    );
  const legend = (
    <div className="rp-legend">
      {b.widget.metricIds.map((m, i) => (
        <span key={m}>
          <i style={{ background: PALETTE[i] }} />
          {METRIC_DEFS[m].label}
          <Definition id={m} built={built} />
        </span>
      ))}
      {example && <Badge tone="neutral">예시</Badge>}
    </div>
  );
  if (b.series)
    return (
      <>
        {legend}
        <div
          className="rp-chart"
          dangerouslySetInnerHTML={{
            __html: lineChartSvg(
              b.series.map(s => ({ label: METRIC_DEFS[s.metric].label, points: s.points })),
              640,
              240,
              browserText
            ).replace('<svg ', '<svg preserveAspectRatio="none" '),
          }}
        />
        {b.series.some(s => s.points.some(p => p.status === 'estimated')) && (
          <p className="rp-prev">점선은 추정 구간입니다.</p>
        )}
      </>
    );
  if (b.bars)
    return (
      <>
        {legend}
        <div
          className="rp-chart"
          dangerouslySetInnerHTML={{ __html: barChartSvg(b.bars, 640, 240, browserText) }}
        />
      </>
    );
  if (b.table)
    return (
      <>
        {example && <Badge tone="neutral">예시</Badge>}
        <div className="rp-table">
          <table>
            <thead>
              <tr>
                {b.table.columns.map(c => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, k) => (
                    <td key={k}>
                      {c === null ? '자료 없음' : typeof c === 'number' ? short(c) : c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  if (b.list)
    return (
      <ul className="rp-list">
        {b.list.map((it, i) => (
          <li key={i}>
            <div>
              <b>{it.title}</b>
              <small>{it.meta}</small>
            </div>
            {example ? (
              <Badge tone="neutral">예시</Badge>
            ) : (
              it.url && (
                <a className="ui-link" href={it.url} target="_blank" rel="noreferrer">
                  원문 ↗
                </a>
              )
            )}
          </li>
        ))}
      </ul>
    );
  return null;
}

/** 위젯 설정(D137): 지표 최대 4개, 지표에 맞는 시각화만, 크기, 삭제. */
function WidgetEditor({
  w,
  onChange,
  onRemove,
}: {
  w: Widget;
  onChange: (w: Widget) => void;
  onRemove: () => void;
}) {
  const allowed = allowedViz(w.metricIds);
  const toggle = (id: MetricId) => {
    const has = w.metricIds.includes(id);
    if (!has && w.metricIds.length >= MAX_WIDGET_METRICS) return;
    const ids = has ? w.metricIds.filter(x => x !== id) : [...w.metricIds, id];
    if (!ids.length) return;
    const viz = allowedViz(ids).includes(w.viz) ? w.viz : allowedViz(ids)[0];
    if (!viz) return;
    onChange({ ...w, metricIds: ids, viz });
  };
  return (
    <div className="rp-editor">
      <label>
        위젯 이름
        <input
          value={w.title}
          maxLength={40}
          onChange={e => onChange({ ...w, title: e.target.value || w.title })}
        />
      </label>
      <fieldset>
        <legend>지표 (최대 {MAX_WIDGET_METRICS}개)</legend>
        <div className="rp-checks">
          {METRIC_IDS.map(id => {
            const on = w.metricIds.includes(id),
              kindOk = allowedViz([...w.metricIds.filter(x => x !== id), id]).length > 0,
              full = !on && w.metricIds.length >= MAX_WIDGET_METRICS;
            return (
              <label key={id} title={full ? '최대 4개' : !kindOk ? '함께 쓸 수 없는 지표' : ''}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={(full || !kindOk) && !on}
                  onChange={() => toggle(id)}
                />
                {METRIC_DEFS[id].label}
              </label>
            );
          })}
        </div>
        {w.metricIds.length >= MAX_WIDGET_METRICS && (
          <p className="rp-prev">최대 4개까지 고를 수 있어요.</p>
        )}
      </fieldset>
      <div className="rp-seg" role="radiogroup" aria-label="시각화">
        {VIZ.map(v => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={w.viz === v}
            disabled={!allowed.includes(v)}
            onClick={() => onChange({ ...w, viz: v as Viz })}
          >
            {VIZ_LABEL[v]}
          </button>
        ))}
      </div>
      <div className="row">
        <label>
          비교
          <select
            value={w.compareBy}
            onChange={e => onChange({ ...w, compareBy: e.target.value as Widget['compareBy'] })}
          >
            <option value="period">이전 기간</option>
            <option value="format">형식별</option>
            <option value="none">비교 없음</option>
          </select>
        </label>
        <label>
          크기
          <select
            value={w.size}
            onChange={e => onChange({ ...w, size: Number(e.target.value) as Widget['size'] })}
          >
            <option value={1}>작게</option>
            <option value={2}>중간</option>
            <option value={3}>넓게</option>
          </select>
        </label>
        <button type="button" className="ui-danger" onClick={onRemove}>
          위젯 삭제
        </button>
      </div>
    </div>
  );
}

export function ReportsPanel({
  clientId,
  onGoAccount,
}: {
  clientId: string;
  onGoAccount: () => void;
}) {
  const [reports, setReports] = useState<Report[]>([]),
    [hasSnapshots, setHas] = useState(true),
    [tab, setTab] = useState<'all' | 'pinned'>('all'),
    [open, setOpen] = useState<string | null>(null);
  const [built, setBuilt] = useState<BuiltReport | null>(null),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [editing, setEditing] = useState<string | null>(null),
    [example, setExample] = useState(false);
  const [ai, setAi] = useState(''),
    [confirmDelete, setConfirmDelete] = useState<Report | null>(null);
  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try {
      await f();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const list = () =>
    call<{ reports: Report[]; hasSnapshots: boolean }>({ action: 'list', clientId }).then(v => {
      setReports(v.reports);
      setHas(v.hasSnapshots);
    });
  useEffect(() => {
    void run('list', list);
  }, [clientId]);
  const current = reports.find(r => r.id === open) ?? null;
  const build = (id: string) =>
    call<{ built: BuiltReport }>({ action: 'build', clientId, id }).then(v => setBuilt(v.built));
  useEffect(() => {
    setAi('');
    if (open) void run('build', () => build(open));
    else setBuilt(null);
  }, [open]);
  const patch = (p: Partial<Report>) =>
    current &&
    run('save', async () => {
      const v = await call<{ report: Report }>({
        action: 'update',
        clientId,
        id: current.id,
        patch: p,
      });
      setReports(rs => rs.map(r => (r.id === v.report.id ? v.report : r)));
      await build(current.id);
    });
  // 예시 보기: 같은 보고서 설정으로 예시 자료를 그린다(저장·PDF·AI에는 쓰지 않음).
  const shown = useMemo(
    () => (example && current ? buildReport(current, [exampleSnapshot()]) : built),
    [example, current, built]
  );
  const support = filterSupport(built?.account?.source as never, false);
  const visible = reports.filter(r => tab === 'all' || r.pinned);

  if (!current)
    return (
      <Panel
        title="성과 보고서"
        description="저장한 계정 자료로 월간 성과·계정 진단·경쟁 비교 보고서를 만들고 PDF로 내려받아요."
        actions={
          <Menu align="end" label="새 보고서">
            {(['monthly', 'diagnosis', 'competition'] as ReportTemplate[]).map(t => (
              <button
                key={t}
                type="button"
                disabled={!!busy}
                onClick={() =>
                  void run('create', async () => {
                    const v = await call<{ report: Report }>({
                      action: 'create',
                      clientId,
                      template: t,
                    });
                    await list();
                    setOpen(v.report.id);
                  })
                }
              >
                <span>{TEMPLATE_LABEL[t]}</span>
              </button>
            ))}
          </Menu>
        }
      >
        {error && <p role="alert">{error}</p>}
        {!hasSnapshots && (
          <Note>
            <p>
              아직 계정 자료가 없어요. 보고서는 만들 수 있지만 숫자 대신 &lsquo;자료 없음&rsquo;과
              다음 행동이 보여요.{' '}
              <button type="button" className="ui-link" onClick={onGoAccount}>
                계정 자료 넣기
              </button>
            </p>
          </Note>
        )}
        <div className="rp-tabs" role="tablist">
          {(
            [
              ['all', '전체'],
              ['pinned', '고정'],
            ] as const
          ).map(([v, l]) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={tab === v}
              onClick={() => setTab(v)}
            >
              {l} {v === 'pinned' ? reports.filter(r => r.pinned).length : reports.length}
            </button>
          ))}
        </div>
        {!visible.length ? (
          <Empty>
            {tab === 'pinned'
              ? '고정한 보고서가 없어요.'
              : '아직 보고서가 없어요. 오른쪽 위 ‘새 보고서’로 서식을 골라 만드세요.'}
          </Empty>
        ) : (
          <div className="rp-table">
            <table aria-label="보고서 목록">
              <thead>
                <tr>
                  <th>이름</th>
                  <th>만든 날</th>
                  <th>수정</th>
                  <th>정기 보고</th>
                  <th>공유</th>
                  <th>작성자</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visible.map(r => (
                  <tr key={r.id}>
                    <td>
                      <button type="button" className="ui-link" onClick={() => setOpen(r.id)}>
                        {r.pinned ? '📌 ' : ''}
                        {r.name}
                      </button>
                      <small> · {TEMPLATE_LABEL[r.template]}</small>
                    </td>
                    <td>{dt(r.createdAt)}</td>
                    <td>{dt(r.updatedAt)}</td>
                    <td>{r.scheduled ? '정기' : '아니요'}</td>
                    <td>{r.shared ? '공유' : '비공개'}</td>
                    <td>{r.author}</td>
                    <td>
                      <Menu align="end" label="더보기">
                        <button
                          type="button"
                          onClick={() =>
                            void run('pin', async () => {
                              await call({
                                action: 'update',
                                clientId,
                                id: r.id,
                                patch: { pinned: !r.pinned },
                              });
                              await list();
                            })
                          }
                        >
                          <span>{r.pinned ? '고정 해제' : '고정'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void run('dup', async () => {
                              await call({ action: 'duplicate', clientId, id: r.id });
                              await list();
                            })
                          }
                        >
                          <span>복제</span>
                        </button>
                        <button type="button" onClick={() => setConfirmDelete(r)}>
                          <span>삭제</span>
                        </button>
                      </Menu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {confirmDelete && (
          <div className="rp-confirm" role="alertdialog" aria-label="보고서 삭제 확인">
            <p>
              <b>{confirmDelete.name}</b>을 지울까요? 되돌릴 수 없어요.
            </p>
            <div className="row">
              <button
                type="button"
                className="ui-danger"
                onClick={() =>
                  void run('del', async () => {
                    await call({ action: 'delete', clientId, id: confirmDelete.id, confirm: true });
                    setConfirmDelete(null);
                    await list();
                  })
                }
              >
                삭제
              </button>
              <button type="button" onClick={() => setConfirmDelete(null)}>
                취소
              </button>
            </div>
          </div>
        )}
      </Panel>
    );

  const formats = [
    ...new Set(
      (built?.widgets ?? []).flatMap(w =>
        w.table?.columns[0] === '형식' ? w.table.rows.map(r => String(r[0])) : []
      )
    ),
  ];
  return (
    <Panel
      title={current.name}
      description={`${TEMPLATE_LABEL[current.template]} · ${shown?.account ? `${shown.account.handle} · ${SOURCE[shown.account.source] ?? ''}` : '계정 자료 없음'}`}
      actions={
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(null);
              setExample(false);
            }}
          >
            ‹ 목록
          </button>
          <a
            className="cta"
            aria-disabled={!built || built.noData || undefined}
            href={
              built && !built.noData
                ? `/api/cora/reports?${new URLSearchParams({ pdf: '1', clientId, id: current.id })}`
                : undefined
            }
            onClick={e => {
              if (!built || built.noData) e.preventDefault();
            }}
          >
            PDF 내려받기
          </a>
        </>
      }
    >
      {error && <p role="alert">{error}</p>}
      <div className="rp-toolbar">
        <div className="rp-seg" role="radiogroup" aria-label="기간">
          {([7, 30, 90] as const).map(d => (
            <button
              key={d}
              type="button"
              role="radio"
              aria-checked={current.periodDays === d}
              disabled={!!busy}
              onClick={() => void patch({ periodDays: d })}
            >
              최근 {d}일
            </button>
          ))}
        </div>
        <span className="rp-prev">
          {shown
            ? `${kstDate(shown.period.current.start)} ~ ${kstDate(shown.period.current.end)} · 그 전 ${current.periodDays}일과 비교`
            : ''}
        </span>
        <label className="rp-check">
          <input type="checkbox" checked={example} onChange={e => setExample(e.target.checked)} />
          예시 보기
        </label>
      </div>
      <div className="rp-filters" aria-label="필터">
        <label>
          형식
          <select
            value={current.filters.format ?? ''}
            onChange={e =>
              void patch({ filters: { ...current.filters, format: e.target.value || undefined } })
            }
          >
            <option value="">전체</option>
            {[...new Set([...formats, current.filters.format].filter(Boolean))].map(f => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
        <label>
          주제 태그
          <input
            placeholder="예: 메뉴 소개"
            defaultValue={current.filters.topic ?? ''}
            onBlur={e => {
              if (e.target.value !== (current.filters.topic ?? ''))
                void patch({ filters: { ...current.filters, topic: e.target.value || undefined } });
            }}
          />
        </label>
        <label title={support.ad.reason}>
          광고 여부
          <select disabled={!support.ad.ok} value="">
            <option value="">{support.ad.ok ? '전체' : support.ad.reason}</option>
          </select>
        </label>
        <label title={support.collab.reason}>
          협업
          <select disabled={!support.collab.ok} value="">
            <option value="">{support.collab.ok ? '전체' : support.collab.reason}</option>
          </select>
        </label>
      </div>
      {shown?.filterText && <p className="rp-filtertext">{shown.filterText}</p>}
      {example && (
        <Note>
          <p>예시 자료입니다. 모든 숫자는 실제 계정과 관계없고, PDF·AI 해석에는 쓰지 않아요.</p>
        </Note>
      )}
      {!shown ? (
        <p className="rp-prev">숫자를 계산하는 중…</p>
      ) : (
        <div className="rp-grid">
          {shown.widgets.map(b => (
            <section
              key={b.widget.id}
              className="rp-widget"
              data-size={b.widget.size}
              data-example={example || undefined}
            >
              <header>
                <h3>{b.widget.title}</h3>
                <button
                  type="button"
                  className="ui-link"
                  onClick={() => setEditing(editing === b.widget.id ? null : b.widget.id)}
                >
                  {editing === b.widget.id ? '닫기' : '설정'}
                </button>
              </header>
              {editing === b.widget.id && (
                <WidgetEditor
                  w={current.widgets.find(w => w.id === b.widget.id)!}
                  onChange={w =>
                    void patch({ widgets: current.widgets.map(x => (x.id === w.id ? w : x)) })
                  }
                  onRemove={() => {
                    setEditing(null);
                    void patch({ widgets: current.widgets.filter(x => x.id !== b.widget.id) });
                  }}
                />
              )}
              <WidgetView
                b={b}
                built={shown}
                example={example}
                onGoAccount={onGoAccount}
                onPaste={onGoAccount}
              />
            </section>
          ))}
        </div>
      )}
      <div className="row">
        <button
          type="button"
          disabled={current.widgets.length >= MAX_WIDGETS || !!busy}
          onClick={() => {
            const id = 'w' + Math.random().toString(36).slice(2, 7);
            void patch({
              widgets: [
                ...current.widgets,
                {
                  id,
                  title: '새 위젯',
                  metricIds: ['likes'],
                  viz: 'number',
                  compareBy: 'period',
                  size: 1,
                },
              ],
            });
            setEditing(id);
          }}
        >
          + 위젯 추가
        </button>
        <label className="rp-check">
          <input
            type="checkbox"
            checked={current.scheduled}
            onChange={e => void patch({ scheduled: e.target.checked })}
          />
          정기 보고로 표시
        </label>
        <label className="rp-check">
          <input
            type="checkbox"
            checked={current.shared}
            onChange={e => void patch({ shared: e.target.checked })}
          />
          팀에 공유로 표시
        </label>
      </div>
      <section className="rp-ai">
        <h3>AI 해석</h3>
        <p className="rp-prev">
          집계표에 있는 숫자만 써서 3~5문장으로 읽어 줘요. 표에 없는 숫자가 나오면 보여 주지 않아요.
          요청 한 번이 오늘 AI 사용량에 들어가요.
        </p>
        <button
          type="button"
          disabled={!!busy || !built || !built.aiTable.length || example}
          title={!built?.aiTable.length ? '해석할 집계 숫자가 없어요' : ''}
          onClick={() =>
            void run('ai', async () => {
              const v = await call<{ interpretation: string }>({
                action: 'interpret',
                clientId,
                id: current.id,
              });
              setAi(v.interpretation);
            })
          }
        >
          {busy === 'ai' ? '해석하는 중…' : 'AI 해석 받기'}
        </button>
        {built && !built.aiTable.length && (
          <span className="rp-prev"> 해석할 집계 숫자가 없어요 · 계정 자료를 먼저 넣어 주세요</span>
        )}
        {ai && (
          <Note>
            <p style={{ whiteSpace: 'pre-wrap' }}>{ai}</p>
          </Note>
        )}
      </section>
    </Panel>
  );
}
