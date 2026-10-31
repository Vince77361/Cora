import type { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { schemaStep } from '@/lib/db/schema';
import { SEOUL_OFFSET_MS } from '@/features/publishing/server';
import type { Metrics } from '@/features/tracking/utils/model';

export type PostStatus = 'active' | 'done' | 'limit' | 'waiting' | 'error';
export type PostRow = {
  id: string;
  user_id: string;
  group_id: string;
  shortcode: string;
  url: string;
  username: string;
  posted_at: number | null;
  added: number;
  next_poll: number | null;
  last_polled: number | null;
  last_manual: number | null;
  status: PostStatus;
  error: string | null;
  source: string | null;
};
export type Snapshot = Metrics & { at: number; source: 'public' | 'connected' };

/** 성과 추적 저장소: 묶음·게시물·시점 기록·하루 호출 수·평소 기준·크리에이터 연결. */
export class TrackingStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'creator-tracking-v1', () =>
      db.exec(`
   CREATE TABLE IF NOT EXISTS track_groups(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,name TEXT NOT NULL,created INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS track_posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,shortcode TEXT NOT NULL,url TEXT NOT NULL,username TEXT NOT NULL DEFAULT '',posted_at INTEGER,added INTEGER NOT NULL,next_poll INTEGER,last_polled INTEGER,last_manual INTEGER,status TEXT NOT NULL DEFAULT 'active',error TEXT,source TEXT,UNIQUE(group_id,shortcode));
   CREATE INDEX IF NOT EXISTS track_posts_due ON track_posts(next_poll);
   CREATE TABLE IF NOT EXISTS track_snapshots(post_id TEXT NOT NULL REFERENCES track_posts(id) ON DELETE CASCADE,at INTEGER NOT NULL,source TEXT NOT NULL,views INTEGER,likes INTEGER,comments INTEGER,reach INTEGER,saves INTEGER,shares INTEGER,PRIMARY KEY(post_id,at));
   CREATE TABLE IF NOT EXISTS track_calls(user_id TEXT NOT NULL,day TEXT NOT NULL,n INTEGER NOT NULL,PRIMARY KEY(user_id,day));
   CREATE TABLE IF NOT EXISTS track_baselines(username TEXT PRIMARY KEY,median REAL,count INTEGER NOT NULL,computed INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS track_invites(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,created INTEGER NOT NULL,expires INTEGER NOT NULL,used INTEGER);
   CREATE TABLE IF NOT EXISTS creator_connections(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES track_groups(id) ON DELETE CASCADE,ig_user_id TEXT NOT NULL,username TEXT NOT NULL,token TEXT NOT NULL,expires_at INTEGER NOT NULL,scopes TEXT NOT NULL,connected INTEGER NOT NULL,invite TEXT,UNIQUE(group_id,ig_user_id));
   CREATE TABLE IF NOT EXISTS creator_oauth_states(state TEXT PRIMARY KEY,invite TEXT NOT NULL,created INTEGER NOT NULL);`)
    );
  }
  // ── 묶음 ──
  groups(user: string, client: string) {
    return this.db
      .prepare(
        'SELECT id,name,created FROM track_groups WHERE user_id=? AND client_id=? ORDER BY created DESC'
      )
      .all(user, client) as { id: string; name: string; created: number }[];
  }
  group(user: string, id: string) {
    return (
      (this.db
        .prepare('SELECT id,client_id,name FROM track_groups WHERE user_id=? AND id=?')
        .get(user, id) as { id: string; client_id: string; name: string } | undefined) ?? null
    );
  }
  createGroup(user: string, client: string, name: string, now: number) {
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO track_groups(id,user_id,client_id,name,created) VALUES(?,?,?,?,?)')
      .run(id, user, client, name, now);
    return id;
  }
  // ── 게시물 ──
  addPost(user: string, group: string, shortcode: string, url: string, now: number) {
    this.db
      .prepare(
        "INSERT OR IGNORE INTO track_posts(id,user_id,group_id,shortcode,url,added,next_poll,status) VALUES(?,?,?,?,?,?,?,'active')"
      )
      .run(randomUUID(), user, group, shortcode, url, now, now);
    return this.db
      .prepare('SELECT id FROM track_posts WHERE group_id=? AND shortcode=?')
      .get(group, shortcode) as { id: string };
  }
  removePost(user: string, id: string) {
    return (
      Number(
        this.db.prepare('DELETE FROM track_posts WHERE user_id=? AND id=?').run(user, id).changes
      ) > 0
    );
  }
  post(user: string, id: string) {
    return (
      (this.db.prepare('SELECT * FROM track_posts WHERE user_id=? AND id=?').get(user, id) as
        PostRow | undefined) ?? null
    );
  }
  posts(user: string, group: string) {
    return this.db
      .prepare('SELECT * FROM track_posts WHERE user_id=? AND group_id=? ORDER BY added')
      .all(user, group) as PostRow[];
  }
  due(now: number, limit: number) {
    return this.db
      .prepare(
        'SELECT * FROM track_posts WHERE next_poll IS NOT NULL AND next_poll<=? ORDER BY next_poll LIMIT ?'
      )
      .all(now, limit) as PostRow[];
  }
  /** 수집 결과 기록: 시점 하나와 다음 수집 시각(null이면 끝). */
  record(
    id: string,
    snap: Snapshot,
    meta: {
      username?: string;
      postedAt?: number | null;
      nextPoll: number | null;
      manual?: boolean;
    }
  ) {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO track_snapshots(post_id,at,source,views,likes,comments,reach,saves,shares) VALUES(?,?,?,?,?,?,?,?,?)'
      )
      .run(
        id,
        snap.at,
        snap.source,
        snap.views,
        snap.likes,
        snap.comments,
        snap.reach,
        snap.saves,
        snap.shares
      );
    this.db
      .prepare(
        `UPDATE track_posts SET username=CASE WHEN ?<>'' THEN ? ELSE username END,posted_at=coalesce(?,posted_at),last_polled=?,next_poll=?,status=?,error=NULL,source=?${meta.manual ? ',last_manual=?' : ''} WHERE id=?`
      )
      .run(
        ...[
          meta.username ?? '',
          meta.username ?? '',
          meta.postedAt ?? null,
          snap.at,
          meta.nextPoll,
          meta.nextPoll === null ? 'done' : 'active',
          snap.source,
          ...(meta.manual ? [snap.at] : []),
          id,
        ]
      );
  }
  hold(id: string, status: PostStatus, error: string | null, nextPoll: number | null) {
    this.db
      .prepare('UPDATE track_posts SET status=?,error=?,next_poll=? WHERE id=?')
      .run(status, error, nextPoll, id);
  }
  markManual(id: string, now: number) {
    this.db.prepare('UPDATE track_posts SET last_manual=? WHERE id=?').run(now, id);
  }
  snapshots(id: string) {
    return (
      this.db
        .prepare('SELECT * FROM track_snapshots WHERE post_id=? ORDER BY at')
        .all(id) as (Snapshot & { post_id: string })[]
    ).map(({ post_id: _p, ...s }) => s);
  }
  // ── 하루 호출 수(서울 날짜) ──
  private day(now: number) {
    return new Date(now + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
  }
  calls(user: string, now: number) {
    return Number(
      (
        this.db
          .prepare('SELECT n FROM track_calls WHERE user_id=? AND day=?')
          .get(user, this.day(now)) as { n: number } | undefined
      )?.n ?? 0
    );
  }
  addCalls(user: string, now: number, n: number) {
    this.db
      .prepare(
        'INSERT INTO track_calls(user_id,day,n) VALUES(?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET n=n+excluded.n'
      )
      .run(user, this.day(now), n);
  }
  /** 다음 서울 자정(한도에 닿았을 때 미루는 시각). */
  nextDay(now: number) {
    const d = this.day(now);
    return Date.parse(d + 'T00:00:00Z') - SEOUL_OFFSET_MS + 86400_000;
  }
  // ── 평소 기준 ──
  baseline(username: string) {
    return (
      (this.db
        .prepare('SELECT median,count,computed FROM track_baselines WHERE username=?')
        .get(username) as { median: number | null; count: number; computed: number } | undefined) ??
      null
    );
  }
  saveBaseline(username: string, median: number | null, count: number, now: number) {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO track_baselines(username,median,count,computed) VALUES(?,?,?,?)'
      )
      .run(username, median, count, now);
  }
  // ── 크리에이터 연결 ──
  saveConnection(
    c: {
      userId: string;
      groupId: string;
      igUserId: string;
      username: string;
      token: string;
      expiresAt: number;
      scopes: string;
      invite?: string;
    },
    now: number
  ) {
    this.db
      .prepare(
        `INSERT INTO creator_connections(id,user_id,group_id,ig_user_id,username,token,expires_at,scopes,connected,invite) VALUES(?,?,?,?,?,?,?,?,?,?)
   ON CONFLICT(group_id,ig_user_id) DO UPDATE SET username=excluded.username,token=excluded.token,expires_at=excluded.expires_at,scopes=excluded.scopes,connected=excluded.connected,invite=excluded.invite`
      )
      .run(
        randomUUID(),
        c.userId,
        c.groupId,
        c.igUserId,
        c.username.toLowerCase(),
        c.token,
        c.expiresAt,
        c.scopes,
        now,
        c.invite ?? null
      );
  }
  connections(user: string, group: string) {
    return this.db
      .prepare(
        'SELECT id,ig_user_id,username,token,expires_at,scopes,connected,invite FROM creator_connections WHERE user_id=? AND group_id=? ORDER BY connected'
      )
      .all(user, group) as {
      id: string;
      ig_user_id: string;
      username: string;
      token: string;
      expires_at: number;
      scopes: string;
      connected: number;
      invite: string | null;
    }[];
  }
  removeConnection(user: string, id: string) {
    return (
      Number(
        this.db.prepare('DELETE FROM creator_connections WHERE user_id=? AND id=?').run(user, id)
          .changes
      ) > 0
    );
  }
  /** Meta 데이터 삭제 요청: 그 Instagram 계정이 허락한 크리에이터 연결을 모든 묶음에서 지운다. */
  removeConnectionsByIgUser(igUserId: string) {
    return Number(
      this.db.prepare('DELETE FROM creator_connections WHERE ig_user_id=?').run(igUserId).changes
    );
  }
  removeConnectionByInvite(invite: string) {
    return (
      Number(
        this.db.prepare('DELETE FROM creator_connections WHERE invite=?').run(invite).changes
      ) > 0
    );
  }
  // ── 연결 초대·OAuth 상태 ──
  createInvite(user: string, group: string, now: number, ttl: number) {
    const token = randomBytes(24).toString('base64url');
    this.db
      .prepare(
        'INSERT INTO track_invites(token,user_id,group_id,created,expires) VALUES(?,?,?,?,?)'
      )
      .run(token, user, group, now, now + ttl);
    return token;
  }
  invite(token: string) {
    return (
      (this.db
        .prepare(
          'SELECT i.token,i.user_id,i.group_id,i.created,i.expires,i.used,g.name,g.client_id FROM track_invites i JOIN track_groups g ON g.id=i.group_id WHERE i.token=?'
        )
        .get(token) as
        | {
            token: string;
            user_id: string;
            group_id: string;
            created: number;
            expires: number;
            used: number | null;
            name: string;
            client_id: string;
          }
        | undefined) ?? null
    );
  }
  invites(user: string, group: string) {
    return this.db
      .prepare(
        'SELECT token,created,expires,used FROM track_invites WHERE user_id=? AND group_id=? ORDER BY created DESC'
      )
      .all(user, group) as {
      token: string;
      created: number;
      expires: number;
      used: number | null;
    }[];
  }
  useInvite(token: string, now: number) {
    return (
      Number(
        this.db
          .prepare('UPDATE track_invites SET used=? WHERE token=? AND used IS NULL AND expires>?')
          .run(now, token, now).changes
      ) > 0
    );
  }
  putState(state: string, invite: string, now: number) {
    this.db.prepare('DELETE FROM creator_oauth_states WHERE created<?').run(now - 10 * 60_000);
    this.db
      .prepare('INSERT INTO creator_oauth_states(state,invite,created) VALUES(?,?,?)')
      .run(state, invite, now);
  }
  takeState(state: string, now: number) {
    const r = this.db
      .prepare('DELETE FROM creator_oauth_states WHERE state=? RETURNING invite,created')
      .get(state) as { invite: string; created: number } | undefined;
    return r && now - r.created <= 10 * 60_000 ? r.invite : null;
  }
  hasState(state: string) {
    return !!this.db.prepare('SELECT 1 FROM creator_oauth_states WHERE state=?').get(state);
  }
}

export const trackingOf = (s: CoraStore) =>
  s.module('creator-tracking', db => new TrackingStore(db));
