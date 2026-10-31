import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCoraPublicPath, legacyAccess } from '@/lib/http/legacy-access';
test('Cora public routes require exact boundaries; all legacy paths default to protected', () => {
  for (const p of [
    '/',
    '/studio',
    '/library',
    '/settings',
    '/api/cora/session',
    '/_next/static/a.js',
  ])
    assert.ok(isCoraPublicPath(p));
  for (const p of [
    '/_next/data/build/settings.json',
    '/api/corax',
    '/studiox',
    '/api/discover',
    '/api/cron/track',
    '/candidates/secret',
    '/settings/secret',
    '/librarys',
  ])
    assert.equal(isCoraPublicPath(p), false);
});
test('Legacy shared store requires explicit operator, valid session and same-origin writes', () => {
  assert.equal(legacyAccess(undefined, 'a', 'GET', true)?.status, 503);
  assert.equal(legacyAccess('a', undefined, 'GET', true)?.status, 401);
  assert.equal(legacyAccess('a', 'b', 'POST', true)?.status, 403);
  assert.equal(legacyAccess('a', 'a', 'POST', false)?.status, 403);
  assert.equal(legacyAccess('a', 'a', 'POST', true), null);
  assert.equal(legacyAccess('a', 'a', 'GET', false), null);
});

test('Public surfaces are open only at their exact paths', () => {
  for (const p of ['/help', '/api-docs', '/l/my-page', '/l/my-page/click', '/api/v1/projects'])
    assert.equal(isCoraPublicPath(p), true, p);
  for (const p of [
    '/helpx',
    '/l/',
    '/l/x',
    '/l/my-page/other',
    '/l/../api/discover',
    '/api/discover',
    '/api/v2/projects',
  ])
    assert.equal(isCoraPublicPath(p), false, p);
});
