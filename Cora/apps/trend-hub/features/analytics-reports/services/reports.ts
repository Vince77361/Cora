// 보고서 저장(고객사별)과 요청 처리: 목록·만들기·고치기·복제·고정·삭제, 숫자 만들기, PDF, AI 해석.
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/cora/store';
import { schemaStep } from '@/lib/cora/schema';
import { strategyModule } from '@/lib/cora/strategy';
import { applyPostTopicNotes } from '@/lib/cora/post-topic-notes';
import {
  templateWidgets,
  validateWidget,
  validateFilters,
  MAX_WIDGETS,
  TEMPLATE_LABEL,
  type Report,
  type ReportTemplate,
} from '../utils/report-model';
import { buildReport, type BuiltReport } from './build';
import { kstDate } from '../utils/metrics';
import { renderReportPdf } from './pdf';

type Row = {
  id: string;
  client_id: string;
  owner_id: string;
  body: string;
  pinned: number;
  created: string;
  updated: string;
};
export class ReportStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'analytics-reports-v1', () => {
      db.exec(`CREATE TABLE IF NOT EXISTS cora_reports(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,client_id TEXT NOT NULL,body TEXT NOT NULL,pinned INTEGER NOT NULL DEFAULT 0,created TEXT NOT NULL,updated TEXT NOT NULL);
   CREATE INDEX IF NOT EXISTS cora_reports_client ON cora_reports(owner_id,client_id,updated);`);
    });
  }
  private parse(r: Row): Report {
    return {
      ...JSON.parse(r.body),
      id: r.id,
      clientId: r.client_id,
      pinned: !!r.pinned,
      createdAt: r.created,
      updatedAt: r.updated,
    };
  }
  list(owner: string, client: string) {
    return (
      this.db
        .prepare(
          'SELECT * FROM cora_reports WHERE owner_id=? AND client_id=? ORDER BY pinned DESC,updated DESC'
        )
        .all(owner, client) as Row[]
    ).map(r => this.parse(r));
  }
  get(owner: string, client: string, id: string) {
    const r = this.db
      .prepare('SELECT * FROM cora_reports WHERE id=? AND owner_id=? AND client_id=?')
      .get(id, owner, client) as Row | undefined;
    return r ? this.parse(r) : null;
  }
  put(owner: string, r: Report) {
    const { id, clientId, pinned, createdAt, updatedAt, ...body } = r;
    this.db
      .prepare(
        'INSERT INTO cora_reports VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,pinned=excluded.pinned,updated=excluded.updated'
      )
      .run(id, owner, clientId, JSON.stringify(body), pinned ? 1 : 0, createdAt, updatedAt);
    return this.get(owner, clientId, id)!;
  }
  remove(owner: string, client: string, id: string) {
    return (
      this.db
        .prepare('DELETE FROM cora_reports WHERE id=? AND owner_id=? AND client_id=?')
        .run(id, owner, client).changes > 0
    );
  }
}
export const reportStore = (s: CoraStore) =>
  s.module('analytics-reports', db => new ReportStore(db));

const str = (v: unknown, label: string, max = 60) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new Error(`${label}을 확인해 주세요.`);
  return v.trim();
};
const TEMPLATES: ReportTemplate[] = ['monthly', 'diagnosis', 'competition'];
function snapshotsOf(s: CoraStore, owner: string, client: string) {
  const d = strategyModule(s).profile(owner, client).draft;
  return d.snapshots.map(x => applyPostTopicNotes(x, d.postTopicNotes));
}

