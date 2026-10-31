import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { ApiError, codeForStatus, legacyErrors } from '@/lib/http/errors';
import { json } from '@/lib/http/http';
import '@/lib/schemas/common';

test('옛 { error: 문구 } 응답은 오류 상태에서 envelope로 바뀌고 다른 필드는 남는다', async () => {
  const res = json({ error: '찾을 수 없습니다.', next: { label: '열기', href: '/x' } }, 404);
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await res.json(), {
    error: { code: 'NOT_FOUND', message: '찾을 수 없습니다.' },
    next: { label: '열기', href: '/x' },
  });
});

test('성공 응답의 error 필드나 이미 envelope인 본문은 건드리지 않는다', async () => {
  assert.deepEqual(await json({ error: '부분 실패', ok: true }).json(), {
    error: '부분 실패',
    ok: true,
  });
  const body = { error: { code: 'CONFLICT', message: '충돌' } };
  assert.deepEqual(await json(body, 409).json(), body);
});

test('상태 코드에 맞는 오류 코드를 고른다', () => {
  assert.equal(codeForStatus(401), 'UNAUTHENTICATED');
  assert.equal(codeForStatus(429), 'RATE_LIMITED');
  assert.equal(codeForStatus(418), 'BAD_REQUEST');
  assert.equal(codeForStatus(502), 'INTERNAL');
});

test('legacyErrors는 표에 있는 코드는 정한 문구·상태로, 나머지 Error는 문구 그대로 400으로 보낸다', () => {
  const map = legacyErrors({ NOT_FOUND: { status: 404, message: '고객사를 찾을 수 없습니다.' } });
  const missing = map(new Error('NOT_FOUND')) as ApiError;
  assert.equal(missing.status, 404);
  assert.equal(missing.code, 'NOT_FOUND');
  assert.equal(missing.message, '고객사를 찾을 수 없습니다.');
  const plain = map(new Error('이름을 입력해 주세요.')) as ApiError;
  assert.equal(plain.status, 400);
  assert.equal(plain.message, '이름을 입력해 주세요.');
  assert.equal(map('문자열'), null);
  assert.equal(legacyErrors({}, '안내 문구')(new Error('내부 오류'))!.message, '안내 문구');
});

test('zod 기본 검사 문구는 한국어이고 스키마가 정한 문구가 먼저다', () => {
  const r = z
    .object({ name: z.string(), age: z.number('나이를 숫자로 적어 주세요.') })
    .safeParse({});
  assert.ok(!r.success);
  const msgs = Object.fromEntries(r.error.issues.map(i => [i.path.join('.'), i.message]));
  assert.equal(msgs.name, '꼭 채워 주세요.');
  assert.equal(msgs.age, '나이를 숫자로 적어 주세요.');
});
