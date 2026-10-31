// 작업 17 약관 동의: 판별 기록, 두 가지를 함께 동의, 판이 바뀌면 다시 받는다. 화면은 출시 범위에 열려 있다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { consentModule, LEGAL_VERSION } from '@/features/auth/services/consent';
import { releaseDenial } from '@/lib/http/release';
test('동의 전에는 미완료, 동의하면 두 가지 시각이 남고, 다른 판으로는 동의할 수 없다', () => {
  const s = new CoraStore(':memory:'),
    u = s.signup('consent@synthetic.test', 'synthetic-password');
  try {
    const c = consentModule(s);
    assert.deepEqual(c.status(u.id), {
      version: LEGAL_VERSION,
      terms: null,
      privacy: null,
      complete: false,
    });
    assert.throws(() => c.agree(u.id, 'old-version'), /새 판/);
    const after = c.agree(u.id, LEGAL_VERSION, new Date('2026-10-20T01:00:00Z'));
    assert.equal(after.complete, true);
    assert.equal(after.terms, '2026-10-20T01:00:00.000Z');
    assert.equal(c.status(u.id, '2027-01-01').complete, false);
  } finally {
    s.close();
  }
});
test('약관·방침 화면과 동의 API는 첫 출시 범위에 열려 있다', () => {
  assert.equal(releaseDenial('/terms', 'GET', undefined, 'focused'), null);
  assert.equal(releaseDenial('/privacy', 'GET', undefined, 'focused'), null);
  assert.equal(releaseDenial('/api/cora/consent', 'GET', undefined, 'focused'), null);
  assert.equal(releaseDenial('/api/cora/consent', 'POST', { agree: true }, 'focused'), null);
});
test('약관·방침 화면은 로그인 없이 공개된다', async () => {
  const { isCoraPublicPath } = await import('@/lib/http/legacy-access');
  assert.equal(isCoraPublicPath('/terms'), true);
  assert.equal(isCoraPublicPath('/privacy'), true);
});
