// Meta 앱 심사(11/1): 데이터 삭제 요청 콜백과 안내 페이지, 쓰지 않는 권한 빼기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import {
  parseSignedRequest,
  metaDeletionOf,
  handleMetaDeletion,
} from '@/features/publishing/services/meta-data-deletion';
import { IG_SCOPES, seal } from '@/features/publishing/services/instagram-connect';
import { igOf } from '@/features/publishing/services/instagram-connect';
import { trackingOf } from '@/features/tracking/server';
import { releaseDenial } from '@/lib/http/release';
import { isCoraPublicPath } from '@/lib/http/legacy-access';
import { shellFor } from '@/lib/navigation/navigation-model';

const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url');
function signed(payload: object, secret: string) {
  const body = b64u(JSON.stringify(payload));
  return b64u(createHmac('sha256', secret).update(body).digest()) + '.' + body;
}

test('signed_request: 비밀키 서명이 맞을 때만 읽는다', () => {
  const sr = signed({ algorithm: 'HMAC-SHA256', user_id: '1789', issued_at: 1 }, 'app-secret');
  assert.equal(parseSignedRequest(sr, 'app-secret')?.user_id, '1789');
  assert.equal(parseSignedRequest(sr, 'other-secret'), null, '다른 키');
  assert.equal(
    parseSignedRequest(
      sr.replace(/^./, c => (c === 'A' ? 'B' : 'A')),
      'app-secret'
    ),
    null,
    '서명 변조'
  );
  assert.equal(
    parseSignedRequest(signed({ algorithm: 'none', user_id: '1' }, 'app-secret'), 'app-secret'),
    null,
    '알고리즘'
  );
  assert.equal(parseSignedRequest('garbage', 'app-secret'), null);
  assert.equal(parseSignedRequest(sr, ''), null, '키가 없으면 거부');
});

test('삭제 요청: 그 Instagram 계정의 연결(토큰)을 모든 Cora 계정·추적 묶음에서 지우고 확인 코드로 상태를 볼 수 있다', () => {
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('a@synthetic.test', 'synthetic-password'),
      b = s.signup('b@synthetic.test', 'synthetic-password');
    const ig = igOf(s),
      now = Date.now();
    const db = (s as unknown as { db: import('node:sqlite').DatabaseSync }).db;
    for (const [u, id] of [
      [a.id, '1789'],
      [b.id, '1789'],
      [a.id, '2000'],
    ] as const)
      db.prepare(
        'INSERT INTO ig_accounts(user_id,ig_user_id,username,token,expires_at,connected,refreshed,scopes) VALUES(?,?,?,?,?,?,?,?)'
      ).run(u, id, 'n' + id, seal('t', 'k'), now + 86400000, now, now, 'instagram_business_basic');
    const t = trackingOf(s),
      g = t.createGroup(a.id, '', '묶음', now);
    const r = handleMetaDeletion(s, '1789', {
      removeTracking: id => t.removeConnectionsByIgUser(id),
    });
    assert.match(r.code, /^[a-f0-9]{16,}$/);
    assert.equal(r.accounts, 2);
    assert.deepEqual(
      ig.status(a.id).accounts.map(x => x.igUserId),
      ['2000'],
      '다른 계정은 그대로'
    );
    assert.equal(ig.status(b.id).accounts.length, 0);
    const st = metaDeletionOf(s).status(r.code);
    assert.ok(st && st.done);
    assert.equal(metaDeletionOf(s).status('ffffffffffffffff'), null);
    void g;
  } finally {
    s.close();
  }
});

test('Meta가 로그인 없이 부르는 콜백과 안내 페이지는 열려 있다', () => {
  assert.equal(releaseDenial('/api/cora/meta/data-deletion', 'POST', undefined, 'focused'), null);
  assert.equal(releaseDenial('/data-deletion', 'GET', undefined, 'focused'), null);
  assert.ok(isCoraPublicPath('/data-deletion'));
  assert.ok(isCoraPublicPath('/api/cora/meta/data-deletion'));
  assert.equal(shellFor('/data-deletion'), 'cora');
});

test('쓰지 않는 댓글 관리 권한은 요청하지 않는다', () => {
  assert.ok(!IG_SCOPES.includes('instagram_business_manage_comments'));
  assert.ok(IG_SCOPES.includes('instagram_business_content_publish'));
});
