import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ApiError, toErrorMessage } from '@/lib/http/errors';
import { defineRoute } from '@/lib/http/route';

const account = { id: 'u1', email: 'a@b.co' } as never;
const origin = 'http://localhost:3000';
function post(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest(origin + '/api/cora/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, host: 'localhost:3000', ...headers },
    body: JSON.stringify(body),
  });
}
const none = { params: Promise.resolve({}) };
const signedIn = { user: () => account };
const signedOut = { user: () => null };
const schema = z.object({
  title: z.string().min(1, '제목을 입력해 주세요.'),
  count: z.number(),
});

test('검사에 실패하면 400과 VALIDATION_FAILED와 필드별 문구를 준다', async () => {
  const route = defineRoute(
    { input: schema, auth: 'required', handler: async () => ({ ok: true }) },
    signedIn
  );
  const res = await route(post({ title: '', count: 'x' }), none);
  assert.equal(res.status, 400);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  const body = await res.json();
  assert.equal(body.error.code, 'VALIDATION_FAILED');
  assert.equal(body.error.fields.title, '제목을 입력해 주세요.');
  assert.equal(typeof body.error.fields.count, 'string');
});

test('로그인이 없으면 401 UNAUTHENTICATED', async () => {
  const route = defineRoute({ auth: 'required', handler: async () => ({ ok: true }) }, signedOut);
  const res = await route(post({}), none);
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'UNAUTHENTICATED');
});

test('다른 출처의 POST는 403 FORBIDDEN', async () => {
  const route = defineRoute({ auth: 'none', handler: async () => ({ ok: true }) }, signedIn);
  const res = await route(post({}, { origin: 'https://evil.example' }), none);
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error.code, 'FORBIDDEN');
});

test('예상 못한 오류는 500 INTERNAL에 내부 문구를 싣지 않는다', async () => {
  const route = defineRoute(
    {
      auth: 'none',
      handler: async () => {
        throw new Error('SQLITE_CORRUPT: table users');
      },
    },
    signedIn
  );
  const res = await route(post({}), none);
  assert.equal(res.status, 500);
  const body = await res.json();
  assert.equal(body.error.code, 'INTERNAL');
  assert.ok(!JSON.stringify(body).includes('SQLITE'));
  assert.ok(res.headers.get('x-request-id'));
});

test('ApiError를 던지면 그 코드와 문구가 그대로 나간다', async () => {
  const route = defineRoute(
    {
      auth: 'none',
      handler: async () => {
        throw new ApiError('CONFLICT', '다른 곳에서 수정했어요.', 409);
      },
    },
    signedIn
  );
  const res = await route(post({}), none);
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), {
    error: { code: 'CONFLICT', message: '다른 곳에서 수정했어요.' },
  });
});

test('통과하면 입력은 검사된 값으로, 결과는 200 JSON으로 간다', async () => {
  const route = defineRoute(
    {
      input: schema,
      auth: 'required',
      handler: async ({ input, user }) => ({ title: input.title, who: user?.id }),
    },
    signedIn
  );
  const res = await route(post({ title: '가', count: 2 }), none);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { title: '가', who: 'u1' });
});

test('toErrorMessage는 envelope에서 message를 꺼낸다', () => {
  assert.equal(
    toErrorMessage({ error: { code: 'NOT_FOUND', message: '찾을 수 없어요.' } }),
    '찾을 수 없어요.'
  );
  assert.equal(toErrorMessage(new ApiError('CONFLICT', '충돌했어요.', 409)), '충돌했어요.');
});

test('toErrorMessage는 옛 문자열 모양에도 죽지 않는다', () => {
  assert.equal(toErrorMessage({ error: '옛 문구' }), '옛 문구');
  assert.equal(toErrorMessage(new Error('보통 오류')), '보통 오류');
  assert.equal(toErrorMessage(undefined), '요청을 처리하지 못했어요. 잠시 뒤 다시 해 주세요.');
  assert.equal(toErrorMessage(null), '요청을 처리하지 못했어요. 잠시 뒤 다시 해 주세요.');
});
