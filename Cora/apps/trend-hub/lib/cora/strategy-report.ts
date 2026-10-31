import { snapshotSourceLabel, snapshotAccountTypeLabel } from './strategy-model';
import { BAND_LABELS } from './diagnosis-signals';
import type { CoraStore } from './store';
import { strategyState } from './strategy';
import { targetInsufficientNote } from './diagnosis-model';
export type DiagnosisReportVersion = { profileVersion: number; brandVersion: number };
/** Old callers without either version keep their existing latest-saved contract. */
export function diagnosisReportVersion(q: URLSearchParams): DiagnosisReportVersion | undefined {
  if (!q.has('profileVersion') && !q.has('brandVersion')) return undefined;
  const read = (key: string) => {
    const values = q.getAll(key),
      value = values[0];
    if (
      values.length !== 1 ||
      !value ||
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) < 1
    )
      throw new Error('보고서의 저장 버전을 확인해 주세요.');
    return Number(value);
  };
  return { profileVersion: read('profileVersion'), brandVersion: read('brandVersion') };
}
function reportState(
  s: CoraStore,
  actor: string,
  client: string,
  format?: string,
  expected?: DiagnosisReportVersion
) {
  const state = strategyState(s, actor, client, format);
  if (expected) {
    if (
      !Number.isSafeInteger(expected.profileVersion) ||
      expected.profileVersion < 1 ||
      !Number.isSafeInteger(expected.brandVersion) ||
      expected.brandVersion < 1
    )
      throw new Error('보고서의 저장 버전을 확인해 주세요.');
    if (
      state.profile.version !== expected.profileVersion ||
      state.client?.version !== expected.brandVersion
    )
      throw new Error('CONFLICT');
  }
  return state;
}
const escape = (v: unknown) =>
  String(v ?? '자료 없음').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );
