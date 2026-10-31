import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { validateSourceOrigin, webUrl, type SourceOrigin } from '@/features/planning/server';
import { validDay } from '@/features/planning/server';
import { sourceUrl } from '@/features/planning/server';

type Kind = 'knowledge' | 'weekly';
export type MaterialAsset = {
  kind: Kind;
  id: string;
  title: string;
  status: 'available' | 'unavailable';
  profileVersion: number | null;
  updatedAt: string | null;
  url: string | null;
  origin: SourceOrigin | null;
  enabled: boolean | null;
  truncated: boolean | null;
  publishedOn: string | null;
  textBytes: number | null;
  textSha256: string | null;
  snapshotHash: string | null;
};
type Entry = { metadata: MaterialAsset; text?: string };
const policy = {
  originalUploadRecovered: false,
  includesStoredTextOnly: true,
  externalFetch: false,
  approvalVerified: false,
  factualityVerified: false,
};
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
function id(v: unknown) {
  if (typeof v !== 'string' || !v.trim() || v.length > 80 || /[\u0000-\u001f]/u.test(v))
    throw new Error('INVALID_EXPORT');
  return v;
}
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('MATERIAL_INVALID');
  return v;
}
function iso(v: unknown) {
  if (
    typeof v !== 'string' ||
    v.length > 40 ||
    !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v) ||
    !Number.isFinite(Date.parse(v))
  )
    throw new Error('MATERIAL_INVALID');
  return v;
}
const exists = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
function unavailable(kind: Kind, key: string): Entry {
  return {
    metadata: {
      kind,
      id: key,
      title: '저장 자료 확인 필요',
      status: 'unavailable',
      profileVersion: null,
      updatedAt: null,
      url: null,
      origin: null,
      enabled: null,
      truncated: null,
      publishedOn: null,
      textBytes: null,
      textSha256: null,
      snapshotHash: null,
    },
  };
}
function entry(
  kind: Kind,
  key: string,
  value: unknown,
  version: number | null,
  updated: string
): Entry {
  if (!record(value) || value.id !== key) throw new Error('MATERIAL_INVALID');
  const body = text(value.text, kind === 'knowledge' ? 6000 : 20000),
    title = text(value.title, kind === 'knowledge' ? 160 : 200);
  const url = kind === 'knowledge' ? webUrl(value.url) : sourceUrl(value.url);
  if (url !== value.url) throw new Error('MATERIAL_INVALID');
  let origin: SourceOrigin | null = null,
    enabled: boolean | null = null,
    truncated: boolean | null = null,
    publishedOn: string | null = null;
  if (kind === 'knowledge') {
    if (typeof value.enabled !== 'boolean') throw new Error('MATERIAL_INVALID');
    enabled = value.enabled;
    if (value.origin !== undefined) {
      const storedOrigin = value.origin;
      origin = validateSourceOrigin(storedOrigin);
      if (!record(storedOrigin) || Object.entries(origin).some(([k, v]) => storedOrigin[k] !== v))
        throw new Error('MATERIAL_INVALID');
      truncated = origin.truncated;
    }
  } else {
    if (
      typeof value.truncated !== 'boolean' ||
      !['manual', 'url', 'material'].includes(String(value.kind))
    )
      throw new Error('MATERIAL_INVALID');
    truncated = value.truncated;
    if (
      typeof value.publishedOn !== 'string' ||
      (value.publishedOn !== '' && !validDay(value.publishedOn))
    )
      throw new Error('MATERIAL_INVALID');
    publishedOn = value.publishedOn;
  }
  const bytes = Buffer.from(body, 'utf8');
  const base = {
    kind,
    id: key,
    title,
    status: 'available' as const,
    profileVersion: version,
    updatedAt: iso(updated),
    url,
    origin,
    enabled,
    truncated,
    publishedOn,
    textBytes: bytes.length,
    textSha256: hash(bytes),
  };
  // Hash the stored source, including fields not shown in the metadata. Never repair a changed source.
  return {
    metadata: { ...base, snapshotHash: hash(JSON.stringify({ base, stored: value })) },
    text: body,
  };
}
function read(db: DatabaseSync, owner: string, client: string) {
  const entries: Entry[] = [],
    unavailableModules: string[] = [];
  if (exists(db, 'strategy_profiles')) {
    const row = db
      .prepare('SELECT version,body,updated FROM strategy_profiles WHERE user_id=? AND client_id=?')
      .get(owner, client) as { version: number; body: string; updated: string } | undefined;
    if (row) {
      let values: unknown[] = [];
      try {
        const p = JSON.parse(row.body);
        if (
          !record(p) ||
          !Array.isArray(p.knowledge) ||
          p.knowledge.length > 20 ||
          !Number.isSafeInteger(row.version) ||
          row.version < 1
        )
          throw new Error();
        values = p.knowledge;
        const ids = values.map(v => id(record(v) ? v.id : null));
        if (new Set(ids).size !== ids.length) throw new Error();
      } catch {
        unavailableModules.push('knowledge');
        values = [];
      }
      for (const v of values) {
        const key = id((v as Record<string, unknown>).id);
        try {
          entries.push(entry('knowledge', key, v, row.version, row.updated));
        } catch {
          entries.push(unavailable('knowledge', key));
        }
      }
    }
  }
  if (exists(db, 'weekly_sources')) {
    const rows = db
      .prepare(
        'SELECT id,body,created FROM weekly_sources WHERE user_id=? AND client_id=? ORDER BY rowid DESC LIMIT 101'
      )
      .all(owner, client) as { id: string; body: string; created: string }[];
    if (rows.length > 100) throw new Error('MATERIAL_LIMIT');
    for (const row of rows) {
      const key = id(row.id);
      try {
        const v = JSON.parse(row.body);
        if (!record(v) || v.clientId !== client || v.collectedAt !== row.created) throw new Error();
        entries.push(entry('weekly', key, v, null, row.created));
      } catch {
        entries.push(unavailable('weekly', key));
      }
    }
  }
  return { entries, unavailableModules };
}
function searchValue(v: unknown) {
  if (v === undefined) return '';
  if (typeof v !== 'string' || v.length > 80 || /[\u0000-\u001f]/u.test(v))
    throw new Error('INVALID_EXPORT');
  return v.trim();
}
/** Reads current brand-scoped saved text; does not instantiate schema-writing module stores. */
export function savedMaterialAssets(
  s: CoraStore,
  actor: string,
  clientValue: unknown,
  options: { search?: unknown; cursor?: unknown } = {}
) {
  const client = id(clientValue),
    search = searchValue(options.search),
    db = s.module('saved-material-reader', db => db);
  return s.withClientAccess(actor, client, owner => {
    const { entries, unavailableModules } = read(db, owner, client),
      filtered = entries.filter(e =>
        e.metadata.title.toLocaleLowerCase().includes(search.toLocaleLowerCase())
      );
    const snapshotHash = hash(
      JSON.stringify({ client, search, items: entries.map(e => e.metadata), unavailableModules })
    );
    let offset = 0;
    if (options.cursor !== undefined) {
      try {
        if (typeof options.cursor !== 'string' || !options.cursor || options.cursor.length > 512)
          throw new Error();
        const c = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'));
        if (
          !record(c) ||
          c.client !== client ||
          c.search !== search ||
          !Number.isSafeInteger(c.offset) ||
          Number(c.offset) < 1 ||
          Number(c.offset) % 20 !== 0
        )
          throw new Error();
        if (c.hash !== snapshotHash) throw new Error('CONFLICT');
        offset = Number(c.offset);
        if (offset >= filtered.length) throw new Error();
      } catch (e) {
        if (e instanceof Error && e.message === 'CONFLICT') throw e;
        throw new Error('INVALID_EXPORT');
      }
    }
    const items = filtered.slice(offset, offset + 20).map(e => e.metadata),
      next = offset + items.length;
    return {
      format: 'cora-saved-material-list-v1',
      clientId: client,
      search,
      total: filtered.length,
      items,
      unavailableModules,
      snapshotHash,
      nextCursor:
        next < filtered.length
          ? Buffer.from(
              JSON.stringify({ client, search, hash: snapshotHash, offset: next })
            ).toString('base64url')
          : null,
      policy,
    };
  });
}
export function savedMaterialText(
  s: CoraStore,
  actor: string,
  clientValue: unknown,
  kindValue: unknown,
  idValue: unknown,
  expected: unknown
) {
  const client = id(clientValue),
    key = id(idValue);
  if (kindValue !== 'knowledge' && kindValue !== 'weekly') throw new Error('INVALID_EXPORT');
  if (typeof expected !== 'string' || !/^\w{64}$/.test(expected) || !/^[a-f0-9]+$/.test(expected))
    throw new Error('INVALID_EXPORT');
  const db = s.module('saved-material-reader', db => db);
  return s.withClientAccess(actor, client, owner => {
    const { entries, unavailableModules } = read(db, owner, client);
    if (unavailableModules.includes(kindValue)) throw new Error('MATERIAL_INVALID');
    const e = entries.find(e => e.metadata.kind === kindValue && e.metadata.id === key);
    if (!e) throw new Error('NOT_FOUND');
    if (e.metadata.status !== 'available' || e.text === undefined)
      throw new Error('MATERIAL_INVALID');
    if (e.metadata.snapshotHash !== expected) throw new Error('CONFLICT');
    return {
      source: {
        format: 'cora-saved-material-text-v1',
        clientId: client,
        ...e.metadata,
        text: e.text,
        policy,
      },
      bytes: Buffer.from(e.text, 'utf8'),
      filename: `cora-material-${kindValue}-${e.metadata.textSha256!.slice(0, 16)}.txt`,
    };
  });
}
