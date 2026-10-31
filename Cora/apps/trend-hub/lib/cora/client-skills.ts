import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { store, type CoraStore } from './store';

export type SkillFields = {
  name: string;
  procedure: string;
  template: string;
  prohibited: string;
  checklist: string;
  enabled: boolean;
};
export type ClientSkill = SkillFields & {
  id: string;
  clientId: string;
  version: number;
  changedBy: string;
  changedAt: string;
};
export type ClientSkillUse = {
  id: string;
  clientId: string;
  projectId: string;
  projectVersion: number;
  skillId: string;
  skillVersion: number;
  skill: ClientSkill;
  requestedBy: string;
  createdAt: string;
};
const uuid = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v))
    throw new Error('ID를 확인해 주세요.');
  return v;
};
const version = (v: unknown) => {
  if (!Number.isSafeInteger(v) || Number(v) < 1) throw new Error('버전을 확인해 주세요.');
  return Number(v);
};
export function validateSkillFields(value: unknown): SkillFields {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('스킬 내용을 확인해 주세요.');
  const v = value as Record<string, unknown>,
    text = (key: string, max: number, required = false) => {
      const x = v[key] ?? '';
      if (typeof x !== 'string' || x.length > max || (required && !x.trim()))
        throw new Error('스킬 이름·절차·검수 기준과 입력 길이를 확인해 주세요.');
      return key === 'name' ? x.trim() : x;
    };
  if (v.enabled !== undefined && typeof v.enabled !== 'boolean')
    throw new Error('사용 설정을 확인해 주세요.');
  return {
    name: text('name', 80, true),
    procedure: text('procedure', 2000, true),
    template: text('template', 2000),
    prohibited: text('prohibited', 2000),
    checklist: text('checklist', 2000, true),
    enabled: v.enabled !== false,
  };
}
/** User-authored instructions for manual review, never executable code, a paid call, or approval. */
export class ClientSkills {
  constructor(
    private s: CoraStore,
    private db: DatabaseSync
  ) {}
  private exists(table: string) {
    return !!this.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?")
      .get(table);
  }
  private ensureWrite() {
    // Called only within the current authorized write transaction. Empty reads never create schema.
    this.db.exec(`CREATE TABLE IF NOT EXISTS client_skill_versions(
   id TEXT NOT NULL,version INTEGER NOT NULL,user_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
   body TEXT NOT NULL,created TEXT NOT NULL,PRIMARY KEY(id,version));
   CREATE INDEX IF NOT EXISTS client_skill_scope ON client_skill_versions(user_id,client_id,id,version);
   CREATE TABLE IF NOT EXISTS client_skill_uses(
   id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
   project_id TEXT NOT NULL,project_version INTEGER NOT NULL,skill_id TEXT NOT NULL,skill_version INTEGER NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL,
   FOREIGN KEY(skill_id,skill_version) REFERENCES client_skill_versions(id,version));
   CREATE INDEX IF NOT EXISTS client_skill_use_scope ON client_skill_uses(user_id,client_id,id);`);
  }
  private read(owner: string, client: string, id: string, v?: number): ClientSkill | null {
    if (!this.exists('client_skill_versions')) return null;
    const row = (
      v === undefined
        ? this.db
            .prepare(
              'SELECT body FROM client_skill_versions WHERE user_id=? AND client_id=? AND id=? ORDER BY version DESC LIMIT 1'
            )
            .get(owner, client, id)
        : this.db
            .prepare(
              'SELECT body FROM client_skill_versions WHERE user_id=? AND client_id=? AND id=? AND version=?'
            )
            .get(owner, client, id, v)
    ) as { body: string } | undefined;
    return row ? (JSON.parse(row.body) as ClientSkill) : null;
  }
  list(actor: string, clientId: string) {
    const client = uuid(clientId);
    return this.s.withClientAccess(actor, client, owner => {
      if (!this.exists('client_skill_versions')) return [];
      return (
        this.db
          .prepare(
            'SELECT v.body FROM client_skill_versions v WHERE v.user_id=? AND v.client_id=? AND NOT EXISTS(SELECT 1 FROM client_skill_versions n WHERE n.id=v.id AND n.version>v.version) ORDER BY v.created DESC,v.id'
          )
          .all(owner, client) as { body: string }[]
      ).map(r => JSON.parse(r.body) as ClientSkill);
    });
  }
  get(actor: string, clientId: string, id: string, v?: number) {
    const client = uuid(clientId),
      key = uuid(id);
    if (v !== undefined) version(v);
    return this.s.withClientAccess(actor, client, owner => {
      const latest = this.read(owner, client, key);
      if (!latest) throw new Error('NOT_FOUND');
      const skill = v === undefined ? latest : this.read(owner, client, key, v);
      if (!skill) throw new Error('NOT_FOUND');
      return { skill, currentVersion: latest.version, current: skill.version === latest.version };
    });
  }
  save(actor: string, clientId: string, fields: unknown, id?: string, expectedVersion?: number) {
    const client = uuid(clientId),
      input = validateSkillFields(fields),
      key = id === undefined ? randomUUID() : uuid(id);
    if (id !== undefined) version(expectedVersion);
    else if (expectedVersion !== undefined)
      throw new Error('새 스킬에는 이전 버전을 지정하지 않습니다.');
    return this.s.withClientAccess(actor, client, owner => {
      if (owner !== actor) throw new Error('NOT_FOUND'); // shared procedures follow owner-confirmed brand rule editing.
      const latest = this.read(owner, client, key);
      if (id !== undefined && !latest) throw new Error('NOT_FOUND');
      if (latest && latest.version !== expectedVersion) throw new Error('CONFLICT');
      if (latest && latest.version >= 100)
        throw new Error('스킬당 저장 버전은 100개까지입니다. 새 스킬로 검토해 주세요.');
      if (!latest && this.exists('client_skill_versions')) {
        const n = this.db
          .prepare(
            'SELECT COUNT(DISTINCT id) n FROM client_skill_versions WHERE user_id=? AND client_id=?'
          )
          .get(owner, client) as { n: number };
        if (n.n >= 30) throw new Error('고객사당 스킬은 30개까지입니다.');
      }
      const saved: ClientSkill = {
        ...input,
        id: key,
        clientId: client,
        version: (latest?.version ?? 0) + 1,
        changedBy: actor,
        changedAt: new Date().toISOString(),
      };
      this.ensureWrite();
      this.db
        .prepare('INSERT INTO client_skill_versions VALUES(?,?,?,?,?,?)')
        .run(key, saved.version, owner, client, JSON.stringify(saved), saved.changedAt);
      return saved;
    });
  }
  /** Explicitly bind one current skill to the exact saved work version. Does not modify or execute the work. */
  prepareUse(
    actor: string,
    clientId: string,
    id: string,
    expectedVersion: number,
    projectId: string,
    projectVersion: number
  ) {
    const client = uuid(clientId),
      key = uuid(id),
      project = uuid(projectId);
    version(expectedVersion);
    version(projectVersion);
    return this.s.withClientAccess(actor, client, owner => {
      const skill = this.read(owner, client, key);
      if (!skill) throw new Error('NOT_FOUND');
      if (skill.version !== expectedVersion || !skill.enabled) throw new Error('CONFLICT');
      const work = this.s.get(owner, project);
      if (!work || work.clientId !== client) throw new Error('NOT_FOUND');
      if (work.version !== projectVersion) throw new Error('CONFLICT');
      const use: ClientSkillUse = {
        id: randomUUID(),
        clientId: client,
        projectId: project,
        projectVersion,
        skillId: key,
        skillVersion: skill.version,
        skill,
        requestedBy: actor,
        createdAt: new Date().toISOString(),
      };
      this.ensureWrite();
      this.db
        .prepare('INSERT INTO client_skill_uses VALUES(?,?,?,?,?,?,?,?,?)')
        .run(
          use.id,
          owner,
          client,
          project,
          projectVersion,
          key,
          skill.version,
          JSON.stringify(use),
          use.createdAt
        );
      return use;
    });
  }
  use(actor: string, clientId: string, useId: string) {
    const client = uuid(clientId),
      key = uuid(useId);
    return this.s.withClientAccess(actor, client, owner => {
      const row = this.exists('client_skill_uses')
        ? (this.db
            .prepare('SELECT body FROM client_skill_uses WHERE user_id=? AND client_id=? AND id=?')
            .get(owner, client, key) as { body: string } | undefined)
        : undefined;
      if (!row) throw new Error('NOT_FOUND');
      const use = JSON.parse(row.body) as ClientSkillUse,
        latest = this.read(owner, client, use.skillId),
        work = this.s.get(owner, use.projectId);
      return {
        use,
        skillCurrent: !!latest && latest.enabled && latest.version === use.skillVersion,
        projectCurrent: !!work && work.clientId === client && work.version === use.projectVersion,
      };
    });
  }
}
export const clientSkills = (s: CoraStore = store()) =>
  s.module('client-skills', db => new ClientSkills(s, db));
