import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from './store';
/** Read only, including when optional preparation tables have never been initialized. */
class HomeReader {
  constructor(private db: DatabaseSync) {}
  read(owner: string, clientId: string, now: number) {
    const tables = new Set(
      (
        this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as {
          name: string;
        }[]
      ).map(r => r.name)
    );
    const scope = " FROM projects WHERE user_id=? AND json_extract(body,'$.clientId')=?";
    const rows = this.db
      .prepare(
        "SELECT coalesce(json_extract(body,'$.workStatus'),'draft') status,COUNT(*) count" +
          scope +
          ' GROUP BY status'
      )
      .all(owner, clientId) as { status: string; count: number }[];
    const projects = { draft: 0, review: 0, ready: 0, other: 0 };
    for (const r of rows) {
      const key = (
        ['draft', 'review', 'ready'].includes(r.status) ? r.status : 'other'
      ) as keyof typeof projects;
      projects[key] += Number(r.count);
    }
    const recent = this.db
      .prepare(
        "SELECT id,version,updated,json_extract(body,'$.idea') title,coalesce(json_extract(body,'$.workStatus'),'draft') status" +
          scope +
          ' ORDER BY updated DESC,id DESC LIMIT 3'
      )
      .all(owner, clientId) as {
      id: string;
      version: number;
      updated: string;
      title: string;
      status: string;
    }[];
    const candidates = { pending: 0, selected: 0, held: 0 },
      runs = { running: 0, failed: 0, unknown: 0, succeeded: 0, other: 0 };
    if (tables.has('preparation_items')) {
      const counts = this.db
        .prepare(
          "SELECT i.status,COUNT(*) count FROM preparation_items i JOIN projects p ON p.id=i.project_id AND p.user_id=i.user_id AND json_extract(p.body,'$.clientId')=i.client_id WHERE i.user_id=? AND i.client_id=? AND i.status IN ('pending','selected','held') GROUP BY i.status"
        )
        .all(owner, clientId) as { status: keyof typeof candidates; count: number }[];
      for (const r of counts) candidates[r.status] = Number(r.count);
    }
    if (tables.has('preparation_runs')) {
      const counts = this.db
        .prepare(
          'SELECT state,COUNT(*) count FROM preparation_runs WHERE user_id=? AND client_id=? GROUP BY state'
        )
        .all(owner, clientId) as { state: string; count: number }[];
      for (const r of counts) {
        const key = (
          ['running', 'failed', 'unknown', 'succeeded'].includes(r.state) ? r.state : 'other'
        ) as keyof typeof runs;
        runs[key] += Number(r.count);
      }
    }
    return {
      clientId,
      observedAt: new Date(now).toISOString(),
      projects,
      candidates,
      runs,
      preparationInitialized: tables.has('preparation_items') && tables.has('preparation_runs'),
      recent: recent.map(r => ({
        id: r.id,
        version: Number(r.version),
        title: String(r.title ?? '').slice(0, 160),
        status: r.status,
        updatedAt: r.updated,
      })),
      notice:
        '현재 저장 콘텐츠와 전체 실행 이력을 읽은 집계입니다. 내 검토 완료는 게시 승인이나 공개 게시 성공이 아니며, 실패 이력은 새 재시도 대상이라는 뜻이 아닙니다.',
    };
  }
}
export function homeSummary(s: CoraStore, actor: string, clientId: string, now = Date.now()) {
  if (!clientId || clientId.length > 80) throw new Error('NOT_FOUND');
  const reader = s.module('home-reader', db => new HomeReader(db));
  return s.withClientAccess(actor, clientId, owner => reader.read(owner, clientId, now));
}
export type HomeSummary = ReturnType<typeof homeSummary>;
