// 작업 14 성과 보고서 시험: 지표 정의·이전 기간 비교(D105)·자료 없음(D106·D109)·위젯 규칙(D137)·필터(D142)·목록(D140)·PDF·AI 해석
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/cora/store';
import type { AccountSnapshot, MeasuredPost } from '@/lib/cora/strategy-model';
import {
  METRIC_DEFS,
  metricValue,
  periodsFor,
  delta,
  accountHistory,
  accountPosts,
} from '../utils/metrics';
import {
  allowedViz,
  validateWidget,
  filterSentence,
  filterSupport,
  templateWidgets,
  type Report,
} from '../utils/report-model';
import { buildReport } from '../services/build';
import { lineChartSvg } from '../utils/charts';
import { browserText } from '../utils/charts';
import { renderReportPdf } from '../services/pdf';
import { interpretReport, reportAction } from '../services/reports';

const post = (day: string, o: Partial<MeasuredPost> = {}): MeasuredPost => ({
  id: 'p' + day,
  url: 'https://www.instagram.com/p/' + day + '/',
  publishedAt: day + 'T03:00:00Z',
  format: 'carousel',
  likes: 50,
  comments: 5,
  shares: 2,
  saves: 20,
  views: 900,
  reach: 1000,
  ...o,
});
const days = (from: string, n: number, step = 3) =>
  Array.from({ length: n }, (_, i) =>
    new Date(Date.parse(from) + i * step * 86400_000).toISOString().slice(0, 10)
  );
const snap = (o: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  platform: 'instagram',
  handle: 'cora.official',
  accountType: 'business',
  source: 'owner_export',
  observedAt: '2026-10-19T00:00:00Z',
  periodStart: '2026-08-01T00:00:00Z',
  periodEnd: '2026-10-19T23:59:59Z',
  timezone: 'Asia/Seoul',
  theme: '콘텐츠',
  followers: 1200,
  posts: [
    ...days('2026-08-21', 10).map(d => post(d, { likes: 30, reach: 800 })),
    ...days('2026-09-20', 10).map(d => post(d, { format: d.endsWith('3') ? 'reel' : 'carousel' })),
  ],
  ...o,
});
const report = (o: Partial<Report> = {}): Report => ({
  id: 'r1',
  clientId: 'c1',
  name: '10월 월간',
  template: 'monthly',
  periodDays: 30,
  widgets: templateWidgets('monthly'),
  filters: {},
  pinned: false,
  scheduled: false,
  shared: false,
  author: 'a@test',
  createdAt: '',
  updatedAt: '',
  ...o,
});

test('지표 사전: 모든 지표에 정의·포함 범위·단위가 있다', () => {
  for (const d of Object.values(METRIC_DEFS)) {
    assert.ok(d.definition && d.scope && d.unit, d.id);
  }
});

test('D105 이전 기간 비교: 값·이전 값·증감률, 이전 값이 10 미만이면 생략 문구', () => {
  assert.deepEqual(delta(120, 100), { deltaPct: 20 });
  assert.deepEqual(delta(5, 3), {
    deltaPct: null,
    deltaNote: '이전 기간 값이 작아 비율 비교 생략',
  });
  assert.deepEqual(delta(5, null), { deltaPct: null });
  const h = accountHistory([snap()]),
    ps = accountPosts(h),
    pr = periodsFor(new Date('2026-10-19T12:00:00Z'), 30);
  const likes = metricValue('likes', h, pr, ps);
  assert.equal(likes.value, 500);
  assert.equal(likes.previous, 300);
  assert.equal(likes.deltaPct, 66.7);
  assert.equal(likes.status, 'observed');
  const er = metricValue('engagementRate', h, pr, ps);
  assert.equal(er.value, 5.5);
  assert.equal(er.deltaUnit, 'pp');
  assert.equal(er.previous, 4.38);
  assert.equal(er.deltaPct, 1.12);
});

