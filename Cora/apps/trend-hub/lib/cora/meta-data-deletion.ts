// Meta 데이터 삭제 요청(11/1, 앱 심사 필수): 사용자가 Instagram에서 Cora 연결을 지우면 Meta가 signed_request를 보낸다.
// 그 Instagram 계정으로 저장한 연결(암호화된 토큰)을 모든 Cora 계정에서 지우고, 상태를 볼 수 있는 확인 코드를 돌려준다.
import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CoraStore } from '@/lib/db/store';
import { igOf } from './instagram-connect';

export interface SignedRequest {
  algorithm: string;
  user_id: string;
  issued_at?: number;
}

/** `<서명>.<내용>` (둘 다 base64url). HMAC-SHA256(내용, 앱 시크릿)이 맞을 때만 내용을 돌려준다. */
export function parseSignedRequest(signed: string, secret: string): SignedRequest | null {
  if (!secret || typeof signed !== 'string') return null;
  const [sig, body] = signed.split('.');
  if (!sig || !body) return null;
  try {
    const want = createHmac('sha256', secret).update(body).digest(),
      got = Buffer.from(sig, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (
      p?.algorithm !== 'HMAC-SHA256' ||
      (typeof p.user_id !== 'string' && typeof p.user_id !== 'number')
    )
      return null;
    return { ...p, user_id: String(p.user_id) };
  } catch {
    return null;
  }
}

class MetaDeletion {
  constructor(private db: DatabaseSync) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS meta_deletion_requests(code TEXT PRIMARY KEY,subject TEXT NOT NULL,created INTEGER NOT NULL,accounts INTEGER NOT NULL,connections INTEGER NOT NULL)'
    );
  }
  /** Instagram 사용자 id는 해시로만 남긴다(지운 뒤에 원래 id를 다시 보관하지 않는다). */
  record(igUserId: string, accounts: number, connections: number, now = Date.now()) {
    const code = randomBytes(10).toString('hex'),
      subject = createHash('sha256')
        .update('meta-del:' + igUserId)
        .digest('hex');
    this.db
      .prepare(
        'INSERT INTO meta_deletion_requests(code,subject,created,accounts,connections) VALUES(?,?,?,?,?)'
      )
      .run(code, subject, now, accounts, connections);
    return code;
  }
  status(code: string) {
    if (!/^[a-f0-9]{16,40}$/.test(code)) return null;
    const r = this.db
      .prepare('SELECT created FROM meta_deletion_requests WHERE code=?')
      .get(code) as { created: number } | undefined;
    return r ? { done: true as const, at: new Date(r.created).toISOString() } : null;
  }
}
export const metaDeletionOf = (s: CoraStore) =>
  s.module('meta-data-deletion', db => new MetaDeletion(db));

/** 그 Instagram 계정의 연결을 지우고 확인 코드를 남긴다. 추적 묶음 쪽 연결은 기능 쪽 공개 함수로 지운다. */
export function handleMetaDeletion(
  s: CoraStore,
  igUserId: string,
  o: { removeTracking: (igUserId: string) => number }
) {
  const accounts = igOf(s).removeByIgUser(igUserId),
    connections = o.removeTracking(igUserId);
  return { code: metaDeletionOf(s).record(igUserId, accounts, connections), accounts, connections };
}
