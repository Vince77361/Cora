// 브랜드(=프로젝트) 하나에 여러 SNS 계정을 붙여 관리한다(10/20 회의: 대행사는 브랜드마다 인스타·틱톡 등 여러 계정).
// 공식 연결(Instagram)은 따로 있고, 여기는 브랜드가 쓰는 채널 목록이다. 소유자만 바꾸고 공유 편집자는 본다.
import { randomUUID } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';

import {
  CHANNEL_PLATFORMS,
  MAX_BRAND_CHANNELS,
  type BrandChannel,
  type ChannelPlatform,
} from '@/features/brands/channels/utils/model';
export { CHANNEL_PLATFORMS, MAX_BRAND_CHANNELS, type BrandChannel, type ChannelPlatform };

const store = (s: CoraStore) =>
  s.module('brand-channels', db => {
    db.exec(
      'CREATE TABLE IF NOT EXISTS cora_brand_channels(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,platform TEXT NOT NULL,handle TEXT NOT NULL,url TEXT NOT NULL,note TEXT NOT NULL,created TEXT NOT NULL)'
    );
    return {
      list: (owner: string, client: string) =>
        (
          db
            .prepare(
              'SELECT id,platform,handle,url,note,created FROM cora_brand_channels WHERE user_id=? AND client_id=? ORDER BY created'
            )
            .all(owner, client) as {
            id: string;
            platform: ChannelPlatform;
            handle: string;
            url: string;
            note: string;
            created: string;
          }[]
        ).map(r => ({
          id: r.id,
          platform: r.platform,
          handle: r.handle,
          url: r.url,
          note: r.note,
          createdAt: r.created,
        })),
      add: (owner: string, client: string, c: Omit<BrandChannel, 'id' | 'createdAt'>) => {
        const id = randomUUID();
        db.prepare('INSERT INTO cora_brand_channels VALUES(?,?,?,?,?,?,?,?)').run(
          id,
          owner,
          client,
          c.platform,
          c.handle,
          c.url,
          c.note,
          new Date().toISOString()
        );
        return id;
      },
      remove: (owner: string, client: string, id: string) =>
        db
          .prepare('DELETE FROM cora_brand_channels WHERE user_id=? AND client_id=? AND id=?')
          .run(owner, client, id).changes,
    };
  });

export function validateChannel(
  v: Record<string, unknown>
): Omit<BrandChannel, 'id' | 'createdAt'> {
  const platform = v.platform as ChannelPlatform;
  if (!CHANNEL_PLATFORMS.some(([p]) => p === platform)) throw new Error('플랫폼을 골라 주세요.');
  const handle =
    typeof v.handle === 'string' ? v.handle.trim().replace(/^@/, '').slice(0, 100) : '';
  if (!handle) throw new Error('계정 이름을 적어 주세요.');
  const url = typeof v.url === 'string' ? v.url.trim().slice(0, 500) : '';
  if (url) {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      throw new Error('링크를 확인해 주세요.');
    }
    if (u.protocol !== 'https:') throw new Error('링크는 https 주소로 적어 주세요.');
  }
  return {
    platform,
    handle,
    url,
    note: typeof v.note === 'string' ? v.note.trim().slice(0, 200) : '',
  };
}
export function brandChannelsState(s: CoraStore, actor: string, client: string) {
  return s.withClientAccess(actor, client, owner => ({
    owner: owner === actor,
    channels: store(s).list(owner, client),
  }));
}
export function brandChannelsAction(
  s: CoraStore,
  actor: string,
  client: string,
  b: Record<string, unknown>
) {
  return s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('브랜드 계정 목록은 소유자만 바꿀 수 있어요.');
    const st = store(s);
    if (b.action === 'add') {
      if (st.list(owner, client).length >= MAX_BRAND_CHANNELS)
        throw new Error(`계정은 브랜드마다 ${MAX_BRAND_CHANNELS}개까지예요.`);
      const c = validateChannel(b);
      if (
        st
          .list(owner, client)
          .some(x => x.platform === c.platform && x.handle.toLowerCase() === c.handle.toLowerCase())
      )
        throw new Error('이미 등록한 계정이에요.');
      st.add(owner, client, c);
    } else if (b.action === 'remove') {
      if (typeof b.id !== 'string' || !st.remove(owner, client, b.id)) throw new Error('NOT_FOUND');
    } else throw new Error('지원하지 않는 작업입니다.');
    return { owner: true, channels: st.list(owner, client) };
  });
}