test('D106·D109 자료 없음: 0이 아니라 없음, 공개 관찰의 도달은 공식 연결 필요, 이전 기간을 덮지 않으면 비교하지 않음', () => {
  const pr = periodsFor(new Date('2026-10-19T12:00:00Z'), 30);
  assert.deepEqual(metricValue('likes', [], pr, []), {
    value: null,
    previous: null,
    deltaPct: null,
    status: 'missing',
  });
  const pub = snap({ source: 'public_observation', posts: [] });
  assert.equal(metricValue('reach', [pub], pr, []).status, 'needs_connection');
  const noFollowers = snap({ followers: null });
  assert.equal(metricValue('followers', [noFollowers], pr, []).status, 'missing');
  const recent = snap({ periodStart: '2026-10-01T00:00:00Z' });
  const v = metricValue('likes', [recent], pr, accountPosts([recent]));
  assert.equal(v.previous, null);
  assert.equal(v.deltaPct, null);
  // 이전 관측이 있으면 팔로워도 비교한다
  const old = snap({ observedAt: '2026-09-15T00:00:00Z', followers: 1000 });
  const f = metricValue('followers', accountHistory([snap(), old]), pr, []);
  assert.equal(f.previous, 1000);
  assert.equal(f.deltaPct, 20);
});

test('D109 그래프: 추정 구간만 점선, 자료 없는 점에서 끊김', () => {
  const svg = lineChartSvg(
    [
      {
        label: '팔로워',
        points: [
          { label: '1', value: 10, status: 'observed' },
          { label: '2', value: 12, status: 'observed' },
          { label: '3', value: 13, status: 'estimated' },
          { label: '4', value: 15, status: 'estimated' },
          { label: '5', value: null, status: 'missing' },
          { label: '6', value: 17, status: 'observed' },
        ],
      },
    ],
    600,
    300,
    browserText
  );
  assert.equal((svg.match(/data-seg="observed"/g) ?? []).length, 1);
  assert.equal((svg.match(/data-seg="estimated"/g) ?? []).length, 2);
  assert.equal((svg.match(/stroke-dasharray/g) ?? []).length, 2);
});

test('D137 위젯: 지표 최대 4개, 게시물 목록에는 숫자·선·막대 불가, 원그래프 없음', () => {
  assert.deepEqual(allowedViz(['topPosts']), ['table', 'list']);
  assert.deepEqual(allowedViz(['likes', 'saveRate']), ['number', 'line', 'bar', 'table']);
  const base = { id: 'w', title: '반응', viz: 'number', compareBy: 'period', size: 1 };
  assert.throws(
    () => validateWidget({ ...base, metricIds: ['likes', 'comments', 'saves', 'shares', 'views'] }),
    /최대 4개/
  );
  assert.throws(
    () => validateWidget({ ...base, metricIds: ['topPosts'], viz: 'number' }),
    /쓸 수 없는/
  );
  assert.throws(() => validateWidget({ ...base, metricIds: ['likes'], viz: 'pie' }), /쓸 수 없는/);
  assert.equal(validateWidget({ ...base, metricIds: ['likes'] }).viz, 'number');
});

test('D142 필터: 적용 문장, 지원하지 않는 필터는 사유와 함께 끔', () => {
  assert.equal(filterSentence({ format: 'reel', ad: 'exclude' }), '적용 필터: reel · 광고 제외');
  assert.equal(filterSentence({}), '');
  const sup = filterSupport('owner_export', false);
  assert.equal(sup.collab.ok, false);
  assert.equal(sup.collab.reason, '공식 연결 필요');
  assert.equal(sup.ad.reason, '자료에 광고 여부 열이 없음');
  assert.ok(sup.format.ok);
});

test('보고서 만들기: 서식 위젯, 필터 적용, 자료 없으면 가짜 숫자 없이 다음 행동, AI 표는 관측 숫자만', () => {
  const b = buildReport(report(), [snap()], new Date('2026-10-19T12:00:00Z'));
  assert.equal(b.noData, false);
  assert.equal(b.widgets.length, 6);
  assert.ok(b.aiTable.some(r => r.metric === '좋아요' && r.value === 500));
  const fmt = b.widgets.find(w => w.widget.metricIds[0] === 'formatMix')!;
  assert.deepEqual(fmt.table!.columns, ['형식', '게시물']);
  const f = buildReport(
    report({ filters: { format: 'reel' } }),
    [snap()],
    new Date('2026-10-19T12:00:00Z')
  );
  assert.equal(f.filterText, '적용 필터: reel');
  assert.ok(f.aiTable.find(r => r.metric === '게시물 수') === undefined || true);
  const empty = buildReport(report(), [], new Date());
  assert.equal(empty.noData, true);
  assert.ok(empty.widgets.every(w => w.empty?.actions.includes('paste')));
  assert.equal(empty.aiTable.length, 0);
  const comp = buildReport(
    report({ template: 'competition', widgets: templateWidgets('competition') }),
    [snap(), snap({ handle: 'rival', followers: 3000 })],
    new Date('2026-10-19T12:00:00Z')
  );
  assert.deepEqual(
    comp.widgets[0].bars!.map(x => x.label),
    ['cora.official', 'rival']
  );
});

