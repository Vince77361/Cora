import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from './store';

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const parse = (v: string) => {
  const r: unknown = JSON.parse(v);
  if (!object(r)) throw new Error('READ_INVALID');
  return r;
};
class CampaignResultsReader {
  constructor(private db: DatabaseSync) {}
  read(owner: string, clientId: string, planId: string, version: number) {
    const has = (name: string) =>
      !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    if (!has('campaign_plans') || !has('campaign_plan_history')) throw new Error('NOT_FOUND');
    if (
      !this.db
        .prepare('SELECT 1 FROM campaign_plans WHERE user_id=? AND client_id=? AND id=?')
        .get(owner, clientId, planId)
    )
      throw new Error('NOT_FOUND');
    const row = this.db
      .prepare(
        'SELECT body FROM campaign_plan_history WHERE user_id=? AND client_id=? AND plan_id=? AND version=?'
      )
      .get(owner, clientId, planId, version) as { body: string } | undefined;
    if (!row) throw new Error('NOT_FOUND');
    const stored = parse(row.body);
    if (
      stored.id !== planId ||
      stored.version !== version ||
      !object(stored.plan) ||
      typeof stored.plan.title !== 'string'
    )
      throw new Error('READ_INVALID');
    const project = (id: string, savedVersion: number | null) => {
      const p = this.db
        .prepare(
          "SELECT version,json_extract(body,'$.clientId') clientId,json_extract(body,'$.idea') title,coalesce(json_extract(body,'$.workStatus'),'draft') status FROM projects WHERE user_id=? AND id=?"
        )
        .get(owner, id) as
        { version: number; clientId: string; title: string; status: string } | undefined;
      const available = p?.clientId === clientId;
      const feedbackCount =
        available && has('preparation_memory')
          ? Number(
              (
                this.db
                  .prepare(
                    "SELECT count(*) n FROM preparation_memory WHERE user_id=? AND client_id=? AND project_id=? AND scope='content' AND active=1"
                  )
                  .get(owner, clientId, id) as { n: number }
              ).n
            )
          : null;
      return {
        id,
        savedVersion,
        available,
        title: available ? String(p.title ?? '').slice(0, 160) : null,
        currentVersion: available ? p.version : null,
        workStatus: available ? p.status : null,
        feedbackCount,
      };
    };
    const refs = (value: unknown) => {
      if (!Array.isArray(value) || value.length > 3) throw new Error('READ_INVALID');
      const ids = new Set<string>();
      return value.map(ref => {
        if (
          !object(ref) ||
          typeof ref.id !== 'string' ||
          !ref.id ||
          ref.id.length > 80 ||
          !Number.isSafeInteger(ref.version) ||
          Number(ref.version) < 1
        )
          throw new Error('READ_INVALID');
        if (ids.has(ref.id)) throw new Error('READ_INVALID');
        ids.add(ref.id);
        return project(ref.id, Number(ref.version));
      });
    };
    const runWhere =
      " FROM preparation_runs WHERE user_id=? AND client_id=? AND kind='batch' AND json_extract(body,'$.campaignId')=? AND json_type(body,'$.campaignVersion')='integer' AND json_extract(body,'$.campaignVersion')=?";
    const args = [owner, clientId, planId, version] as const;
    const states: Record<string, number> = Object.create(null);
    if (has('preparation_runs'))
      for (const r of this.db
        .prepare('SELECT state,count(*) n' + runWhere + ' GROUP BY state')
        .all(...args) as { state: string; n: number }[])
        states[r.state] = Number(r.n);
    const runs = has('preparation_runs')
      ? (
          this.db
            .prepare(
              'SELECT id,state,created,body' + runWhere + ' ORDER BY created DESC,id DESC LIMIT 20'
            )
            .all(...args) as { id: string; state: string; created: string; body: string }[]
        ).map(r => {
          const data = parse(r.body);
          let projects: ReturnType<typeof project>[] = [];
          if (data.resultRefs !== undefined) projects = refs(data.resultRefs);
          else if (has('preparation_items')) {
            // Historical records without a receipt have no provable first-saved version.
            const old = this.db
              .prepare(
                'SELECT project_id FROM preparation_items WHERE user_id=? AND client_id=? AND run_id=? ORDER BY rowid LIMIT 4'
              )
              .all(owner, clientId, r.id) as { project_id: string | null }[];
            if (old.length > 3) throw new Error('READ_INVALID');
            projects = old.map(p =>
              p.project_id
                ? project(p.project_id, null)
                : {
                    id: '',
                    savedVersion: null,
                    available: false,
                    title: null,
                    currentVersion: null,
                    workStatus: null,
                    feedbackCount: null,
                  }
            );
          }
          return { id: r.id, state: r.state, createdAt: r.created, projects };
        })
      : [];
    const request = has('production_requests')
      ? (this.db
          .prepare(
            'SELECT id,status FROM production_requests WHERE user_id=? AND client_id=? AND campaign_id=? AND campaign_version=?'
          )
          .get(...args) as { id: string; status: string } | undefined)
      : undefined;
    let handoff: null | {
      id: string;
      status: string;
      resultId: string | null;
      projects: ReturnType<typeof project>[];
    } = null;
    if (request) {
      const receipt = has('production_results')
        ? (this.db
            .prepare(
              'SELECT id,projects FROM production_results WHERE user_id=? AND client_id=? AND request_id=?'
            )
            .get(owner, clientId, request.id) as { id: string; projects: string } | undefined)
        : undefined;
      handoff = {
        id: request.id,
        status: request.status,
        resultId: receipt?.id ?? null,
        projects: receipt ? refs(JSON.parse(receipt.projects)) : [],
      };
    }
    return {
      clientId,
      planId,
      version,
      title: stored.plan.title.slice(0, 80),
      states,
      runCount: Object.values(states).reduce((a, b) => a + b, 0),
      runs,
      handoff,
    };
  }
}
export function campaignResults(
  s: CoraStore,
  actor: string,
  clientId: string,
  planId: string,
  version: number
) {
  if (
    !clientId ||
    clientId.length > 80 ||
    !planId ||
    planId.length > 80 ||
    !Number.isSafeInteger(version) ||
    version < 1
  )
    throw new Error('NOT_FOUND');
  const reader = s.module('campaign-results-reader', db => new CampaignResultsReader(db));
  return s.withClientAccess(actor, clientId, owner =>
    reader.read(owner, clientId, planId, version)
  );
}
export type CampaignResults = ReturnType<typeof campaignResults>;
