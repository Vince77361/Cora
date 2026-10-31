import type { DatabaseSync } from 'node:sqlite';
import { schemaStep } from '@/lib/db/schema';
import { DEFAULT_TIME, type AutopostSettings } from '@/features/publishing/utils/rules';

/** 자동 게시 저장소: 고객사별 설정과, 대기열 항목마다 어느 계정으로·실제/시험 중 무엇으로 보낼지. */
export class AutopostStore {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'autopost-v1', () =>
      db.exec(`
   CREATE TABLE IF NOT EXISTS autopost_settings(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,enabled INTEGER NOT NULL,ig_user_id TEXT,time TEXT NOT NULL,allow_live INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(user_id,client_id));
   CREATE TABLE IF NOT EXISTS autopost_targets(queue_id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,client_id TEXT NOT NULL,ig_user_id TEXT NOT NULL,live INTEGER NOT NULL,review_id TEXT,created INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS autopost_target_scope ON autopost_targets(user_id,client_id,created);`)
    );
  }
  settings(user: string, client: string): AutopostSettings {
    const r = this.db
      .prepare(
        'SELECT enabled,ig_user_id,time,allow_live FROM autopost_settings WHERE user_id=? AND client_id=?'
      )
      .get(user, client) as
      { enabled: number; ig_user_id: string | null; time: string; allow_live: number } | undefined;
    return r
      ? { enabled: !!r.enabled, igUserId: r.ig_user_id, time: r.time, allowLive: !!r.allow_live }
      : { enabled: false, igUserId: null, time: DEFAULT_TIME, allowLive: false };
  }
  save(user: string, client: string, v: AutopostSettings, now = Date.now()) {
    this.db
      .prepare(
        `INSERT INTO autopost_settings(user_id,client_id,enabled,ig_user_id,time,allow_live,updated) VALUES(?,?,?,?,?,?,?)
   ON CONFLICT(user_id,client_id) DO UPDATE SET enabled=excluded.enabled,ig_user_id=excluded.ig_user_id,time=excluded.time,allow_live=excluded.allow_live,updated=excluded.updated`
      )
      .run(user, client, v.enabled ? 1 : 0, v.igUserId, v.time, v.allowLive ? 1 : 0, now);
    return this.settings(user, client);
  }
  target(
    t: {
      queueId: string;
      userId: string;
      clientId: string;
      igUserId: string;
      live: boolean;
      reviewId?: string;
    },
    now = Date.now()
  ) {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO autopost_targets(queue_id,user_id,client_id,ig_user_id,live,review_id,created) VALUES(?,?,?,?,?,?,?)'
      )
      .run(t.queueId, t.userId, t.clientId, t.igUserId, t.live ? 1 : 0, t.reviewId ?? null, now);
  }
  targetOf(user: string, queueId: string) {
    const r = this.db
      .prepare(
        'SELECT queue_id,client_id,ig_user_id,live FROM autopost_targets WHERE user_id=? AND queue_id=?'
      )
      .get(user, queueId) as
      { queue_id: string; client_id: string; ig_user_id: string; live: number } | undefined;
    return r
      ? { queueId: r.queue_id, clientId: r.client_id, igUserId: r.ig_user_id, live: !!r.live }
      : null;
  }
  byReview(user: string, reviewId: string) {
    return !!this.db
      .prepare('SELECT 1 FROM autopost_targets WHERE user_id=? AND review_id=?')
      .get(user, reviewId);
  }
  targets(user: string, client: string) {
    return (
      this.db
        .prepare(
          'SELECT queue_id,ig_user_id,live,review_id,created FROM autopost_targets WHERE user_id=? AND client_id=? ORDER BY created DESC LIMIT 100'
        )
        .all(user, client) as {
        queue_id: string;
        ig_user_id: string;
        live: number;
        review_id: string | null;
        created: number;
      }[]
    ).map(r => ({
      queueId: r.queue_id,
      igUserId: r.ig_user_id,
      live: !!r.live,
      reviewId: r.review_id,
      createdAt: new Date(r.created).toISOString(),
    }));
  }
}