export function strategyExport(
  s: CoraStore,
  actor: string,
  client: string,
  kind: string,
  id?: string,
  format?: string,
  expected?: DiagnosisReportVersion
) {
  const state =
    kind === 'diagnosis'
      ? reportState(s, actor, client, format, expected)
      : strategyState(s, actor, client, format);
  if (kind === 'brief') {
    const b = state.briefs.find(b => b.id === id);
    if (!b) throw new Error('NOT_FOUND');
    return {
      filename: `cora-brief-v${b.version}.json`,
      data: { kind: 'cora-confirmed-brief-v1', clientId: client, brief: b },
    };
  }
  if (kind !== 'diagnosis') throw new Error('보고서 종류를 확인해 주세요.');
  if (!state.diagnosis) throw new Error('저장한 계정 자료가 없습니다.');
  return {
    filename: 'cora-account-diagnosis.json',
    data: {
      kind: 'cora-imported-diagnosis-v1',
      createdAt: new Date().toISOString(),
      clientId: client,
      profileVersion: state.profile.version,
      brandVersion: state.client!.version,
      analysisVersion: 'format-cohort-topics-v3',
      scope: { format: format ?? null },
      postTopicNotes: state.profile.draft.postTopicNotes ?? [],
      topicAnnotationBasis:
        '공식 API 원본과 분리한 사람 메모. 주제 통계에만 적용하며 자동 분류·API 응답이 아닙니다.',
      snapshot: state.profile.draft.snapshots[0],
      diagnosis: state.diagnosis,
      comparison: state.comparison,
      assessment: state.assessment,
      signals: state.signals,
      referenceStatus: state.referenceStatus ?? null,
      references: state.references,
    },
  };
}
export function strategyReportHtml(
  s: CoraStore,
  actor: string,
  client: string,
  format?: string,
  expected?: DiagnosisReportVersion
) {
  const state = reportState(s, actor, client, format, expected),
    d = state.diagnosis,
    snap = state.profile.draft.snapshots[0];
  if (!d || !snap) throw new Error('저장한 계정 자료가 없습니다.');
  const a = state.assessment!,
    c = state.comparison!;
  const metric = (n: number | null) =>
    n === null ? '자료 없음' : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cora 계정 진단 보고서</title><style>body{margin:0;background:#f5f8f6;color:#16382f;font-family:system-ui,sans-serif;line-height:1.7}main{max-width:850px;margin:auto;padding:24px}section{padding:22px;background:white;border:1px solid #dce6e0;border-radius:14px;margin:18px 0}h1{font-size:28px}dl{display:grid;grid-template-columns:1fr 1fr;gap:10px}dt{color:#60756a}dd{margin:0;font-weight:bold}pre{white-space:pre-wrap;overflow-wrap:anywhere}a{color:#205b4a}@media print{body{background:white}section{break-inside:avoid}}</style><main><p>Cora · 저장 자료 기반 보고서</p><h1>${escape(snap.handle)} 계정 진단</h1><p>${escape(state.client!.name)} · ${escape(snap.platform)}</p><section><h2>자료의 범위</h2><p>계정 유형: ${escape(snapshotAccountTypeLabel(snap.accountType))}</p><p>출처: ${escape(snapshotSourceLabel(snap))}</p><p>기간: ${escape(snap.periodStart)} — ${escape(snap.periodEnd)}</p><p>관측: ${escape(snap.observedAt)} · ${escape(snap.timezone)}</p><p>${snap.source === 'official_api' ? '수집 당시 지정 계정의 API 응답 기록입니다. 현재 연결 상태·전체 수집·성장 효과의 증명은 아닙니다.' : '이 자료의 등록은 공식 계정 연결·소유권 검증을 뜻하지 않습니다.'}</p>${snap.origin?.warnings.map(w => `<p>${escape(w)}</p>`).join('') ?? ''}</section><p>조회 형식: ${escape(format ?? '전체 형식')} · 운영 입력 v${state.profile.version}</p><section><h2>확인 가능한 지표</h2><dl><dt>관측 시점 팔로워</dt><dd>${metric(d.followers)}</dd><dt>팔로워 기준 좋아요·댓글률 (%)</dt><dd>${metric(d.engagementRate)}</dd><dt>평균 조회</dt><dd>${metric(d.averageViews)}</dd><dt>전체 게시물 / 참여율 유효</dt><dd>${d.postCount} / ${d.measuredCount}</dd></dl><p>${escape(d.formula)}</p>${d.warnings.map(w => `<p>• ${escape(w)}</p>`).join('')}</section><section><h2>${escape(a.reachEngagement.definition.label)} (%)</h2><p>${metric(a.reachEngagement.value)}</p><p>${escape(a.reachEngagement.formula)}</p><p>유효 ${a.reachEngagement.measuredCount} / 선택 범위 ${a.reachEngagement.totalCount}개 · ${a.reachEngagement.status === 'restricted' ? '공개 관찰로 확인할 수 없음' : a.reachEngagement.status === 'unavailable' ? '계산 불가' : a.reachEngagement.status === 'limited' ? '유효 3개 미만 · 판단 제한' : '기술통계 · 성과 판정 아님'}</p><p>제외: 분자 누락 ${a.reachEngagement.excluded.numeratorMissing} · 도달 누락 ${a.reachEngagement.excluded.reachMissing} · 도달0 ${a.reachEngagement.excluded.reachZero} · 공개 제한 ${a.reachEngagement.excluded.restricted}</p>${a.reachEngagement.limitations.map(w => `<p>${escape(w)}</p>`).join('')}<h3>게시물별 분자·분모와 제외 근거</h3>${a.reachEngagement.posts.map(p => `<p><a href="${escape(p.url)}" target="_blank" rel="noreferrer">${escape(p.id)} · 원문</a> — 좋아요+댓글 ${metric(p.numerator)} / 도달 ${metric(p.denominator)} · ${p.value === null ? escape({ restricted: '공개 제한', numeratorMissing: '분자 누락', reachMissing: '도달 누락', reachZero: '도달0' }[p.excludedReason!] ?? '계산 불가') : metric(p.value) + '%'}</p>`).join('')}</section>${(() => {
    const g = state.signals;
    if (!g) return '';
    const r = g.rates;
    return `<section><h2>도달 기준 저장률·공유율 (%)</h2>${r.restricted ? '<p>남의 계정 공개 관찰에는 저장·공유·도달이 없어 계산하지 않습니다.</p>' : `<p>저장률 ${metric(r.save.value)} (유효 ${r.save.measuredCount}/${r.save.totalCount}) · 공유율 ${metric(r.share.value)} (유효 ${r.share.measuredCount}/${r.share.totalCount}) · 저장+공유율 ${metric(r.saveShare.value)} (유효 ${r.saveShare.measuredCount}/${r.saveShare.totalCount})</p><p>${escape(r.saveShare.formula)}</p>`}</section><section><h2>평소 대비 잘 된 게시물</h2><p>${escape(g.standouts.definition)}</p><p>평소 수준(최근 90일 ${escape(g.standouts.metricLabel)} 중앙값) ${metric(g.standouts.usual)} · 최근 90일 3배 이상 ${g.standouts.bigCount}개 · 주당 게시 ${g.standouts.postsPerWeek === null ? '계산 불가' : metric(g.standouts.postsPerWeek) + '개'}</p>${g.standouts.top.length ? g.standouts.top.map(p => `<p><a href="${escape(p.url)}" target="_blank" rel="noreferrer">${escape(p.format)} · ${escape(p.publishedAt.slice(0, 10))} · 원문</a> — 평소의 ${p.multiple.toFixed(1)}배 (${escape(BAND_LABELS[p.band])}) · ${metric(p.value)} / 직전 90일 중앙값 ${metric(p.baseline)} · 비교 ${p.comparedWith}개</p>`).join('') : '<p>평소보다 1.2배 이상 나온 게시물이 없거나 비교할 같은 형식 게시물이 부족합니다.</p>'}<p>${escape(g.standouts.method)}</p></section>`;
  })()}<section><h2>자료 충분성과 누락</h2><p>등록 게시물 ${a.loadedPostCount}개 · 선택 범위 ${a.scopedPostCount}개 · 참여율 유효 ${d.measuredCount}개</p>${a.coverage.map(r => `<p>${escape(r.key)}: ${r.available} / ${r.total}${r.restricted ? ' · 공개 관찰로 확인할 수 없음' : ''}</p>`).join('')}${a.limitations.map(w => `<p>${escape(w)}</p>`).join('')}${a.next.map(w => `<p>다음 확인: ${escape(w)}</p>`).join('')}</section><section><h2>주제별 관측과 원문</h2><p>공식 API 원본과 분리한 사람 메모를 주제 관측에 적용합니다. 자동 분류·API 응답이 아닙니다.</p><p>${escape(a.topicBasis)}</p><p>현재 계정·기간·선택 형식 안의 기술통계입니다. 주제별 차이는 인과효과·성장 판정·동급 계정 순위가 아닙니다.</p>${a.topics.map(t => `<h3>${escape(t.topic ?? '미분류 (태그 없음)')}</h3><p>게시물 ${t.postCount}개 · 참여율 유효 ${t.measuredCount}개 / 누락 제외 ${t.missingEngagementCount}개 · 참여율 ${t.engagementRate === null ? '자료 없음' : metric(t.engagementRate) + '%'}</p><p>평균 조회 ${metric(t.averageViews)} · 조회 관측 ${t.viewCount}개 · 형식 ${escape(t.formats.join(', '))}</p><p>${t.status === 'unavailable' ? '참여율 계산 불가' : t.status === 'limited' ? '유효 게시물 3개 미만 · 표본이 적어 판단 제한' : '기술통계 · 성과 판정 아님'}${t.formats.length > 1 ? ' · 형식이 섞여 있습니다. 단일 형식으로 다시 확인하세요.' : ''}</p><p>${escape(t.selectionMethod)}</p>${t.posts.map(p => `<p><a href="${escape(p.url)}" target="_blank" rel="noreferrer">${escape(p.format)} · ${escape(p.publishedAt)}</a> · 좋아요 ${metric(p.likes)} / 댓글 ${metric(p.comments)}</p>`).join('')}`).join('') || '<p>선택 범위의 게시물 없음</p>'}</section><section><h2>등록 자료 안의 비교</h2><p>동급 비교·주제 통계·레퍼런스는 팔로워 기준 좋아요·댓글률을 사용하며 도달 기준 지표와 섞지 않습니다.</p><p>비교 계정 ${state.comparison?.eligible.length ?? 0}개 · 중앙값 ${metric(state.comparison?.median ?? null)} · 표본 내 백분위 ${metric(state.comparison?.percentile ?? null)}</p><p>${escape(state.comparison?.method)}</p><p>전체 플랫폼 순위나 성장 원인의 판정이 아닙니다.</p>${c.warnings.map(w => `<p>${escape(w)}</p>`).join('')}<h3>비교 후보의 포함·제외</h3>${c.audit.map(r => `<p>${escape(r.handle)} · ${escape(r.platform)} · ${escape(snapshotAccountTypeLabel(r.accountType))} · ${escape(snapshotSourceLabel(r))} · ${r.eligible ? '비교 조건 통과' : escape(r.reasons.join(' · '))} · 유효 ${r.measuredCount}개 · 관측 ${escape(r.observedAt)}</p>`).join('')}</section><section><h2>검토할 실제 게시물 사례</h2>${state.referenceStatus === 'target_insufficient' ? `<p>${escape(targetInsufficientNote)}</p>` : ''}${state.references.map(r => `<h3>${escape(r.handle)}</h3><p>${escape(snapshotAccountTypeLabel(r.accountType))} · ${escape(snapshotSourceLabel(r))}</p><p>${escape(r.reason)} · 참여율 ${metric(r.engagementRate)}% · 유효 ${r.measuredCount}개 · 관측차 ${metric(r.observationGapDays)}일</p><p>${escape(r.postSelectionMethod)} (반응 수가 있는 게시물 ${r.postsConsidered}개 중)</p>${r.posts.map(p => `<p><a href="${escape(p.url)}" target="_blank" rel="noreferrer">${escape(p.format)} · ${escape(p.publishedAt)}</a> · 좋아요 ${metric(p.likes)} / 댓글 ${metric(p.comments)}</p>`).join('')}`).join('') || '<p>같은 조건의 사례 자료 없음</p>'}</section><section><h2>게시물별 근거</h2>${snap.posts
    .filter(p => !format || p.format.trim().toLowerCase() === format)
    .map(
      p =>
        `<p><a href="${escape(p.url)}" target="_blank" rel="noreferrer">${escape(p.format)} · ${escape(p.publishedAt)}</a> — 좋아요 ${metric(p.likes)}, 댓글 ${metric(p.comments)}, 조회 ${metric(p.views)}</p>`
    )
    .join(
      ''
    )}</section><p>브라우저 인쇄 메뉴에서 PDF로 저장할 수 있습니다. 비공개 자료가 포함될 수 있으므로 공유 범위를 확인하세요.</p></main></html>`;
}
