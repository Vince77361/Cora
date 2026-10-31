import type { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { schemaStep } from '@/lib/db/schema';

/**
 * 자동 게시용 공개 이미지(유비 10/30). Instagram 게시 API는 공개 HTTPS 주소의 JPEG를 직접 가져가므로,
 * 승인 버전 카드를 게시 직전에 여기 넣고 추측할 수 없는 토큰 주소로 48시간만 연다. 로그인 없이 그 파일만 읽힌다.
 */
export const PUBLIC_MEDIA_TTL = 48 * 3600_000;
const MAX_BYTES = 8_000_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export class PublicMedia {
  constructor(private db: DatabaseSync) {
    schemaStep(db, 'public-media-v1', () =>
      db.exec(`CREATE TABLE IF NOT EXISTS public_media(token TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,type TEXT NOT NULL,bytes BLOB NOT NULL,expires INTEGER NOT NULL,created INTEGER NOT NULL);
   CREATE INDEX IF NOT EXISTS public_media_expiry ON public_media(expires);`)
    );
  }
  /** JPEG만 받는다(머리 0xFFD8). 돌려준 토큰이 곧 주소의 비밀이다. */
  put(user: string, bytes: Uint8Array, now = Date.now(), ttl = PUBLIC_MEDIA_TTL) {
    if (bytes.byteLength < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8)
      throw new Error('공개 이미지는 JPEG만 올릴 수 있습니다.');
    if (bytes.byteLength > MAX_BYTES) throw new Error('공개 이미지는 8MB 이하여야 합니다.');
    const token = randomBytes(32).toString('base64url');
    this.db
      .prepare(
        'INSERT INTO public_media(token,user_id,type,bytes,expires,created) VALUES(?,?,?,?,?,?)'
      )
      .run(token, user, 'image/jpeg', Buffer.from(bytes), now + ttl, now);
    return token;
  }
  get(token: string, now = Date.now()) {
    if (!TOKEN.test(token)) return null;
    const r = this.db.prepare('SELECT bytes,expires FROM public_media WHERE token=?').get(token) as
      { bytes: Uint8Array; expires: number } | undefined;
    return r && r.expires > now ? Buffer.from(r.bytes) : null;
  }
  sweep(now = Date.now()) {
    return Number(this.db.prepare('DELETE FROM public_media WHERE expires<=?').run(now).changes);
  }
}

/** Instagram이 가져갈 주소. 서버 주소(CORA_ORIGIN)가 공개 HTTPS가 아니면 만들지 않는다. */
export function publicMediaUrl(origin: string | undefined, token: string) {
  let u: URL;
  try {
    u = new URL(origin ?? '');
  } catch {
    throw new Error('공개 이미지 주소를 만들려면 서버의 HTTPS 주소(CORA_ORIGIN)가 필요합니다.');
  }
  if (
    u.protocol !== 'https:' ||
    u.hostname === 'localhost' ||
    /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname)
  )
    throw new Error('공개 이미지 주소를 만들려면 서버의 HTTPS 주소(CORA_ORIGIN)가 필요합니다.');
  return `${u.origin}/api/cora/public-media/${token}.jpg`;
}