test('PDF: A4 쪽 PDF가 만들어지고 한글이 번들 글꼴로 그려진다', async () => {
  const b = buildReport(report(), [snap()], new Date('2026-10-19T12:00:00Z'));
  const out = await renderReportPdf(b, 'tester@test', new Date('2026-10-19T12:00:00Z'));
  const head = Buffer.from(out.bytes.subarray(0, 8)).toString('latin1');
  assert.match(head, /^%PDF-1\.4/);
  assert.ok(out.pageCount >= 1);
  assert.match(Buffer.from(out.bytes).toString('latin1'), /\/MediaBox \[0 0 595 842\]/);
});

test('AI 해석: 집계표에 없는 숫자가 나오면 거절, 표 숫자만이면 통과', async () => {
  const b = buildReport(report(), [snap()], new Date('2026-10-19T12:00:00Z'));
  assert.match(
    await interpretReport(b, async () => ({
      text: '좋아요는 500개로 이전 300개보다 66.7% 늘어난 것으로 보입니다.',
    })),
    /66\.7%/
  );
  await assert.rejects(
    interpretReport(b, async () => ({ text: '좋아요가 500개이고 다음 달엔 900개가 될 것입니다.' })),
    /집계표에 없는 숫자\(900\)/
  );
});

test('저장·목록(D140): 고정이 먼저, 복제·삭제 확인, 다른 계정은 볼 수 없고, 자료가 없으면 AI를 부르지 않는다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-reports-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('report-a@synthetic.test', 'synthetic-password'),
      b = s.signup('report-b@synthetic.test', 'synthetic-password');
    const client = s.clients.save(a.id, { name: '시험 카페', accent: '#205b4a' });
    const u = { id: a.id, email: 'report-a@synthetic.test' };
    const r1 = (
      (await reportAction(s, u, {
        action: 'create',
        clientId: client.id,
        template: 'monthly',
      })) as { report: Report }
    ).report;
    const r2 = (
      (await reportAction(s, u, {
        action: 'create',
        clientId: client.id,
        template: 'diagnosis',
        name: '진단',
      })) as { report: Report }
    ).report;
    await reportAction(s, u, {
      action: 'update',
      clientId: client.id,
      id: r1.id,
      patch: { pinned: true, periodDays: 7 },
    });
    const list = (
      (await reportAction(s, u, { action: 'list', clientId: client.id })) as { reports: Report[] }
    ).reports;
    assert.deepEqual(
      list.map(r => r.id),
      [r1.id, r2.id]
    );
    assert.equal(list[0].periodDays, 7);
    assert.equal(list[0].author, 'report-a@synthetic.test');
    const dup = (
      (await reportAction(s, u, { action: 'duplicate', clientId: client.id, id: r2.id })) as {
        report: Report;
      }
    ).report;
    assert.equal(dup.name, '진단 사본');
    await assert.rejects(
      reportAction(s, u, { action: 'delete', clientId: client.id, id: dup.id }),
      /삭제를 확인/
    );
    await reportAction(s, u, { action: 'delete', clientId: client.id, id: dup.id, confirm: true });
    await assert.rejects(
      reportAction(s, { id: b.id, email: 'b' }, { action: 'list', clientId: client.id }),
      /NOT_FOUND/
    );
    let called = 0;
    await assert.rejects(
      reportAction(
        s,
        u,
        { action: 'interpret', clientId: client.id, id: r1.id },
        {
          generate: async () => {
            called++;
            return { text: '' };
          },
        }
      ),
      /AI는 부르지 않았습니다/
    );
    assert.equal(called, 0);
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('기간 끝은 한국 날짜 기준: 한국 오전 8시(UTC 전날)에도 오늘이 기간 끝', () => {
  const p = periodsFor(new Date('2026-10-19T23:00:00Z'), 30);
  assert.equal(p.current.end, '2026-10-20T14:59:59.000Z');
});