/** 보고서 요청. actor가 고객사에 접근할 수 있어야 하고, 보고서는 고객사 소유자 아래에 둔다. */
export async function reportAction(
  s: CoraStore,
  actor: { id: string; email: string },
  b: Record<string, unknown>,
  deps: { generate?: (prompt: string) => Promise<{ text: string }>; now?: () => Date } = {}
) {
  // 표를 만드는 모듈은 트랜잭션 밖에서 먼저 연다(안에서 열면 스키마 단계가 중첩 트랜잭션이 된다).
  const clientId = str(b.clientId, '고객사', 80),
    now = deps.now?.() ?? new Date(),
    rs = reportStore(s);
  strategyModule(s);
  const scoped = <T>(fn: (owner: string) => T) =>
    s.withClientAccess(actor.id, clientId, owner => fn(owner));
  switch (b.action) {
    case 'list':
      return scoped(owner => ({
        reports: rs.list(owner, clientId),
        templates: TEMPLATES.map(t => ({ id: t, label: TEMPLATE_LABEL[t] })),
        hasSnapshots: snapshotsOf(s, owner, clientId).length > 0,
      }));
    case 'create':
      return scoped(owner => {
        const t = b.template as ReportTemplate;
        if (!TEMPLATES.includes(t)) throw new Error('보고서 서식을 골라 주세요.');
        const at = now.toISOString(),
          r: Report = {
            id: randomUUID(),
            clientId,
            name:
              typeof b.name === 'string' && b.name.trim()
                ? str(b.name, '보고서 이름')
                : `${TEMPLATE_LABEL[t]} 보고서`,
            template: t,
            periodDays: 30,
            widgets: templateWidgets(t),
            filters: {},
            pinned: false,
            scheduled: false,
            shared: false,
            author: actor.email,
            createdAt: at,
            updatedAt: at,
          };
        return { report: rs.put(owner, r) };
      });
    case 'update':
      return scoped(owner => {
        const cur = rs.get(owner, clientId, str(b.id, '보고서', 80));
        if (!cur) throw new Error('보고서를 찾을 수 없습니다.');
        const p = (b.patch ?? {}) as Record<string, unknown>,
          next: Report = { ...cur, updatedAt: now.toISOString() };
        if (p.name !== undefined) next.name = str(p.name, '보고서 이름');
        if (p.periodDays !== undefined) {
          if (![7, 30, 90].includes(p.periodDays as number))
            throw new Error('기간은 7·30·90일 중 하나입니다.');
          next.periodDays = p.periodDays as Report['periodDays'];
        }
        if (p.widgets !== undefined) {
          if (!Array.isArray(p.widgets) || p.widgets.length > MAX_WIDGETS)
            throw new Error(`위젯은 ${MAX_WIDGETS}개까지입니다.`);
          next.widgets = p.widgets.map(validateWidget);
        }
        if (p.filters !== undefined) next.filters = validateFilters(p.filters);
        for (const k of ['pinned', 'scheduled', 'shared'] as const)
          if (p[k] !== undefined) {
            if (typeof p[k] !== 'boolean') throw new Error('설정 값을 확인해 주세요.');
            next[k] = p[k] as boolean;
          }
        return { report: rs.put(owner, next) };
      });
    case 'duplicate':
      return scoped(owner => {
        const cur = rs.get(owner, clientId, str(b.id, '보고서', 80));
        if (!cur) throw new Error('보고서를 찾을 수 없습니다.');
        const at = now.toISOString();
        return {
          report: rs.put(owner, {
            ...cur,
            id: randomUUID(),
            name: (cur.name + ' 사본').slice(0, 60),
            pinned: false,
            author: actor.email,
            createdAt: at,
            updatedAt: at,
          }),
        };
      });
    case 'delete':
      return scoped(owner => {
        if (b.confirm !== true) throw new Error('삭제를 확인해 주세요.');
        if (!rs.remove(owner, clientId, str(b.id, '보고서', 80)))
          throw new Error('보고서를 찾을 수 없습니다.');
        return { deleted: true };
      });
    case 'build':
      return scoped(owner => {
        const r = rs.get(owner, clientId, str(b.id, '보고서', 80));
        if (!r) throw new Error('보고서를 찾을 수 없습니다.');
        return { built: buildReport(r, snapshotsOf(s, owner, clientId), now) };
      });
    case 'interpret': {
      const built = scoped(owner => {
        const r = rs.get(owner, clientId, str(b.id, '보고서', 80));
        if (!r) throw new Error('보고서를 찾을 수 없습니다.');
        return buildReport(r, snapshotsOf(s, owner, clientId), now);
      });
      // 자료가 없으면 AI를 부르지 않고 거절한다.
      if (!built.aiTable.length)
        throw new Error(
          '해석할 집계 숫자가 없습니다. 계정 자료를 먼저 넣어 주세요. AI는 부르지 않았습니다.'
        );
      if (!deps.generate) throw new Error('AI 해석을 쓸 수 없습니다.');
      return { interpretation: await interpretReport(built, deps.generate) };
    }
    default:
      throw new Error('지원하지 않는 요청입니다.');
  }
}
export async function reportPdf(
  s: CoraStore,
  actor: { id: string; email: string },
  clientId: string,
  id: string,
  now = new Date()
) {
  const rs = reportStore(s);
  strategyModule(s);
  const built = s.withClientAccess(actor.id, clientId, owner => {
    const r = rs.get(owner, clientId, id);
    if (!r) throw new Error('보고서를 찾을 수 없습니다.');
    return buildReport(r, snapshotsOf(s, owner, clientId), now);
  });
  const out = await renderReportPdf(built, actor.email, now);
  return {
    ...out,
    filename: `cora-report-${built.report.name.replace(/[^\w가-힣-]+/g, '_').slice(0, 40)}-${kstDate(now.toISOString())}.pdf`,
  };
}

/** 집계표 숫자 목록(해석 검사용): 값·이전 값·증감률과 흔한 반올림 꼴. */
export function tableNumbers(t: BuiltReport['aiTable']) {
  const out = new Set<string>();
  const add = (n: number | null) => {
    if (n === null) return;
    for (const v of [
      n,
      Math.abs(n),
      Math.round(n),
      Math.round(n * 10) / 10,
      Math.round(Math.abs(n) * 10) / 10,
    ])
      out.add(String(v));
  };
  for (const r of t) {
    add(r.value);
    add(r.previous);
    add(r.deltaPct);
  }
  return out;
}
/** AI 해석: 집계표 숫자만 쓰게 하고, 표에 없는 숫자가 나오면 보여 주지 않는다. */
export async function interpretReport(
  built: BuiltReport,
  generate: (prompt: string) => Promise<{ text: string }>
) {
  const prompt = [
    '너는 SNS 성과 보고서를 읽어 주는 분석가다. 아래 집계표만 근거로 한국어 3~5문장으로 해석한다.',
    '규칙: 집계표에 있는 숫자만 쓴다. 새 숫자·개수·순위·예측을 만들지 않는다. 원인을 단정하지 않고 "~로 보인다"처럼 관찰로 말한다.',
    '증감률이 비어 있으면 증감을 말하지 않는다. 마지막 문장은 다음에 확인할 것 하나.',
    `기간: ${kstDate(built.period.current.start)}~${kstDate(built.period.current.end)}${built.filterText ? ' · ' + built.filterText : ''}`,
    '<table>',
    JSON.stringify(built.aiTable),
    '</table>',
  ].join('\n');
  const r = await generate(prompt),
    text = r.text.trim().slice(0, 1500);
  const allowed = tableNumbers(built.aiTable),
    used = (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(x => x.replace(/,/g, ''));
  const extra = used.filter(n => !allowed.has(String(Number(n))));
  if (extra.length)
    throw new Error(
      `AI 해석에 집계표에 없는 숫자(${[...new Set(extra)].slice(0, 5).join(', ')})가 있어 보여 주지 않았습니다. 다시 요청해 주세요.`
    );
  return text;
}
