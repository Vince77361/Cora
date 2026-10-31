import { dailyGenerationLimit } from '@/lib/ai/generation-limit';
import {
  checkedTemplateLayout,
  captureTemplateLayout,
  sameTemplateLayoutSource,
} from '@/features/card-editor/server';
import { adDraftReference, validateAdDraftReference } from '@/features/card-editor/server';
import type { AdResult } from '@/features/planning/server';
import { schemaStep } from './schema';
import { moneyBudgetState, moneyBudgetRecords, reserveMoneyBudget } from '@/lib/ai/money-budget';
import { DatabaseSync } from 'node:sqlite';
import { PublicationQueue } from '@/features/publishing/server';
import { JobScheduler } from '@/features/publishing/server';
import { TeamStore } from '@/features/brands/server';
import { ClientStore, type AccessibleClient } from '@/features/brands/server';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import {
  validateDraft,
  type Draft,
  type Project,
  type BrandProfile,
} from '@/features/card-editor/server';

type ReviewRow = {
  id: string;
  project_id: string;
  owner_id: string;
  reviewer_id: string;
  version: number;
  current_version: number;
  snapshot: string;
  status: string;
  comment: string;
  created: string;
  decided: string | null;
  owner_email: string;
  reviewer_email: string;
};
type ProjectRow = { id: string; version: number; body: string; created: string; updated: string };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
function initializeJournal(db: DatabaseSync) {
  const limit = 5000,
    deadline = performance.now() + limit;
  db.exec('PRAGMA busy_timeout=5000');
  for (;;) {
    try {
      db.exec('PRAGMA journal_mode=WAL');
      break;
    } catch (e) {
      // A concurrent journal-mode upgrade can return SQLITE_BUSY without
      // invoking the busy handler. Repeat only this non-transactional PRAGMA,
      // within the same lock-wait budget; never replay a mutation or AI call.
      const remaining = Math.floor(deadline - performance.now());
      if (((e as { errcode?: number }).errcode ?? 0) % 256 !== 5 || remaining <= 0) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(25, remaining));
      db.exec('PRAGMA busy_timeout=' + Math.max(1, Math.floor(deadline - performance.now())));
    }
  }
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
}
export class CoraStore {
  private db: DatabaseSync;
  private writing = false;
  readonly publicationQueue: PublicationQueue;
  readonly scheduler: JobScheduler;
  readonly team: TeamStore;
  readonly clients: ClientStore;
  constructor(
    file: string,
    private readonly options?: { moneyBudgetPolicy: unknown }
  ) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    try {
      initializeJournal(this.db);
      schemaStep(this.db, 'core-v1', () =>
        this.db.exec(`
      CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), body TEXT NOT NULL, version INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS work_items(id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), kind TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS brands(id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id), body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, owner_id TEXT NOT NULL REFERENCES users(id), reviewer_id TEXT NOT NULL REFERENCES users(id), version INTEGER NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', comment TEXT NOT NULL DEFAULT '', created TEXT NOT NULL, decided TEXT, UNIQUE(project_id,version,reviewer_id));
      CREATE TABLE IF NOT EXISTS publication_drafts(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, review_id TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE, version INTEGER NOT NULL, account_label TEXT NOT NULL, scheduled_at TEXT NOT NULL, snapshot TEXT NOT NULL, status TEXT NOT NULL, created TEXT NOT NULL, UNIQUE(project_id,version,account_label,scheduled_at));
      CREATE TABLE IF NOT EXISTS revisions(project_id TEXT REFERENCES projects(id) ON DELETE CASCADE, version INTEGER, body TEXT NOT NULL, created TEXT NOT NULL, PRIMARY KEY(project_id,version));`)
      );
      this.publicationQueue = new PublicationQueue(this.db);
      this.scheduler = new JobScheduler(this.db);
      this.clients = new ClientStore(this.db);
      this.team = new TeamStore(this.db);
      schemaStep(this.db, 'work-items-client-v1', () => {
        if (
          !(this.db.prepare('PRAGMA table_info(work_items)').all() as { name: string }[]).some(
            c => c.name === 'client_id'
          )
        )
          this.db.exec('ALTER TABLE work_items ADD COLUMN client_id TEXT REFERENCES clients(id)');
        this.db.exec(
          'CREATE INDEX IF NOT EXISTS work_items_client ON work_items(user_id,client_id)'
        );
      });
    } catch (e) {
      this.db.close();
      throw e;
    }
  }
  signup(email: string, password: string) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(password, salt, 64).toString('hex');
    const id = randomUUID();
    try {
      this.db.prepare('INSERT INTO users VALUES (?,?,?,?)').run(id, email, salt, hash);
    } catch {
      throw new Error('이 이메일로 가입할 수 없습니다. 기존 계정으로 로그인해 주세요.');
    }
    return { id, email };
  }
  login(email: string, password: string) {
    const row = this.db.prepare('SELECT * FROM users WHERE email=?').get(email) as
      { id: string; email: string; salt: string; hash: string } | undefined;
    const actual = scryptSync(password, row?.salt ?? 'invalid-account', 64);
    if (!row || !timingSafeEqual(actual, Buffer.from(row.hash, 'hex')))
      throw new Error('이메일 또는 비밀번호를 확인해 주세요.');
    return { id: row.id, email: row.email };
  }
  createSession(userId: string) {
    const token = randomBytes(32).toString('hex');
    this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    this.db
      .prepare('INSERT INTO sessions VALUES (?,?,?)')
      .run(digest(token), userId, Date.now() + 7 * 86400000);
    return token;
  }
  user(token: string) {
    return this.db
      .prepare(
        'SELECT u.id,u.email FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?'
      )
      .get(digest(token), Date.now()) as { id: string; email: string } | undefined;
  }
  logout(token: string) {
    this.db.prepare('DELETE FROM sessions WHERE token=?').run(digest(token));
  }
  list(userId: string) {
    return (
      this.db
        .prepare(
          'SELECT id,version,created,updated,body FROM projects WHERE user_id=? ORDER BY updated DESC'
        )
        .all(userId) as ProjectRow[]
    ).map(r => {
      const b = JSON.parse(String(r.body)) as Draft;
      return {
        id: String(r.id),
        version: Number(r.version),
        clientId: b.clientId,
        brand: b.brief.brand,
        title: b.idea,
        count: b.slides.length,
        workStatus: b.workStatus ?? 'draft',
        updatedAt: String(r.updated),
      };
    });
  }
  get(userId: string, id: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id=? AND user_id=?').get(id, userId) as
      ProjectRow | undefined;
    return r
      ? {
          ...JSON.parse(String(r.body)),
          id: String(r.id),
          version: Number(r.version),
          createdAt: String(r.created),
          updatedAt: String(r.updated),
        }
      : null;
  }
  /** Owner of a project, or null. Used to resolve team editor access without widening get()/save(). */
  private projectOwner(id: string) {
    return (
      (
        this.db.prepare('SELECT user_id FROM projects WHERE id=?').get(id) as
          { user_id: string } | undefined
      )?.user_id ?? null
    );
  }
  /** Own project, or a teammate's project this user may edit (active editor, brand allowed). */
  getAccessible(
    userId: string,
    id: string
  ): (Project & { access: 'owner' | 'editor'; ownerEmail?: string }) | null {
    const own = this.get(userId, id);
    if (own) return { ...own, access: 'owner' };
    const owner = this.projectOwner(id);
    if (!owner) return null;
    const p = this.get(owner, id);
    if (!p || !this.mayEdit(userId, owner, p)) return null;
    const email = (
      this.db.prepare('SELECT email FROM users WHERE id=?').get(owner) as { email: string }
    ).email;
    return { ...p, access: 'editor', ownerEmail: email };
  }
  private mayEdit(userId: string, ownerId: string, p: Draft) {
    return p.clientId
      ? this.team.canEditClient(userId, ownerId, p.clientId)
      : this.team.canEdit(userId, ownerId, p.brief.brand);
  }
  private atomic<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    this.writing = true;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    } finally {
      this.writing = false;
    }
  }
  /** Check grants inside the same write transaction. An editor cannot reassign/unassign client identity. */
  saveAccessible(
    userId: string,
    body: Draft,
    id: string,
    version: number,
    authorized?: () => boolean
  ) {
    return this.atomic(() => {
      if (authorized && !authorized()) throw new Error('UNAUTHORIZED');
      const owner = this.projectOwner(id);
      if (!owner) return null;
      const p = this.get(owner, id);
      if (!p) return null;
      if (owner !== userId) {
        if (!this.mayEdit(userId, owner, p)) return null;
        if (body.clientId !== p.clientId) throw new Error('고객사 변경은 소유자만 할 수 있습니다.');
        if (!p.clientId && !this.team.canEdit(userId, owner, body.brief.brand))
          throw new Error('권한이 없는 브랜드로 옮길 수 없습니다.');
      }
      this.writeDraft(owner, body, id, version);
      if (authorized && !authorized()) throw new Error('UNAUTHORIZED');
      if (owner !== userId && !this.mayEdit(userId, owner, body)) throw new Error('NOT_FOUND');
      return this.getAccessible(userId, id);
    });
  }
  /** Shared creation stays in the client's owner workspace; a request cannot supply a new owner. */
  saveNewAccessible(userId: string, body: Draft, authorized?: () => boolean) {
    return this.atomic(() => {
      if (authorized && !authorized()) throw new Error('UNAUTHORIZED');
      const owner = body.clientId ? this.clients.owner(body.clientId) : userId;
      if (
        !owner ||
        (owner !== userId &&
          (!body.clientId || !this.team.canEditClient(userId, owner, body.clientId)))
      )
        throw new Error('NOT_FOUND');
      const p = this.writeDraft(owner, body)!;
      if (authorized && !authorized()) throw new Error('UNAUTHORIZED');
      if (
        owner !== userId &&
        (!body.clientId || !this.team.canEditClient(userId, owner, body.clientId))
      )
        throw new Error('NOT_FOUND');
      return this.getAccessible(userId, p.id)!;
    });
  }
  accessibleClient(userId: string, id: string): AccessibleClient | null {
    const owner = this.clients.owner(id);
    if (!owner) return null;
    if (owner !== userId && !this.team.canEditClient(userId, owner, id)) return null;
    const client = this.clients.get(owner, id);
    if (!client) return null;
    const email = (
      this.db.prepare('SELECT email FROM users WHERE id=?').get(owner) as { email: string }
    ).email;
    return {
      ...client,
      access: owner === userId ? 'owner' : 'editor',
      ...(owner === userId ? {} : { ownerEmail: email }),
    };
  }
  /** Synchronous only: resolve current grant while holding the same write lock as the mutation.
   * Never hold this transaction across a network/LLM await. Missing scope means own legacy rows only. */
  withClientAccess<T>(
    actorId: string,
    clientId: string | null,
    fn: (
      ownerId: string,
      saveDraft: (draft: Draft) => Project,
      updateDraft: (id: string, draft: Draft, version: number) => Project
    ) => T
  ): T {
    return this.atomic(() => {
      const c = clientId ? this.accessibleClient(actorId, clientId) : null;
      if (clientId && !c) throw new Error('NOT_FOUND');
      const owner = c ? this.clients.owner(c.id)! : actorId;
      let active = true;
      let result: T;
      try {
        result = fn(
          owner,
          draft => {
            if (!active) throw new Error('EXPIRED_TRANSACTION');
            if ((draft.clientId ?? null) !== clientId) throw new Error('NOT_FOUND');
            return this.writeDraft(owner, validateDraft(draft))!;
          },
          (id, draft, version) => {
            if (!active) throw new Error('EXPIRED_TRANSACTION');
            const old = this.get(owner, id);
            if (
              !old ||
              (old.clientId ?? null) !== clientId ||
              (draft.clientId ?? null) !== clientId
            )
              throw new Error('NOT_FOUND');
            return this.writeDraft(owner, validateDraft(draft), id, version)!;
          }
        );
      } finally {
        active = false;
      }
      if (result && typeof (result as { then?: unknown }).then === 'function')
        throw new Error('ASYNC_TRANSACTION');
      if (clientId && !this.accessibleClient(actorId, clientId)) throw new Error('NOT_FOUND');
      return result;
    });
  }
  scopedItems(ownerId: string, clientId: string | null) {
    return (
      this.db
        .prepare(
          'SELECT id FROM work_items WHERE user_id=? AND client_id IS ? ORDER BY rowid DESC LIMIT 500'
        )
        .all(ownerId, clientId) as { id: string }[]
    ).map(r => ({ ...this.item(ownerId, r.id)!, clientId }));
  }
  scopedItem(ownerId: string, id: string, clientId: string | null) {
    return this.db
      .prepare('SELECT 1 FROM work_items WHERE user_id=? AND id=? AND client_id IS ?')
      .get(ownerId, id, clientId)
      ? { ...this.item(ownerId, id)!, clientId }
      : null;
  }
  addScopedItem(
    ownerId: string,
    clientId: string | null,
    kind: string,
    title: string,
    data: Record<string, unknown>,
    now = Date.now()
  ) {
    if (clientId && !this.clients.get(ownerId, clientId)) throw new Error('NOT_FOUND');
    const id = randomUUID(),
      createdAt = new Date(now).toISOString();
    this.db
      .prepare(
        'INSERT INTO work_items(id,user_id,kind,title,data,created,client_id) VALUES (?,?,?,?,?,?,?)'
      )
      .run(id, ownerId, kind, title, JSON.stringify(data), createdAt, clientId);
    return { id, kind, title, data, createdAt, clientId };
  }
  accessibleClients(userId: string): AccessibleClient[] {
    const own = this.clients.list(userId).map(c => ({ ...c, access: 'owner' as const }));
    const shared = this.team
      .editorGrants(userId)
      .flatMap(g =>
        g.scope === 'clients'
          ? g.clientIds
              .map(id => this.accessibleClient(userId, id))
              .filter((c): c is AccessibleClient => !!c)
          : []
      );
    return [...own, ...shared];
  }
  sharedProjects(userId: string) {
    return this.team.editorGrants(userId).flatMap(g => {
      const email = (
        this.db.prepare('SELECT email FROM users WHERE id=?').get(g.ownerId) as { email: string }
      ).email;
      return this.list(g.ownerId)
        .filter(p =>
          p.clientId
            ? g.scope === 'clients' && g.clientIds.includes(p.clientId)
            : g.scope === 'legacy' && (g.brands.length === 0 || g.brands.includes(p.brand))
        )
        .map(p => ({ ...p, access: 'editor' as const, ownerEmail: email }));
    });
  }
  save(userId: string, body: Draft, id?: string, version?: number): Project | null {
    return this.atomic(() => this.writeDraft(userId, body, id, version));
  }
  /** Caller must hold a write transaction, and already have resolved owner/grants. */
  private writeDraft(userId: string, body: Draft, id?: string, version?: number): Project | null {
    const time = new Date().toISOString();
    const previous = id ? this.get(userId, id) : null;
    if (previous && previous.clientId !== body.clientId)
      body = {
        ...body,
        brandRules: undefined,
        adBriefReference: undefined,
        templateLayout: undefined,
      };
    if (body.clientId && !this.clients.get(userId, body.clientId))
      throw new Error('고객사를 찾을 수 없습니다.');
    // Persist canonical historical rules, never a caller-forged evidence/confirmation snapshot.
    if (body.clientId) {
      if (body.brandRules && body.brandRules.clientId !== body.clientId)
        throw new Error('브랜드 규칙과 고객사 ID가 다릅니다.');
      body = {
        ...body,
        brandRules: this.clients.rules(userId, body.clientId, body.brandRules?.version),
      };
    } else if (body.brandRules) throw new Error('브랜드 규칙과 고객사 ID가 다릅니다.');
    if (body.adBriefReference !== undefined) {
      const ref = validateAdDraftReference(
        body.adBriefReference,
        body.clientId,
        body.brandRules?.version
      );
      // Existing table only: saving a reference never initializes advertising modules or DDL.
      if (
        !this.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ad_creatives'")
          .get()
      )
        throw new Error('광고 결과를 찾을 수 없습니다.');
      const row = this.db
        .prepare('SELECT body FROM ad_creatives WHERE id=? AND user_id=? AND client_id=?')
        .get(ref.adId, userId, ref.clientId) as { body: string } | undefined;
      if (!row) throw new Error('광고 결과를 찾을 수 없습니다.');
      const result = JSON.parse(row.body) as AdResult;
      if (
        result.id !== ref.adId ||
        JSON.stringify(adDraftReference(result, ref.conceptIndex)) !== JSON.stringify(ref)
      )
        throw new Error('저장된 광고 결과와 브리프 참조가 다릅니다.');
      body = { ...body, adBriefReference: ref };
    }
    if (body.templateLayout !== undefined) {
      const ref = checkedTemplateLayout(body.templateLayout, body);
      // Existing historical project keeps its captured rules; new bindings must match a currently owned template.
      if (!previous?.templateLayout || !sameTemplateLayoutSource(previous.templateLayout, ref)) {
        if (
          !this.db
            .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='library_templates'")
            .get()
        )
          throw new Error('템플릿을 찾을 수 없습니다.');
        const t = this.db
          .prepare(
            'SELECT id,version,design,styles FROM library_templates WHERE id=? AND user_id=? AND client_id IS ?'
          )
          .get(ref.templateId, userId, body.clientId ?? null) as
          { id: string; version: number; design: string; styles: string } | undefined;
        if (!t) throw new Error('템플릿을 찾을 수 없습니다.');
        const canonical = captureTemplateLayout(
          { ...t, design: JSON.parse(t.design), styles: JSON.parse(t.styles) },
          ref.mode,
          body.clientId
        );
        if (!sameTemplateLayoutSource(canonical, ref))
          throw new Error(
            '템플릿 버전·설정이 바뀌었습니다. 저장 템플릿을 다시 명시 선택해 주세요.'
          );
      }
      body = { ...body, templateLayout: ref };
    }
    let encoded = JSON.stringify(body);
    if (id) {
      const current = this.get(userId, id);
      if (!current) return null;
      if (current.version !== version) throw new Error('CONFLICT');
      if (
        current.workStatus === 'ready' &&
        JSON.stringify([
          current.clientId,
          current.brief,
          current.slides,
          current.caption,
          current.design,
          current.brandRules,
          current.backgroundAudio,
          current.adBriefReference,
          current.templateLayout,
        ]) !==
          JSON.stringify([
            body.clientId,
            body.brief,
            body.slides,
            body.caption,
            body.design,
            body.brandRules,
            body.backgroundAudio,
            body.adBriefReference,
            body.templateLayout,
          ])
      ) {
        body = { ...body, workStatus: 'draft' };
        encoded = JSON.stringify(body);
      }
      this.db
        .prepare('UPDATE projects SET body=?,version=version+1,updated=? WHERE id=? AND user_id=?')
        .run(encoded, time, id, userId);
    } else {
      id = randomUUID();
      this.db
        .prepare('INSERT INTO projects VALUES (?,?,?,?,?,?)')
        .run(id, userId, encoded, 1, time, time);
    }
    const result = this.get(userId, id)!;
    this.db
      .prepare('INSERT INTO revisions VALUES (?,?,?,?)')
      .run(id, result.version, encoded, time);
    return result;
  }
  items(userId: string): {
    id: string;
    kind: string;
    title: string;
    data: Record<string, unknown>;
    createdAt: string;
  }[] {
    return (
      this.db
        .prepare('SELECT * FROM work_items WHERE user_id=? ORDER BY rowid DESC LIMIT 500')
        .all(userId) as { id: string; kind: string; title: string; data: string; created: string }[]
    ).map(r => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      data: JSON.parse(r.data),
      createdAt: r.created,
    }));
  }
  addItem(userId: string, kind: string, title: string, data: Record<string, unknown>) {
    const raw = this.moneyBudgetPolicy();
    if (kind === 'run' && raw !== undefined && raw !== null && raw !== '')
      return this.reserveGeneration(userId, null, title, data);
    const id = randomUUID(),
      createdAt = new Date().toISOString();
    this.db
      .prepare('INSERT INTO work_items(id,user_id,kind,title,data,created) VALUES (?,?,?,?,?,?)')
      .run(id, userId, kind, title, JSON.stringify(data), createdAt);
    return { id, kind, title, data, createdAt };
  }
  updateItem(userId: string, id: string, data: Record<string, unknown>) {
    const old = this.item(userId, id);
    if (old?.kind === 'run') {
      const { moneyReservation: ignored, ...rest } = data;
      void ignored;
      data = {
        ...rest,
        ...(old.data.moneyReservation === undefined
          ? {}
          : { moneyReservation: old.data.moneyReservation }),
      };
    }
    this.db
      .prepare('UPDATE work_items SET data=? WHERE id=? AND user_id=?')
      .run(JSON.stringify(data), id, userId);
  }
  item(userId: string, id: string) {
    const r = this.db
      .prepare('SELECT * FROM work_items WHERE id=? AND user_id=?')
      .get(id, userId) as
      { id: string; kind: string; title: string; data: string; created: string } | undefined;
    return r
      ? { id: r.id, kind: r.kind, title: r.title, data: JSON.parse(r.data), createdAt: r.created }
      : null;
  }
  editItemText(userId: string, id: string, expectedText: string, text: string) {
    if (
      typeof expectedText !== 'string' ||
      typeof text !== 'string' ||
      !text.trim() ||
      text.length > 50000 ||
      expectedText.length > 50000
    )
      throw new Error('본문은 1~50,000자입니다.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const item = this.item(userId, id);
      if (!item || !['blog', 'script', 'material'].includes(item.kind))
        throw new Error('NOT_FOUND');
      if (typeof item.data.text !== 'string') throw new Error('편집할 본문이 없습니다.');
      if (item.data.text !== expectedText) throw new Error('CONFLICT');
      this.updateItem(userId, id, {
        ...item.data,
        text,
        editedAt: new Date().toISOString(),
        humanEdited: true,
      });
      const result = this.item(userId, id)!;
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Atomic status change on a work item: only when kind and current status match, else NOT_FOUND / CONFLICT. `check` may veto with its own error. */
  transitionItem(
    userId: string,
    id: string,
    kind: string,
    from: string[],
    patch: Record<string, unknown>,
    check?: (data: Record<string, unknown>) => void
  ) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const item = this.item(userId, id);
      if (!item || item.kind !== kind) throw new Error('NOT_FOUND');
      if (!from.includes(String(item.data.status))) throw new Error('CONFLICT');
      check?.(item.data);
      this.updateItem(userId, id, { ...item.data, ...patch });
      const r = this.item(userId, id)!;
      this.db.exec('COMMIT');
      return r;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  /** Ordinary asset deletion must not erase spent/unknown call reservations. */
  removeItem(userId: string, id: string) {
    return this.atomic(() => {
      const item = this.item(userId, id);
      if (item?.kind === 'run') throw new Error('RUN_RECORD_PROTECTED');
      return (
        this.db.prepare('DELETE FROM work_items WHERE id=? AND user_id=?').run(id, userId).changes >
        0
      );
    });
  }
  /** Reserve under the same SQLite write lock as the quota check, before any provider await.
   * Existing client claims reuse their transaction so run/claim rollback remains indivisible. */
  /** uncounted: 하루 AI 횟수 한도에 넣지 않는 요청(영상 AI 검수·AI로 수정, 유비 요청 2026-10-23). 원화 비용 한도와 사용 기록은 그대로 거친다. */
  reserveGeneration(
    ownerId: string,
    clientId: string | null,
    title: string,
    data: Record<string, unknown>,
    now = Date.now(),
    opts: { uncounted?: boolean } = {}
  ) {
    const reserve = () => {
      if (clientId && !this.clients.get(ownerId, clientId)) throw new Error('NOT_FOUND');
      if (!opts.uncounted && this.generationCount(ownerId, now) >= dailyGenerationLimit())
        throw new Error('CALL_LIMIT');
      const moneyReservation = reserveMoneyBudget(this.db, ownerId, this.moneyBudgetPolicy(), now);
      const { moneyReservation: ignored, ...rest } = data;
      void ignored;
      return this.addScopedItem(
        ownerId,
        clientId,
        'run',
        title,
        {
          ...rest,
          ...(opts.uncounted ? { uncounted: true } : {}),
          ...(moneyReservation ? { moneyReservation } : {}),
        },
        now
      );
    };
    return this.writing ? reserve() : this.withClientAccess(ownerId, clientId, reserve);
  }
  private moneyBudgetPolicy() {
    return this.options ? this.options.moneyBudgetPolicy : process.env.CORA_AI_BUDGET_POLICY;
  }
  moneyBudget(userId: string, now = Date.now()) {
    return moneyBudgetState(this.db, userId, this.moneyBudgetPolicy(), now);
  }
  moneyBudgetRecords(
    userId: string,
    input: { period?: string; before?: string } = {},
    now = Date.now()
  ) {
    return moneyBudgetRecords(this.db, userId, input, now);
  }
  generationCount(userId: string, now = Date.now()) {
    return Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) as n FROM work_items WHERE user_id=? AND kind='run' AND created>=? AND (CASE WHEN json_valid(data) THEN COALESCE(json_extract(data,'$.uncounted'),0) ELSE 0 END)=0"
          )
          .get(userId, new Date(now - 86400000).toISOString()) as { n: number }
      ).n
    );
  }
  generationWindow(userId: string, now = Date.now()) {
    const used = this.generationCount(userId, now),
      limit = dailyGenerationLimit(),
      row =
        used >= limit
          ? (this.db
              .prepare(
                "SELECT created FROM work_items WHERE user_id=? AND kind='run' AND created>=? AND (CASE WHEN json_valid(data) THEN COALESCE(json_extract(data,'$.uncounted'),0) ELSE 0 END)=0 ORDER BY created ASC,rowid ASC LIMIT 1 OFFSET ?"
              )
              .get(userId, new Date(now - 86400000).toISOString(), used - limit) as
              { created: string } | undefined)
          : undefined;
    return {
      used,
      limit,
      remaining: Math.max(0, limit - used),
      nextSlotAt: row ? new Date(Date.parse(row.created) + 86400001).toISOString() : null,
    };
  }
  brands(userId: string): BrandProfile[] {
    return (
      this.db
        .prepare('SELECT id,body FROM brands WHERE user_id=? ORDER BY rowid DESC')
        .all(userId) as { id: string; body: string }[]
    ).map(r => ({ ...JSON.parse(String(r.body)), id: String(r.id) }));
  }
  saveBrand(userId: string, body: Omit<BrandProfile, 'id'>): BrandProfile {
    const id = randomUUID();
    this.db.prepare('INSERT INTO brands VALUES (?,?,?)').run(id, userId, JSON.stringify(body));
    return { ...body, id };
  }
  delete(userId: string, id: string, version: number): boolean {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const p = this.get(userId, id);
      if (!p) {
        this.db.exec('ROLLBACK');
        return false;
      }
      if (p.version !== version) throw new Error('CONFLICT');
      this.db.prepare('DELETE FROM projects WHERE id=? AND user_id=?').run(id, userId);
      this.db.exec('COMMIT');
      return true;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  requestReview(ownerId: string, projectId: string, version: number, email: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const project = this.get(ownerId, projectId);
      if (!project) throw new Error('NOT_FOUND');
      if (project.version !== version) throw new Error('CONFLICT');
      const reviewer = this.db
        .prepare('SELECT id FROM users WHERE email=?')
        .get(email.trim().toLowerCase()) as { id: string } | undefined;
      if (!reviewer || reviewer.id === ownerId)
        throw new Error('이미 가입한 다른 검토자의 이메일이 필요합니다.');
      if (project.clientId && !this.team.canReviewClient(reviewer.id, ownerId, project.clientId))
        throw new Error('이 고객사의 초대를 수락한 검토자를 선택해 주세요.');
      const existing = this.db
        .prepare('SELECT id FROM reviews WHERE project_id=? AND version=? AND reviewer_id=?')
        .get(projectId, version, reviewer.id) as { id: string } | undefined;
      if (existing) {
        const prior = this.review(ownerId, existing.id);
        if (prior?.status === 'cancelled')
          throw new Error('공유를 회수한 버전입니다. 새 버전을 저장한 뒤 다시 요청하세요.');
        this.db.exec('COMMIT');
        return prior;
      }
      const id = randomUUID();
      this.db
        .prepare(
          'INSERT INTO reviews(id,project_id,owner_id,reviewer_id,version,snapshot,created) VALUES (?,?,?,?,?,?,?)'
        )
        .run(
          id,
          projectId,
          ownerId,
          reviewer.id,
          version,
          JSON.stringify(project),
          new Date().toISOString()
        );
      this.db.exec('COMMIT');
      return this.review(ownerId, id);
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  reviews(userId: string) {
    const rows = this.db
      .prepare(
        `SELECT r.id,r.project_id,r.owner_id,r.reviewer_id,r.version,r.status,r.comment,r.created,r.decided,json_extract(r.snapshot,'$.clientId') as client_id,json_extract(r.snapshot,'$.brief.brand') as brand,json_extract(r.snapshot,'$.idea') as title,p.version as current_version,o.email as owner_email,u.email as reviewer_email FROM reviews r JOIN projects p ON p.id=r.project_id JOIN users o ON o.id=r.owner_id JOIN users u ON u.id=r.reviewer_id WHERE r.owner_id=? OR (r.reviewer_id=? AND r.status!='cancelled') ORDER BY r.created DESC LIMIT 200`
      )
      .all(userId, userId) as (Omit<ReviewRow, 'snapshot'> & { client_id: string | null })[];
    return rows
      .filter(
        r =>
          r.owner_id === userId ||
          !r.client_id ||
          this.team.canReviewClient(userId, r.owner_id, r.client_id)
      )
      .map(r => ({
        ...r,
        effectiveStatus:
          r.status === 'cancelled'
            ? 'cancelled'
            : r.version !== r.current_version
              ? 'stale'
              : r.status,
      }));
  }
  review(userId: string, id: string) {
    const row = this.db
      .prepare(
        `SELECT r.*,p.version as current_version,o.email as owner_email,u.email as reviewer_email FROM reviews r JOIN projects p ON p.id=r.project_id JOIN users o ON o.id=r.owner_id JOIN users u ON u.id=r.reviewer_id WHERE r.id=? AND (r.owner_id=? OR (r.reviewer_id=? AND r.status!='cancelled'))`
      )
      .get(id, userId, userId) as ReviewRow | undefined;
    if (!row) return null;
    const snapshot = JSON.parse(String(row.snapshot)) as Project;
    if (
      row.owner_id !== userId &&
      snapshot.clientId &&
      !this.team.canReviewClient(userId, row.owner_id, snapshot.clientId)
    )
      return null;
    return {
      ...row,
      snapshot,
      effectiveStatus:
        row.status === 'cancelled'
          ? 'cancelled'
          : row.version !== row.current_version
            ? 'stale'
            : row.status,
    };
  }
  decideReview(userId: string, id: string, status: string, comment: string, clientId?: string) {
    if (
      !['approved', 'changes_requested'].includes(status) ||
      typeof comment !== 'string' ||
      comment.length > 3000
    )
      throw new Error('검토 결과 형식을 확인해 주세요.');
    if (status === 'changes_requested' && !comment.trim())
      throw new Error('수정할 내용을 적어 주세요.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = this.review(userId, id);
      if (
        !r ||
        r.reviewer_id !== userId ||
        (clientId !== undefined && r.snapshot.clientId !== clientId)
      )
        throw new Error('NOT_FOUND');
      if (r.status !== 'pending' || r.effectiveStatus === 'stale') throw new Error('CONFLICT');
      this.db
        .prepare('UPDATE reviews SET status=?,comment=?,decided=? WHERE id=?')
        .run(status, comment.trim(), new Date().toISOString(), id);
      this.db.exec('COMMIT');
      return this.review(userId, id);
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  cancelReview(userId: string, id: string, clientId?: string) {
    return (
      this.db
        .prepare(
          "UPDATE reviews SET status='cancelled' WHERE id=? AND owner_id=? AND status!='cancelled' AND (? IS NULL OR json_extract(snapshot,'$.clientId')=?)"
        )
        .run(id, userId, clientId ?? null, clientId ?? null).changes > 0
    );
  }
  preparePublication(userId: string, reviewId: string, accountLabel: string, scheduledAt: string) {
    if (
      typeof accountLabel !== 'string' ||
      !accountLabel.trim() ||
      accountLabel.length > 100 ||
      typeof scheduledAt !== 'string'
    )
      throw new Error('게시 대상과 시각을 확인해 주세요.');
    let when = '';
    if (scheduledAt) {
      if (
        !/(Z|[+-]\d{2}:\d{2})$/.test(scheduledAt) ||
        !Number.isFinite(Date.parse(scheduledAt)) ||
        Date.parse(scheduledAt) <= Date.now()
      )
        throw new Error('시간대가 있는 미래 시각이 필요합니다.');
      when = new Date(scheduledAt).toISOString();
    }
    const account = accountLabel.trim().toLowerCase();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const r = this.review(userId, reviewId);
      if (!r || r.owner_id !== userId) throw new Error('NOT_FOUND');
      if (r.effectiveStatus !== 'approved')
        throw new Error('현재 저장 버전에 대한 다른 검토자의 승인이 필요합니다.');
      const prior = this.db
        .prepare(
          'SELECT id,status FROM publication_drafts WHERE project_id=? AND version=? AND account_label=? AND scheduled_at=?'
        )
        .get(r.project_id, r.version, account, when) as { id: string; status: string } | undefined;
      if (prior) {
        if (prior.status === 'cancelled')
          throw new Error('취소한 준비 작업입니다. 새 버전으로 준비하세요.');
        this.db.exec('COMMIT');
        return this.publications(userId, prior.id)[0]!;
      }
      const id = randomUUID();
      this.db
        .prepare('INSERT INTO publication_drafts VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(
          id,
          userId,
          r.project_id,
          reviewId,
          r.version,
          account,
          when,
          JSON.stringify(r.snapshot),
          'awaiting_connection',
          new Date().toISOString()
        );
      this.db.exec('COMMIT');
      return this.publications(userId, id)[0]!;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  publications(userId: string, id = '') {
    type Row = {
      id: string;
      project_id: string;
      review_id: string;
      version: number;
      current_version: number;
      account_label: string;
      scheduled_at: string;
      snapshot: string;
      status: string;
      review_status: string;
      created: string;
    };
    const rows = this.db
      .prepare(
        "SELECT d.*,p.version as current_version,r.status as review_status FROM publication_drafts d JOIN projects p ON p.id=d.project_id JOIN reviews r ON r.id=d.review_id WHERE d.user_id=? AND (?='' OR d.id=?) ORDER BY d.created DESC LIMIT 50"
      )
      .all(userId, id, id) as Row[];
    return rows.map(r => ({
      id: r.id,
      projectId: r.project_id,
      reviewId: r.review_id,
      version: r.version,
      currentVersion: r.current_version,
      accountLabel: r.account_label,
      scheduledAt: r.scheduled_at,
      status: r.status,
      effectiveStatus:
        r.status === 'cancelled'
          ? 'cancelled'
          : r.version !== r.current_version || r.review_status !== 'approved'
            ? 'needs_review'
            : r.status,
      title: (JSON.parse(r.snapshot) as Project).idea,
      brand: (JSON.parse(r.snapshot) as Project).brief.brand,
      caption: (JSON.parse(r.snapshot) as Project).caption,
      createdAt: r.created,
    }));
  }
  cancelPublication(userId: string, id: string) {
    return (
      this.db
        .prepare(
          "UPDATE publication_drafts SET status='cancelled' WHERE id=? AND user_id=? AND status='awaiting_connection'"
        )
        .run(id, userId).changes > 0
    );
  }
  private modules = new Map<string, unknown>();
  /** Feature modules own their tables: store().module('name', db => new Feature(db)) creates once per connection. */
  module<T>(name: string, factory: (db: DatabaseSync) => T): T {
    if (!this.modules.has(name)) this.modules.set(name, factory(this.db));
    return this.modules.get(name) as T;
  }
  /** User id for an existing account email, or null. For feature modules that address other accounts. */
  userIdByEmail(email: string) {
    return (
      (
        this.db
          .prepare('SELECT id FROM users WHERE email=?')
          .get(String(email).trim().toLowerCase()) as { id: string } | undefined
      )?.id ?? null
    );
  }
  close() {
    this.db.close();
  }
}
const globalStore = globalThis as typeof globalThis & { coraStore?: CoraStore };
export function store() {
  return (globalStore.coraStore ??= new CoraStore(
    path.join(
      process.env.CORA_DATA_DIR || path.join(process.cwd(), 'data', 'cora'),
      'studio.sqlite'
    )
  ));
}
