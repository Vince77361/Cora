import { feedbackContext } from './content-feedback-history';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
export type ContentFeedbackRef = { id: string; hash: string };
type Row = {
  id: string;
  projectId: string;
  target: string;
  note: string;
  createdAt: string;
  currentVersion: number;
  title: string;
};
const digest = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
export function contentFeedbackRefs(value: unknown): ContentFeedbackRef[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5)
    throw new Error('콘텐츠 피드백은 최대 5개까지 선택해 주세요.');
  const refs = value.map(v => {
    if (
      !v ||
      typeof v !== 'object' ||
      Array.isArray(v) ||
      typeof v.id !== 'string' ||
      !v.id ||
      v.id.length > 80 ||
      typeof v.hash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(v.hash)
    )
      throw new Error('콘텐츠 피드백 조건을 확인해 주세요.');
    return { id: v.id, hash: v.hash };
  });
  if (new Set(refs.map(v => v.id)).size !== refs.length)
    throw new Error('같은 콘텐츠 피드백을 중복 선택할 수 없습니다.');
  return refs.sort((a, b) => a.id.localeCompare(b.id));
}
class Reader {
  constructor(private db: DatabaseSync) {}
  private has() {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='preparation_memory'")
      .get();
  }
  private query =
    " FROM preparation_memory m JOIN projects_live p ON p.id=m.project_id AND p.user_id=m.user_id WHERE m.user_id=? AND m.client_id=? AND m.scope='content' AND m.active=1 AND json_extract(p.body,'$.clientId')=?";
  private columns =
    "SELECT m.id,m.project_id projectId,m.target,m.note,m.created createdAt,p.version currentVersion,json_extract(p.body,'$.idea') title";
  private item(r: Row) {
    if (
      !['headline', 'first', 'body', 'caption'].includes(r.target) ||
      typeof r.note !== 'string' ||
      !r.note.trim() ||
      r.note.length > 1000 ||
      typeof r.title !== 'string' ||
      !Number.isSafeInteger(r.currentVersion) ||
      r.currentVersion < 1
    )
      throw new Error('콘텐츠 피드백의 대상·내용·현재 버전을 확인해 주세요.');
    const context = feedbackContext(this.db, r.id);
    const data = {
      id: r.id,
      projectId: r.projectId,
      target: r.target,
      note: r.note,
      createdAt: r.createdAt,
      currentVersion: r.currentVersion,
      title: r.title.slice(0, 160),
      recordedVersion: context?.recordedVersion ?? null,
      ...(context?.recordedVersion
        ? { resultVersion: context.resultVersion, feedbackSource: context.source }
        : {}),
    };
    return { ...data, hash: digest(data) };
  }
  list(owner: string, clientId: string) {
    if (!this.has()) return { clientId, total: null, entries: [], limit: 30 };
    const total = Number(
      (
        this.db.prepare('SELECT count(*) n' + this.query).get(owner, clientId, clientId) as {
          n: number;
        }
      ).n
    );
    const entries = (
      this.db
        .prepare(this.columns + this.query + ' ORDER BY m.created DESC,m.id DESC LIMIT 30')
        .all(owner, clientId, clientId) as Row[]
    ).map(r => this.item(r));
    return { clientId, total, entries, limit: 30 };
  }
  selected(owner: string, clientId: string, refs: ContentFeedbackRef[]) {
    if (!refs.length) return [];
    if (!this.has()) throw new Error('STALE_CONTEXT');
    return refs.map(ref => {
      const row = this.db
        .prepare(this.columns + this.query + ' AND m.id=?')
        .get(owner, clientId, clientId, ref.id) as Row | undefined;
      if (!row) throw new Error('STALE_CONTEXT');
      const item = this.item(row);
      if (item.hash !== ref.hash) throw new Error('STALE_CONTEXT');
      return item;
    });
  }
}
const reader = (s: CoraStore) => s.module('campaign-content-feedback-reader', db => new Reader(db));
export function campaignContentFeedback(s: CoraStore, actor: string, clientId: string) {
  return s.withClientAccess(actor, clientId, owner => reader(s).list(owner, clientId));
}
/** Called inside the proposal's access transaction, before reservation and again before saving. */
export function selectedContentFeedback(
  s: CoraStore,
  owner: string,
  clientId: string,
  refs: ContentFeedbackRef[]
) {
  return reader(s).selected(owner, clientId, refs);
}
export type CampaignContentFeedback = ReturnType<typeof campaignContentFeedback>;
