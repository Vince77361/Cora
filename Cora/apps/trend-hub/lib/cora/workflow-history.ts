import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from './store';

export const workflowKinds = {
  chat: '컨셉·목표 대화',
  strategy: '계정 방향 제안',
  brand_profile: '브랜드 프로필 검토',
  brand_memory: '브랜드 기억 검토',
  proposal: '기획 후보',
  batch: '카드·캡션 제작',
  revision: '부분 수정',
} as const;
export type WorkflowKind = keyof typeof workflowKinds;
const states = ['running', 'succeeded', 'failed', 'unknown'] as const;
type State = (typeof states)[number];
type Input = { kind?: string; state?: string; before?: string };
type Cursor = {
  v: 1;
  actor: string;
  client: string;
  kind: string;
  state: string;
  created: string;
  source: string;
  seq: number;
};
type Row = {
  seq: number;
  source: string;
  id: string;
  kind: WorkflowKind;
  stored_state: string;
  state: State;
  error: string | null;
  created: string;
  finished: string | null;
  method: string | null;
  decision: string | null;
  provider: string | null;
  model: string | null;
  cost: number | null;
};
function readCursor(
  token: string | undefined,
  actor: string,
  client: string,
  kind: string,
  state: string
): Cursor | null {
  if (token === undefined) return null;
  try {
    if (token.length > 1600 || !/^[A-Za-z0-9_-]+$/.test(token)) throw 0;
    const v = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as Cursor;
    if (
      v.v !== 1 ||
      v.actor !== actor ||
      v.client !== client ||
      v.kind !== kind ||
      v.state !== state ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v.created) ||
      !['preparation', 'chat', 'brand', 'strategy'].includes(v.source) ||
      !Number.isSafeInteger(v.seq) ||
      v.seq < 1
    )
      throw 0;
    return v;
  } catch {
    throw new Error('INVALID_FILTER');
  }
}
const validId = (id: string) => /^[A-Za-z0-9-]{1,80}$/.test(id);
type CostCounts = {
  matchedRuns: number;
  manualRuns: number;
  aiRuns: number;
  recordedCosts: number;
  zeroCostRecords: number;
  unknownCosts: number;
  unresolvedUnknownCosts: number;
};
const emptyCosts = (): CostCounts => ({
  matchedRuns: 0,
  manualRuns: 0,
  aiRuns: 0,
  recordedCosts: 0,
  zeroCostRecords: 0,
  unknownCosts: 0,
  unresolvedUnknownCosts: 0,
});
const emptyCoverage = () => ({
  counts: emptyCosts(),
  byKind: [] as (CostCounts & { kind: WorkflowKind; title: string })[],
});
const labels: Record<State, string> = {
  running: '처리 중',
  succeeded: '결과 저장',
  failed: '실패·현재 조건 확인',
  unknown: '응답 확인 필요',
};
/** Read existing tables only: no migration, expiration, execution, or source body export. */
class WorkflowReader {
  constructor(private db: DatabaseSync) {}
  receipts(owner: string, client: string, rows: Row[]) {
    const values = new Map<
      string,
      { provider: string; model: string; cost: number | null; response_at: string }
    >();
    if (
      !this.db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='workflow_response_receipts'"
        )
        .get()
    )
      return values;
    const ids = rows
      .filter(
        r =>
          r.method !== 'human' &&
          ['chat', 'strategy', 'brand_profile', 'brand_memory'].includes(r.kind)
      )
      .map(r => r.id);
    if (!ids.length) return values;
    for (const r of this.db
      .prepare(
        'SELECT kind,record_id,provider,model,cost,response_at FROM workflow_response_receipts WHERE user_id=? AND client_id=? AND record_id IN(' +
          ids.map(() => '?').join(',') +
          ')'
      )
      .all(owner, client, ...ids) as {
      kind: string;
      record_id: string;
      provider: string;
      model: string;
      cost: number | null;
      response_at: string;
    }[])
      values.set(r.kind + ':' + r.record_id, r);
    return values;
  }
  page(
    owner: string,
    client: string,
    privateAccess: boolean,
    input: Input,
    cursor: Cursor | null,
    now: number
  ) {
    const tables = new Set(
      (
        this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
          name: string;
        }[]
      ).map(t => t.name)
    );
    const parts: string[] = [],
      args: (string | number)[] = [];
    const add = (sql: string) => {
      parts.push(sql);
      args.push(owner, client);
    };
    const data = "CASE WHEN json_valid(body) THEN body ELSE '{}' END";
    if (tables.has('preparation_runs'))
      add(
        `SELECT rowid seq,'preparation' source,id,CASE WHEN json_extract(${data},'$.campaignProposal')=1 THEN 'proposal' WHEN kind='revision' THEN 'revision' ELSE 'batch' END kind,state stored_state,state,error,created,finished,'ai' method,NULL decision,json_extract(${data},'$.provider') provider,json_extract(${data},'$.model') model,CASE WHEN json_type(${data},'$.cost') IN('integer','real') THEN json_extract(${data},'$.cost') ELSE NULL END cost FROM preparation_runs WHERE user_id=? AND client_id=?`
      );
    if (privateAccess && tables.has('strategy_chat_turns'))
      add(
        "SELECT rowid seq,'chat' source,id,'chat' kind,status stored_state,status state,error_code error,created,NULL finished,'ai' method,decision,NULL provider,NULL model,NULL cost FROM strategy_chat_turns WHERE user_id=? AND client_id=?"
      );
    if (privateAccess && tables.has('brand_reviews'))
      add(
        `SELECT rowid seq,'brand' source,id,CASE WHEN json_extract(${data},'$.kind')='profile' THEN 'brand_profile' ELSE 'brand_memory' END kind,json_extract(${data},'$.status') stored_state,json_extract(${data},'$.status') state,json_extract(${data},'$.errorCode') error,created,NULL finished,coalesce(json_extract(${data},'$.method'),'ai') method,json_extract(${data},'$.decision') decision,NULL provider,NULL model,NULL cost FROM brand_reviews WHERE user_id=? AND client_id=?`
      );
    if (privateAccess && tables.has('strategy_calls') && tables.has('work_items'))
      add(
        "SELECT c.rowid seq,'strategy' source,'strategy-'||c.rowid id,'strategy' kind,c.state stored_state,c.state state,NULL error,c.created,NULL finished,'ai' method,NULL decision,NULL provider,NULL model,NULL cost FROM strategy_calls c WHERE c.user_id=? AND c.client_id=? AND EXISTS(SELECT 1 FROM work_items w WHERE w.user_id=c.user_id AND w.client_id=c.client_id AND w.kind='run' AND json_extract(CASE WHEN json_valid(w.data) THEN w.data ELSE '{}' END,'$.strategyRequest')=c.request_key)"
      );
    const zero = { all: 0, running: 0, succeeded: 0, failed: 0, unknown: 0 };
    if (!parts.length)
      return { rows: [] as Row[], next: null, counts: zero, costCoverage: emptyCoverage() };
    // Old running and interrupted records are uncertain in this read-only view.
    // Their stored state is retained, and provider processing is not cancelled.
    const sql = `WITH raw AS (${parts.join(' UNION ALL ')}), records AS(SELECT seq,source,id,kind,stored_state,CASE WHEN state='running' AND created<CASE WHEN source='preparation' THEN ? ELSE ? END THEN 'unknown' WHEN error IN('INTERRUPTED','USER_STOPPED') THEN 'unknown' WHEN state='stale' THEN 'failed' WHEN state IN('running','succeeded','failed','unknown') THEN state ELSE 'unknown' END state,error,created,finished,method,decision,provider,model,cost FROM raw)`;
    const baseArgs = [
      ...args,
      new Date(now - 600000).toISOString(),
      new Date(now - 180000).toISOString(),
    ];
    const kindWhere = input.kind ? ' WHERE kind=?' : '';
    const kindArgs = input.kind ? [input.kind] : [];
    const counts = { ...zero };
    for (const row of this.db
      .prepare(sql + ' SELECT state,count(*) n FROM records' + kindWhere + ' GROUP BY state')
      .all(...baseArgs, ...kindArgs) as { state: State; n: number }[]) {
      counts[row.state] = row.n;
      counts.all += row.n;
    }
    const clauses: string[] = [],
      params: (string | number)[] = [...baseArgs];
    if (input.kind) {
      clauses.push('kind=?');
      params.push(input.kind);
    }
    if (input.state) {
      clauses.push('state=?');
      params.push(input.state);
    }
    if (cursor) {
      clauses.push('(created<? OR(created=? AND (source<? OR(source=? AND seq<?))))');
      params.push(cursor.created, cursor.created, cursor.source, cursor.source, cursor.seq);
    }
    // Aggregate every record matching kind AND state, independent of the page cursor.
    // Receipt overrides include a null cost; null must never inherit a numeric cost.
    const receiptTable = tables.has('workflow_response_receipts');
    const cost = receiptTable
      ? 'CASE WHEN receipt.record_id IS NOT NULL THEN receipt.cost ELSE records.cost END'
      : 'records.cost';
    const receiptJoin = receiptTable
      ? " LEFT JOIN workflow_response_receipts receipt ON receipt.user_id=? AND receipt.client_id=? AND receipt.kind=records.kind AND receipt.record_id=records.id AND records.method!='human' AND records.kind IN('chat','strategy','brand_profile','brand_memory')"
      : '';
    const coverageClauses: string[] = [],
      coverageArgs: (string | number)[] = [...baseArgs, ...(receiptTable ? [owner, client] : [])];
    if (input.kind) {
      coverageClauses.push('records.kind=?');
      coverageArgs.push(input.kind);
    }
    if (input.state) {
      coverageClauses.push('records.state=?');
      coverageArgs.push(input.state);
    }
    const buckets = this.db
      .prepare(
        sql +
          `, costs AS(SELECT records.kind,records.state,records.method,${cost} reported_cost FROM records${receiptJoin}${coverageClauses.length ? ' WHERE ' + coverageClauses.join(' AND ') : ''}) SELECT kind,state,CASE WHEN method='human' THEN 'human' WHEN typeof(reported_cost) IN('integer','real') AND reported_cost>=0 AND reported_cost<=1.7976931348623157e308 THEN CASE WHEN reported_cost=0 THEN 'zero' ELSE 'positive' END ELSE 'unknown' END bucket,count(*) n FROM costs GROUP BY kind,state,bucket`
      )
      .all(...coverageArgs) as {
      kind: WorkflowKind;
      state: State;
      bucket: 'human' | 'zero' | 'positive' | 'unknown';
      n: number;
    }[];
    const costCoverage = emptyCoverage(),
      perKind = new Map<WorkflowKind, CostCounts>();
    function accumulate(c: CostCounts, b: (typeof buckets)[number]) {
      c.matchedRuns += b.n;
      if (b.bucket === 'human') {
        c.manualRuns += b.n;
        return;
      }
      c.aiRuns += b.n;
      if (b.bucket === 'unknown') {
        c.unknownCosts += b.n;
        if (b.state === 'failed' || b.state === 'unknown') c.unresolvedUnknownCosts += b.n;
      } else {
        c.recordedCosts += b.n;
        if (b.bucket === 'zero') c.zeroCostRecords += b.n;
      }
    }
    for (const b of buckets) {
      const c = perKind.get(b.kind) ?? emptyCosts();
      accumulate(c, b);
      accumulate(costCoverage.counts, b);
      perKind.set(b.kind, c);
    }
    costCoverage.byKind = Object.entries(workflowKinds).flatMap(([kind, title]) => {
      const c = perKind.get(kind as WorkflowKind);
      return c ? [{ kind: kind as WorkflowKind, title, ...c }] : [];
    });
    const rows = this.db
      .prepare(
        sql +
          ' SELECT * FROM records' +
          (clauses.length ? ' WHERE ' + clauses.join(' AND ') : '') +
          ' ORDER BY created DESC,source DESC,seq DESC LIMIT 21'
      )
      .all(...params) as Row[];
    return {
      rows: rows.slice(0, 20),
      next: rows.length > 20 ? rows[19] : null,
      counts,
      costCoverage,
    };
  }
}
export function workflowHistory(
  s: CoraStore,
  actor: string,
  client: string,
  input: Input = {},
  now = Date.now()
) {
  const kind = input.kind ?? '',
    state = input.state ?? '';
  if (
    (input.kind !== undefined && !Object.hasOwn(workflowKinds, kind)) ||
    (input.state !== undefined && !states.includes(state as State))
  )
    throw new Error('INVALID_FILTER');
  const cursor = readCursor(input.before, actor, client, kind, state);
  const reader = s.module('workflow-read', db => new WorkflowReader(db));
  return s.withClientAccess(actor, client, owner => {
    const privateAccess = actor === owner;
    const page = reader.page(owner, client, privateAccess, input, cursor, now);
    const receipts = privateAccess ? reader.receipts(owner, client, page.rows) : new Map();
    const runs = page.rows.map(row => {
      const receipt = receipts.get(row.kind + ':' + row.id);
      if (receipt)
        row = { ...row, provider: receipt.provider, model: receipt.model, cost: receipt.cost };
      const tab =
        row.kind === 'chat'
          ? 'concept'
          : row.kind === 'strategy'
            ? 'brief'
            : row.kind.startsWith('brand_')
              ? 'knowledge'
              : row.kind === 'proposal'
                ? 'campaign'
                : 'executions';
      const decision =
        row.decision === 'applied'
          ? '선택 반영됨'
          : row.decision === 'dismissed'
            ? '제외됨'
            : row.decision === 'pending' && row.state === 'succeeded'
              ? '사람 검토 대기'
              : null;
      return {
        key: row.source + ':' + row.seq,
        id: validId(row.id) ? row.id : null,
        kind: row.kind,
        title: workflowKinds[row.kind],
        state: row.state,
        storedState: row.stored_state,
        stopped: row.error === 'USER_STOPPED',
        canStop:
          privateAccess &&
          row.state === 'running' &&
          row.stored_state === 'running' &&
          row.method !== 'human' &&
          ['chat', 'brand_profile', 'brand_memory'].includes(row.kind),
        statusLabel:
          row.error === 'USER_STOPPED' ? '결과 반영 중지 · 과금 확인 필요' : labels[row.state],
        createdAt: row.created,
        finishedAt: row.finished,
        responseReceiptAt: receipt?.response_at ?? null,
        method: row.method === 'human' ? 'human' : 'ai',
        decision,
        provider: typeof row.provider === 'string' ? row.provider.slice(0, 80) : null,
        model: typeof row.model === 'string' ? row.model.slice(0, 120) : null,
        cost:
          typeof row.cost === 'number' && Number.isFinite(row.cost) && row.cost >= 0
            ? row.cost
            : null,
        productionRunId: row.source === 'preparation' && validId(row.id) ? row.id : null,
        href: '/workspace?' + new URLSearchParams({ clientId: client, tab }),
        next:
          row.error === 'USER_STOPPED'
            ? '소유자가 결과 반영을 중지했습니다. 늦은 응답은 저장·반영하지 않습니다. 기존 결과와 호출 예약은 유지하며 공급사 취소·환불은 확인되지 않았습니다.'
            : row.state === 'unknown'
              ? '응답과 과금은 확인이 필요합니다. 기존 작업을 확인한 뒤 새 요청 여부를 직접 결정하세요.'
              : row.state === 'failed'
                ? '현재 자료와 설정을 확인하세요. 이 화면은 새 요청을 보내지 않습니다.'
                : row.state === 'succeeded'
                  ? '저장은 승인·게시가 아닙니다. 작업 화면에서 결과를 검토하세요.'
                  : '상태를 새로고침하세요. 공급사 요청은 다시 보내지 않습니다.',
      };
    });
    const next = page.next
      ? Buffer.from(
          JSON.stringify({
            v: 1,
            actor,
            client,
            kind,
            state,
            created: page.next.created,
            source: page.next.source,
            seq: page.next.seq,
          } satisfies Cursor)
        ).toString('base64url')
      : null;
    return {
      runs,
      next,
      counts: page.counts,
      costCoverage: {
        ...page.costCoverage,
        notice:
          '선택한 종류·상태에 맞는 현재 접근 가능한 전체 기록을 셉니다. 페이지 커서와 무관하며 새로 읽으면 수가 달라질 수 있습니다. 직접 작성은 AI 비용 확인 대상에서 제외합니다. 비용 숫자 0도 응답 기록일 뿐 무료·청구·환불 확정이 아니며, 통화가 확인되지 않아 금액을 합산하지 않습니다. 호출 한도·금액 예산·하드 한도는 별도입니다.',
      },
      filters: { kind, state },
      privateAccess,
      notice: privateAccess
        ? '대화·계정 방향·브랜드 검토·기획·제작의 저장된 실행 기록입니다. 원문/프롬프트는 포함하지 않습니다.'
        : '공유 편집자는 권한이 있는 고객사의 기획·제작 기록만 확인합니다. 소유자의 대화·브랜드 검토·계정 방향 기록은 제외합니다.',
      readNotice:
        '조회는 실행·상태 저장·재시도·승인·게시를 하지 않습니다. 오래된 처리 중 기록은 응답 확인 필요로 표시하며 원래 저장 상태를 유지합니다. 비용 누락은 무료를 뜻하지 않습니다.',
    };
  });
}
export type WorkflowHistory = ReturnType<typeof workflowHistory>;
