import {
  storedOrganization,
  validateOrganization,
  type ResultOrganization,
} from '@/features/library/server';
import { recordFeedbackContext, type FeedbackContext } from './content-feedback-history';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { schemaStep } from '@/lib/db/schema';
import {
  defaults,
  validateProduction,
  type ProductionSettings,
  type CandidateStatus,
} from './preparation-model';
export interface Profile {
  clientId: string;
  version: number;
  settings: ProductionSettings;
  nextAt: string;
  updatedAt: string;
}
export interface PreparationRun {
  id: string;
  clientId: string;
  key: string;
  kind: 'batch' | 'revision';
  state: string;
  createdAt: string;
  finishedAt: string | null;
  error: string;
  data: Record<string, unknown>;
}
export interface PreparationItem {
  id: string;
  clientId: string;
  runId: string;
  projectId: string | null;
  version: number;
  status: CandidateStatus;
  title: string;
  reason: string;
  sourceIds: string[];
  organization: ResultOrganization;
  createdAt: string;
}
export interface Memory {
  id: string;
  projectId: string | null;
  scope: 'content' | 'brand';
  target: string;
  note: string;
  active: boolean;
  createdAt: string;
}
type ResponseReceipt = { provider: string; model: string; cost: number | null };
/** An adapter response, not a settled invoice. Never retain generated text. */
function responseReceipt(result: ResponseReceipt, now: number) {
  return {
    provider: typeof result.provider === 'string' ? result.provider.slice(0, 80) : null,
    model: typeof result.model === 'string' ? result.model.slice(0, 120) : null,
    cost:
      typeof result.cost === 'number' && Number.isFinite(result.cost) && result.cost >= 0
        ? result.cost
        : null,
    responseReceiptAt: new Date(now).toISOString(),
  };
}
/** Methods run under CoraStore.withClientAccess. No constructor or transaction may run inside that callback. */
export class PreparationStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'preparation-v1', () =>
      db.exec(`
 CREATE TABLE IF NOT EXISTS preparation_profiles(client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,body TEXT NOT NULL,version INTEGER NOT NULL,next_at TEXT NOT NULL,updated TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS preparation_runs(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,request_key TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,body TEXT NOT NULL,error TEXT NOT NULL,created TEXT NOT NULL,finished TEXT,UNIQUE(user_id,client_id,request_key));
 CREATE TABLE IF NOT EXISTS preparation_items(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,run_id TEXT NOT NULL REFERENCES preparation_runs(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,body TEXT NOT NULL,status TEXT NOT NULL,version INTEGER NOT NULL,created TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS preparation_memory(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,scope TEXT NOT NULL,target TEXT NOT NULL,note TEXT NOT NULL,active INTEGER NOT NULL,created TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS preparation_due ON preparation_profiles(next_at);
 CREATE INDEX IF NOT EXISTS preparation_owner_runs ON preparation_runs(user_id,client_id,created);
 `)
    );
  }
  profile(owner: string, client: string): Profile {
    const r = this.db
      .prepare('SELECT * FROM preparation_profiles WHERE user_id=? AND client_id=?')
      .get(owner, client) as Record<string, unknown> | undefined;
    return r
      ? {
          clientId: client,
          settings: JSON.parse(String(r.body)),
          version: Number(r.version),
          nextAt: String(r.next_at),
          updatedAt: String(r.updated),
        }
      : {
          clientId: client,
          settings: { ...defaults, sourceIds: [] },
          version: 0,
          nextAt: '',
          updatedAt: '',
        };
  }
  saveProfile(owner: string, client: string, value: unknown, version: number, now: number) {
    const settings = validateProduction(value),
      old = this.profile(owner, client);
    if (old.version !== version) throw new Error('CONFLICT');
    const nextAt =
        old.settings.enabled && settings.enabled ? old.nextAt : new Date(now).toISOString(),
      updated = new Date(now).toISOString();
    this.db
      .prepare(
        'INSERT INTO preparation_profiles VALUES(?,?,?,?,?,?) ON CONFLICT(client_id) DO UPDATE SET body=excluded.body,version=excluded.version,next_at=excluded.next_at,updated=excluded.updated'
      )
      .run(client, owner, JSON.stringify(settings), version + 1, nextAt, updated);
    return this.profile(owner, client);
  }
  runs(owner: string, client: string): PreparationRun[] {
    return this.db
      .prepare(
        'SELECT * FROM preparation_runs WHERE user_id=? AND client_id=? ORDER BY rowid DESC LIMIT 50'
      )
      .all(owner, client)
      .map(r => this.runRow(r as Record<string, unknown>));
  }
  private runRow(r: Record<string, unknown>): PreparationRun {
    return {
      id: String(r.id),
      clientId: String(r.client_id),
      key: String(r.request_key),
      kind: r.kind as 'batch' | 'revision',
      state: String(r.state),
      data: JSON.parse(String(r.body)),
      error: String(r.error),
      createdAt: String(r.created),
      finishedAt: r.finished ? String(r.finished) : null,
    };
  }
  run(owner: string, client: string, key: string) {
    const r = this.db
      .prepare('SELECT * FROM preparation_runs WHERE user_id=? AND client_id=? AND request_key=?')
      .get(owner, client, key) as Record<string, unknown> | undefined;
    return r ? this.runRow(r) : null;
  }
  history(
    owner: string,
    client: string,
    before?: number,
    state?: string,
    filters: {
      kind?: 'proposal' | 'batch' | 'revision';
      matches?: (run: PreparationRun) => boolean;
    } = {}
  ) {
    // Filter before the visible page limit. Scan scoped chunks so old matches are
    // reachable without searching raw body/error/request keys or other clients.
    const found: { run: PreparationRun; cursor: string }[] = [];
    let cursor = before;
    const kind =
      filters.kind === 'proposal'
        ? " AND kind='batch' AND json_type(body,'$.campaignProposal')='true'"
        : filters.kind === 'batch'
          ? " AND kind='batch' AND coalesce(json_type(body,'$.campaignProposal'),'null')!='true'"
          : filters.kind === 'revision'
            ? " AND kind='revision'"
            : '';
    while (found.length < 21) {
      const rows = this.db
        .prepare(
          'SELECT rowid cursor,* FROM preparation_runs WHERE user_id=? AND client_id=?' +
            (cursor ? ' AND rowid<?' : '') +
            (state ? ' AND state=?' : '') +
            kind +
            ' ORDER BY rowid DESC LIMIT 100'
        )
        .all(owner, client, ...(cursor ? [cursor] : []), ...(state ? [state] : [])) as Record<
        string,
        unknown
      >[];
      for (const row of rows) {
        const run = this.runRow(row);
        if (!filters.matches || filters.matches(run))
          found.push({ run, cursor: String(row.cursor) });
        if (found.length === 21) break;
      }
      if (found.length === 21 || rows.length < 100) break;
      cursor = Number(rows[rows.length - 1].cursor);
    }
    return {
      runs: found.slice(0, 20).map(v => v.run),
      next: found.length > 20 ? found[19].cursor : null,
    };
  }
  runById(owner: string, client: string, id: string) {
    const r = this.db
      .prepare('SELECT * FROM preparation_runs WHERE user_id=? AND client_id=? AND id=?')
      .get(owner, client, id) as Record<string, unknown> | undefined;
    return r ? this.runRow(r) : null;
  }
  runItems(owner: string, client: string, id: string) {
    return (
      this.db
        .prepare(
          'SELECT project_id FROM preparation_items WHERE user_id=? AND client_id=? AND run_id=? ORDER BY rowid LIMIT 100'
        )
        .all(owner, client, id) as { project_id: string | null }[]
    )
      .map(r => r.project_id)
      .filter((v): v is string => v !== null);
  }
  reserve(
    owner: string,
    client: string,
    key: string,
    kind: 'batch' | 'revision',
    data: Record<string, unknown>,
    now: number
  ) {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO preparation_runs VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        owner,
        client,
        key,
        kind,
        'running',
        JSON.stringify(data),
        '',
        new Date(now).toISOString(),
        null
      );
    return this.run(owner, client, key)!;
  }
  finish(
    owner: string,
    id: string,
    state: string,
    error: string,
    data: Record<string, unknown>,
    now: number
  ) {
    const n = this.db
      .prepare(
        "UPDATE preparation_runs SET state=?,error=?,body=?,finished=? WHERE user_id=? AND id=? AND state='running'"
      )
      .run(
        state,
        error.slice(0, 500),
        JSON.stringify(data),
        new Date(now).toISOString(),
        owner,
        id
      ).changes;
    if (!n) throw new Error('CONFLICT');
  }
  /** A stopped request may still return. Keep bounded provider metadata, never its text. */
  stoppedReceipt(
    owner: string,
    client: string,
    id: string,
    result: { provider: string; model: string; cost: number | null },
    now: number
  ) {
    const run = this.runById(owner, client, id);
    if (run?.state !== 'unknown' || run.error !== 'USER_STOPPED' || run.data.stoppedReceiptAt)
      return;
    const data = {
      ...run.data,
      provider: typeof result.provider === 'string' ? result.provider.slice(0, 80) : null,
      model: typeof result.model === 'string' ? result.model.slice(0, 120) : null,
      cost:
        typeof result.cost === 'number' && Number.isFinite(result.cost) && result.cost >= 0
          ? result.cost
          : null,
      stoppedReceiptAt: new Date(now).toISOString(),
    };
    this.db
      .prepare(
        "UPDATE preparation_runs SET body=? WHERE user_id=? AND client_id=? AND id=? AND state='unknown' AND error='USER_STOPPED'"
      )
      .run(JSON.stringify(data), owner, client, id);
  }
  /** Called by the scoped completion handler. A failed save can still have incurred a provider charge. */
  failWithReceipt(
    owner: string,
    client: string,
    id: string,
    error: string,
    result: ResponseReceipt | undefined,
    now: number
  ) {
    const run = this.runById(owner, client, id);
    if (!run) return false;
    const stopped = run.state === 'unknown' && run.error === 'USER_STOPPED';
    if (run.state === 'running')
      this.finish(
        owner,
        id,
        'failed',
        error,
        { ...run.data, ...(result ? responseReceipt(result, now) : {}) },
        now
      );
    else if (
      run.state === 'unknown' &&
      result &&
      !run.data.responseReceiptAt &&
      !run.data.stoppedReceiptAt
    ) {
      const data = {
        ...run.data,
        ...responseReceipt(result, now),
        ...(stopped ? { stoppedReceiptAt: new Date(now).toISOString() } : {}),
      };
      this.db
        .prepare(
          "UPDATE preparation_runs SET body=? WHERE user_id=? AND client_id=? AND id=? AND state='unknown'"
        )
        .run(JSON.stringify(data), owner, client, id);
    }
    return stopped;
  }
  items(owner: string, client: string): PreparationItem[] {
    return this.db
      .prepare(
        'SELECT * FROM preparation_items WHERE user_id=? AND client_id=? ORDER BY (SELECT rowid FROM preparation_runs r WHERE r.id=preparation_items.run_id) DESC,rowid ASC LIMIT 300'
      )
      .all(owner, client)
      .map(row => {
        const r = row as Record<string, unknown>;
        return {
          ...JSON.parse(String(r.body)),
          organization: storedOrganization(JSON.parse(String(r.body)).organization),
          id: String(r.id),
          runId: String(r.run_id),
          clientId: client,
          projectId: r.project_id ? String(r.project_id) : null,
          version: Number(r.version),
          status: r.status as CandidateStatus,
          createdAt: String(r.created),
        };
      });
  }
  item(owner: string, client: string, id: string): PreparationItem | null {
    const row = this.db
      .prepare('SELECT * FROM preparation_items WHERE user_id=? AND client_id=? AND id=?')
      .get(owner, client, id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      ...JSON.parse(String(row.body)),
      organization: storedOrganization(JSON.parse(String(row.body)).organization),
      id: String(row.id),
      runId: String(row.run_id),
      clientId: client,
      projectId: row.project_id ? String(row.project_id) : null,
      version: Number(row.version),
      status: row.status as CandidateStatus,
      createdAt: String(row.created),
    };
  }
  resultPage(
    owner: string,
    client: string,
    input: {
      q: string;
      status: string;
      availability: string;
      folder?: string;
      tag?: string;
      before?: number;
    }
  ) {
    const from =
      " FROM preparation_items i LEFT JOIN projects_live p ON p.id=i.project_id AND p.user_id=i.user_id AND json_extract(p.body,'$.clientId')=i.client_id";
    let where = ' WHERE i.user_id=? AND i.client_id=?';
    const args: (string | number)[] = [owner, client];
    // Cards are searched by stored wording (headline/body/subtitle/text elements incl. hidden), not by card JSON keys, ids, photo data or colours.
    if (input.q) {
      where +=
        " AND instr(lower(coalesce(json_extract(i.body,'$.title'),'')||' '||coalesce(json_extract(i.body,'$.reason'),'')||' '||coalesce(json_extract(p.body,'$.idea'),'')||' '||coalesce(json_extract(p.body,'$.caption'),'')||' '||coalesce((SELECT group_concat(coalesce(json_extract(sl.value,'$.headline'),'')||' '||coalesce(json_extract(sl.value,'$.body'),'')||' '||coalesce(json_extract(sl.value,'$.subtitle'),'')||' '||coalesce((SELECT group_concat(json_extract(ly.value,'$.text'),' ') FROM json_each(sl.value,'$.layers') ly WHERE json_extract(ly.value,'$.type')='text'),''),' ') FROM json_each(p.body,'$.slides') sl),'')),lower(?))>0";
      args.push(input.q);
    }
    if (input.availability !== 'all')
      where += ' AND p.id IS ' + (input.availability === 'available' ? 'NOT NULL' : 'NULL');
    if (input.folder !== undefined) {
      where += " AND coalesce(json_extract(i.body,'$.organization.folder'),'')=?";
      args.push(input.folder);
    }
    if (input.tag !== undefined) {
      where +=
        " AND EXISTS (SELECT 1 FROM json_each(i.body,'$.organization.tags') t WHERE t.value=?)";
      args.push(input.tag);
    }
    const counts = this.db
      .prepare('SELECT i.status,COUNT(*) count' + from + where + ' GROUP BY i.status')
      .all(...args) as { status: string; count: number }[];
    if (input.status !== 'all') {
      where += ' AND i.status=?';
      args.push(input.status);
    }
    if (input.before) {
      where += ' AND i.rowid<?';
      args.push(input.before);
    }
    const rows = this.db
      .prepare('SELECT i.rowid cursor,i.*' + from + where + ' ORDER BY i.rowid DESC LIMIT 21')
      .all(...args) as Record<string, unknown>[];
    return {
      rows: rows.slice(0, 20),
      next: rows.length > 20 ? String(rows[19].cursor) : null,
      counts,
    };
  }
  addItem(
    owner: string,
    client: string,
    run: string,
    project: string,
    body: { title: string; reason: string; sourceIds: string[] },
    now: number
  ) {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO preparation_items VALUES(?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        owner,
        client,
        run,
        project,
        JSON.stringify(body),
        'pending',
        1,
        new Date(now).toISOString()
      );
    return id;
  }
  decide(owner: string, client: string, id: string, version: number, status: unknown) {
    if (!['pending', 'selected', 'held', 'excluded', 'archived'].includes(String(status)))
      throw new Error('선택 상태를 확인해 주세요.');
    const n = this.db
      .prepare(
        'UPDATE preparation_items SET status=?,version=version+1 WHERE user_id=? AND client_id=? AND id=? AND version=?'
      )
      .run(String(status), owner, client, id, version).changes;
    if (!n) throw new Error(this.item(owner, client, id) ? 'CONFLICT' : 'NOT_FOUND');
  }
  classify(owner: string, client: string, id: string, version: number, value: unknown) {
    const organization = validateOrganization(value),
      row = this.db
        .prepare('SELECT body FROM preparation_items WHERE user_id=? AND client_id=? AND id=?')
        .get(owner, client, id) as { body: string } | undefined;
    if (!row) throw new Error('NOT_FOUND');
    const body = { ...JSON.parse(row.body), organization };
    if (
      !this.db
        .prepare(
          'UPDATE preparation_items SET body=?,version=version+1 WHERE user_id=? AND client_id=? AND id=? AND version=?'
        )
        .run(JSON.stringify(body), owner, client, id, version).changes
    )
      throw new Error('CONFLICT');
    return this.item(owner, client, id)!;
  }
  backlog(owner: string, client: string) {
    return Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) n FROM preparation_items i JOIN projects_live p ON p.id=i.project_id WHERE i.user_id=? AND i.client_id=? AND json_extract(p.body,'$.clientId')=i.client_id AND i.status IN ('pending','selected','held')"
          )
          .get(owner, client) as { n: number }
      ).n
    );
  }
  callCount(owner: string, client: string, now: number) {
    return Number(
      (
        this.db
          .prepare(
            'SELECT COUNT(*) n FROM preparation_runs WHERE user_id=? AND client_id=? AND created>=?'
          )
          .get(owner, client, new Date(now - 86400000).toISOString()) as { n: number }
      ).n
    );
  }
  activeCount(owner: string, client: string) {
    return Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) n FROM preparation_runs WHERE user_id=? AND client_id=? AND state='running'"
          )
          .get(owner, client) as { n: number }
      ).n
    );
  }
  operationCounts(owner: string, client: string, now: number) {
    return this.db
      .prepare(
        'SELECT state,COUNT(*) count FROM preparation_runs WHERE user_id=? AND client_id=? AND created>=? GROUP BY state'
      )
      .all(owner, client, new Date(now - 86400000).toISOString()) as {
      state: string;
      count: number;
    }[];
  }
  callWindow(owner: string, client: string, now: number) {
    const used = this.callCount(owner, client, now),
      limit = this.profile(owner, client).settings.dailyCallLimit,
      row =
        used >= limit
          ? (this.db
              .prepare(
                'SELECT created FROM preparation_runs WHERE user_id=? AND client_id=? AND created>=? ORDER BY created ASC,rowid ASC LIMIT 1 OFFSET ?'
              )
              .get(owner, client, new Date(now - 86400000).toISOString(), used - limit) as
              { created: string } | undefined)
          : undefined;
    return {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      nextSlotAt: row ? new Date(Date.parse(row.created) + 86400001).toISOString() : null,
    };
  }
  memory(owner: string, client: string): Memory[] {
    return (
      this.db
        .prepare(
          'SELECT * FROM preparation_memory WHERE user_id=? AND client_id=? ORDER BY active DESC,scope ASC,rowid DESC LIMIT 100'
        )
        .all(owner, client) as Record<string, unknown>[]
    ).map(r => ({
      id: String(r.id),
      projectId: r.project_id ? String(r.project_id) : null,
      scope: r.scope as Memory['scope'],
      target: String(r.target),
      note: String(r.note),
      active: !!r.active,
      createdAt: String(r.created),
    }));
  }
  memoryVersion(owner: string, client: string) {
    return JSON.stringify(
      this.memory(owner, client)
        .filter(x => x.scope === 'brand')
        .map(x => [x.id, x.active])
    );
  }
  remember(
    owner: string,
    client: string,
    project: string,
    scope: Memory['scope'],
    target: string,
    note: string,
    now: number,
    context?: FeedbackContext
  ) {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO preparation_memory VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, owner, client, project, scope, target, note, 1, new Date(now).toISOString());
    if (scope === 'content' && context) recordFeedbackContext(this.db, id, context);
    return id;
  }
  contentMemoryVersion(owner: string, client: string, project: string) {
    return createHash('sha256')
      .update(
        JSON.stringify(
          this.db
            .prepare(
              "SELECT id,target,note,active FROM preparation_memory WHERE user_id=? AND client_id=? AND project_id=? AND scope='content' ORDER BY id"
            )
            .all(owner, client, project)
        )
      )
      .digest('hex');
  }
  forget(owner: string, client: string, id: string) {
    if (
      !this.db
        .prepare(
          "UPDATE preparation_memory SET active=0 WHERE user_id=? AND client_id=? AND id=? AND scope='brand' AND active=1"
        )
        .run(owner, client, id).changes
    )
      throw new Error('NOT_FOUND');
  }
  advance(owner: string, client: string, now: number) {
    const p = this.profile(owner, client);
    this.db
      .prepare('UPDATE preparation_profiles SET next_at=? WHERE user_id=? AND client_id=?')
      .run(
        new Date(now + (p.settings.cadence === 'daily' ? 86400000 : 7 * 86400000)).toISOString(),
        owner,
        client
      );
  }
  pause(owner: string, client: string, now: number) {
    const p = this.profile(owner, client);
    if (p.settings.enabled)
      this.saveProfile(owner, client, { ...p.settings, enabled: false }, p.version, now);
  }
  due(now: number, user?: string) {
    return (
      this.db
        .prepare(
          'SELECT user_id,client_id FROM preparation_profiles WHERE next_at<=?' +
            (user ? ' AND user_id=?' : '') +
            ' ORDER BY next_at LIMIT 20'
        )
        .all(...[new Date(now).toISOString(), ...(user ? [user] : [])]) as {
        user_id: string;
        client_id: string;
      }[]
    ).filter(r => this.profile(r.user_id, r.client_id).settings.enabled);
  }
  /** A timed-out call is uncertain, never retried. Pause automation until the owner explicitly restarts. */
  expire(owner: string, client: string, now: number) {
    const stale = (
      this.db
        .prepare(
          "SELECT * FROM preparation_runs WHERE user_id=? AND client_id=? AND state='running' AND created<?"
        )
        .all(owner, client, new Date(now - 10 * 60000).toISOString()) as Record<string, unknown>[]
    ).map(r => this.runRow(r));
    for (const r of stale)
      this.finish(
        owner,
        r.id,
        'unknown',
        '응답을 확인할 수 없습니다. 자동 재시도하지 않습니다.',
        r.data,
        now
      );
    if (stale.length) this.pause(owner, client, now);
  }
}
