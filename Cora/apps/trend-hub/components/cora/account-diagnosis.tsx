'use client';
import { Note } from './note';
import { useState } from 'react';
import { diagnosisBundle, targetInsufficientNote } from '@/lib/cora/diagnosis-model';
import { BAND_LABELS } from '@/lib/cora/diagnosis-signals';
import { postMetricText } from '@/features/instagram-insights';
import {
  snapshotSourceLabel,
  snapshotAccountTypeLabel,
  snapshotFormats,
  type AccountSnapshot,
} from '@/lib/cora/strategy-model';
const number = (n: number | null | undefined) =>
  n == null ? '자료 없음' : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
const labels = {
  likes: '좋아요',
  comments: '댓글',
  views: '조회',
  shares: '공유',
  saves: '저장',
  reach: '도달',
};
export function AccountDiagnosis({
  snapshots,
  reportLink,
}: {
  snapshots: AccountSnapshot[];
  reportLink: (q: Record<string, string>) => string;
}) {
  const [format, setFormat] = useState('');
  const target = snapshots[0],
    formats = snapshotFormats(target),
    selected = formats.includes(format) ? format : undefined;
  const result = diagnosisBundle(target, snapshots.slice(1), selected),
    {
      diagnosis: d,
      comparison: c,
      assessment: a,
      signals: g,
      references,
      referenceStatus,
    } = result;
  const scope: Record<string, string> = selected ? { format: selected } : {};
  return (
    <section aria-label="자료 근거와 동급 비교">
      <h2>{target.handle} · 저장한 자료 진단</h2>
      <p>
        {target.platform} · {snapshotAccountTypeLabel(target.accountType)} ·{' '}
        {snapshotSourceLabel(target)} · 관측 {target.observedAt}
      </p>
      <p>
        기간 {target.periodStart} – {target.periodEnd} · {target.timezone}
      </p>
      {target.origin?.warnings.map((w, i) => (
        <p className="muted" key={i}>
          {w}
        </p>
      ))}
      <label>
        진단·비교할 게시물 형식
        <select
          aria-label="진단·비교할 게시물 형식"
          value={selected ?? ''}
          onChange={e => setFormat(e.target.value)}
        >
          <option value="">전체 형식 (같은 형식 종류끼리 비교)</option>
          {formats.map(f => (
            <option value={f} key={f}>
              {f}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        이 선택은 보고서 조회 범위입니다. 저장한 계정 자료·운영 브리프·제작 설정은 바뀌지 않습니다.
      </p>
      <div className="grid mt-4">
        {[
          ['관측 시점 팔로워', d.followers],
          ['팔로워 기준 좋아요·댓글률 (%)', d.engagementRate],
          ['평균 조회', d.averageViews],
        ].map(([label, n]) => (
          <div key={String(label)}>
            <p>{label}</p>
            <p className="metric">{number(n as number | null)}</p>
          </div>
        ))}
      </div>
      <div className="bubble" aria-label="도달 기준 좋아요·댓글률">
        <h3>{a.reachEngagement.definition.label} (%)</h3>
        <p className="metric">{number(a.reachEngagement.value)}</p>
        <p>{a.reachEngagement.formula}</p>
        <p>
          유효 {a.reachEngagement.measuredCount} / 선택 범위 {a.reachEngagement.totalCount}개 ·{' '}
          {a.reachEngagement.status === 'restricted'
            ? '공개 관찰로 확인할 수 없음'
            : a.reachEngagement.status === 'unavailable'
              ? '계산 불가'
              : a.reachEngagement.status === 'limited'
                ? '유효 3개 미만 · 판단 제한'
                : '기술통계 · 성과 판정 아님'}
        </p>
        <p>
          제외: 분자 누락 {a.reachEngagement.excluded.numeratorMissing} · 도달 누락{' '}
          {a.reachEngagement.excluded.reachMissing} · 도달0 {a.reachEngagement.excluded.reachZero} ·
          공개 제한 {a.reachEngagement.excluded.restricted}
        </p>
        {a.reachEngagement.limitations.map(w => (
          <p className="muted" key={w}>
            {w}
          </p>
        ))}
        <details>
          <summary>게시물별 분자·분모와 제외 근거 ({a.reachEngagement.posts.length}개)</summary>
          {a.reachEngagement.posts.map(p => (
            <p key={p.id}>
              <a href={p.url} target="_blank" rel="noreferrer">
                {p.id} · 원문 ↗
              </a>{' '}
              — 좋아요+댓글 {number(p.numerator)} / 도달 {number(p.denominator)} ·{' '}
              {p.value === null
                ? ({
                    restricted: '공개 제한',
                    numeratorMissing: '분자 누락',
                    reachMissing: '도달 누락',
                    reachZero: '도달0',
                  }[p.excludedReason!] ?? '계산 불가')
                : number(p.value) + '%'}
            </p>
          ))}
        </details>
      </div>
      <div className="bubble" aria-label="도달 기준 저장률·공유율">
        <h3>도달 기준 저장률·공유율 (%)</h3>
        {g.rates.restricted ? (
          <p>남의 계정 공개 관찰에는 저장·공유·도달이 없어 계산하지 않습니다.</p>
        ) : (
          <>
            <div className="grid">
              {(
                [
                  ['저장률', g.rates.save],
                  ['공유율', g.rates.share],
                  ['저장+공유율', g.rates.saveShare],
                ] as const
              ).map(([label, r]) => (
                <div key={label}>
                  <p>{label}</p>
                  <p className="metric">{number(r.value)}</p>
                  <p className="muted">
                    유효 {r.measuredCount} / {r.totalCount}개
                  </p>
                </div>
              ))}
            </div>
            <p className="muted">
              {g.rates.saveShare.formula}. 저장·공유는 인사이트 권한으로 연결한 내 계정에서만
              들어옵니다.
            </p>
          </>
        )}
      </div>
      <div className="bubble" aria-label="평소 대비 잘 된 게시물">
        <h3>평소 대비 잘 된 게시물</h3>
        <p className="muted" title={g.standouts.definition}>
          ⓘ {g.standouts.definition}
        </p>
        <p>
          평소 수준(최근 90일 {g.standouts.metricLabel} 중앙값) {number(g.standouts.usual)} · 최근
          90일 3배 이상 {g.standouts.bigCount}개 · 주당 게시{' '}
          {g.standouts.postsPerWeek === null
            ? '계산 불가'
            : number(g.standouts.postsPerWeek) + '개'}
        </p>
        {!g.standouts.top.length ? (
          <p>
            {g.standouts.posts.length
              ? '평소보다 1.2배 이상 나온 게시물이 없습니다.'
              : '게시물마다 직전 90일 게시물이 5개 이상 있어야 배수를 계산합니다.'}
          </p>
        ) : (
          <ol>
            {g.standouts.top.map(p => (
              <li key={p.id}>
                <a href={p.url} target="_blank" rel="noreferrer">
                  {p.format} · {p.publishedAt.slice(0, 10)}
                </a>{' '}
                · <b title={g.standouts.definition}>평소의 {p.multiple.toFixed(1)}배</b> (
                {BAND_LABELS[p.band]}) · {g.standouts.metricLabel} {number(p.value)} / 직전 90일
                중앙값 {number(p.baseline)} · 비교 {p.comparedWith}개
              </li>
            ))}
          </ol>
        )}
        <p className="muted">
          {g.standouts.method}
          {g.standouts.excludedFresh
            ? ` 48시간 안 된 게시물 ${g.standouts.excludedFresh}개 제외.`
            : ''}
          {g.standouts.excludedFewPeers
            ? ` 직전 90일 게시물이 부족한 ${g.standouts.excludedFewPeers}개 제외.`
            : ''}
        </p>
      </div>
      <h3>자료 충분성과 누락</h3>
      <p>
        등록 게시물 {a.loadedPostCount}개 · 선택 범위 {a.scopedPostCount}개 · 참여율 유효{' '}
        {d.measuredCount}개
      </p>
      <p>
        {a.status === 'no_posts'
          ? '게시물 자료 없음'
          : a.status === 'unavailable'
            ? '참여율 계산 불가'
            : a.status === 'limited'
              ? '계산 가능 · 상대 위치 표시 제한'
              : '기술통계 가능 · 성과 판정 아님'}
      </p>
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>지표</th>
              <th>관측값 있는 게시물 / 선택 범위</th>
              <th>제한</th>
            </tr>
          </thead>
          <tbody>
            {a.coverage.map(row => (
              <tr key={row.key}>
                <td>{labels[row.key]}</td>
                <td>
                  {row.available} / {row.total}
                </td>
                <td>
                  {row.restricted
                    ? '공개 관찰로 확인할 수 없음'
                    : row.available < row.total
                      ? '누락 제외'
                      : '등록 범위에서 관측'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {a.ageDays && (
        <p>
          관측 시점 게시 경과일: {number(a.ageDays.min)}–{number(a.ageDays.max)}일. 경과일 보정
          없음.
        </p>
      )}
      <p>{d.formula}</p>
      {[...d.warnings, ...a.limitations].map(w => (
        <p className="muted" key={w}>
          • {w}
        </p>
      ))}
      {a.next.length > 0 && (
        <div className="bubble">
          <h3>보완할 자료와 다음 확인</h3>
          {a.next.map(n => (
            <p key={n}>{n}</p>
          ))}
        </div>
      )}
      <div className="row">
        <a
          className="cta"
          target="_blank"
          rel="noreferrer"
          href={reportLink({ report: 'diagnosis', ...scope })}
        >
          진단 보고서 열기·인쇄
        </a>
        <a className="cta" download href={reportLink({ export: 'diagnosis', ...scope })}>
          진단 JSON 내보내기
        </a>
      </div>
      <h3>주제별 관측과 원문</h3>
      <p>{a.topicBasis}</p>
      <Note>
        <p>
          현재 계정·기간·선택 형식 안의 기술통계입니다. 태그별 차이는 다음 제작에서 확인할 가설이며
          인과효과·추천 성과나 동급 계정 순위가 아닙니다.
        </p>
      </Note>
      {!a.topics.length && <p>선택 범위에 게시물이 없습니다.</p>}
      {a.topics.map(t => (
        <div className="bubble" key={t.topic === null ? 'none' : 'tag:' + t.topic}>
          <h4>{t.topic ?? '미분류 (태그 없음)'}</h4>
          <p>
            게시물 {t.postCount}개 · 참여율 유효 {t.measuredCount}개 / 누락 제외{' '}
            {t.missingEngagementCount}개 · 참여율{' '}
            {t.engagementRate === null ? '자료 없음' : number(t.engagementRate) + '%'}
          </p>
          <p>
            평균 조회 {number(t.averageViews)} · 조회 관측 {t.viewCount}개 · 형식{' '}
            {t.formats.join(', ')}
          </p>
          <p>
            {t.status === 'unavailable'
              ? '참여율 계산 불가'
              : t.status === 'limited'
                ? '유효 게시물 3개 미만 · 표본이 적어 판단 제한'
                : '기술통계 · 성과 판정 아님'}
            {t.formats.length > 1
              ? ' · 형식이 섞여 있습니다. 위에서 단일 형식을 선택해 확인하세요.'
              : ''}
          </p>
          <details>
            <summary>
              {t.topic ?? '미분류'} 원문 사례 ({t.posts.length}개)
            </summary>
            <p className="muted">{t.selectionMethod}</p>
            {t.posts.map(p => (
              <p key={p.id}>
                <a href={p.url} target="_blank" rel="noreferrer">
                  {p.format} · {p.publishedAt} · 원문 확인 ↗
                </a>{' '}
                — {postMetricText(p)}
              </p>
            ))}
          </details>
        </div>
      ))}
      <h3>동급 계정 비교</h3>
      <Note>
        <p>
          동급 비교·주제 통계·레퍼런스는 팔로워 기준 좋아요·댓글률을 사용합니다. 도달 기준 지표와
          섞어 비교하지 않습니다.
        </p>
      </Note>
      <p>
        비교 가능한 계정 {c.eligible.length}개 · 참여율 중앙값 {number(c.median)} · 표본 내 백분위{' '}
        {number(c.percentile)}
      </p>
      <p className="muted">
        백분위는 이 표본에서 대상보다 참여율이 같거나 낮은 계정의 비율입니다. {c.method}
      </p>
      {c.warnings.map(w => (
        <p className="muted" key={w}>
          • {w}
        </p>
      ))}
      {!c.eligible.length && (
        <p>비교 조건을 통과한 계정이 없습니다. 순위나 성장 평가를 만들지 않습니다.</p>
      )}
      <details>
        <summary>비교 후보의 포함·제외 근거 ({c.audit.length}건)</summary>
        {c.audit.map((row, i) => (
          <div className="bubble" key={i}>
            <b>
              {row.handle} · {row.platform}
            </b>
            <p>
              {row.eligible ? '비교 조건 통과' : row.reasons.join(' · ')} · 유효 게시물{' '}
              {row.measuredCount}개
            </p>
            <p>
              계정 유형 {snapshotAccountTypeLabel(row.accountType)} · {snapshotSourceLabel(row)}
            </p>
            <p>관측 {row.observedAt}</p>
          </div>
        ))}
      </details>
      <h3>검토할 실제 게시물 사례</h3>
      <p>
        등록 표본에서만 고릅니다. 자동으로 새 계정을 검색하거나 성장 성공을 보장하지 않습니다. 첫
        장·내용 구성·행동 요청이 내 브랜드에 맞는지는 원문을 보고 판단하세요.
      </p>
      {referenceStatus === 'target_insufficient' && <p>{targetInsufficientNote}</p>}
      {referenceStatus === 'no_eligible' && (
        <p>같은 조건의 계정 자료를 등록하면 근거와 함께 사례를 보여줍니다.</p>
      )}
      {references.map(r => (
        <div className="bubble" key={r.platform + ':' + r.handle}>
          <h4>{r.handle}</h4>
          <p>
            {snapshotAccountTypeLabel(r.accountType)} · {snapshotSourceLabel(r)}
          </p>
          <p>
            팔로워 {number(r.followers)} · 참여율 {number(r.engagementRate)}% · 유효 게시물{' '}
            {r.measuredCount}개
          </p>
          <p>{r.reason}</p>
          <p>대상과 관측 시각 차이 {number(r.observationGapDays)}일</p>
          <p className="muted">
            {r.postSelectionMethod} (반응 수가 있는 게시물 {r.postsConsidered}개 중)
          </p>
          {r.posts.map(p => (
            <p key={p.id}>
              <a href={p.url} target="_blank" rel="noreferrer">
                {p.format} · {p.publishedAt} · 원문 확인 ↗
              </a>{' '}
              — {postMetricText(p)}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}
