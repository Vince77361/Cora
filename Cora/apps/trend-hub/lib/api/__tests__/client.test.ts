import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '@/lib/http/errors';
import { apiFetch } from '@/lib/api/client';

const reply = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('성공 응답은 JSON을 돌려준다', async () => {
  const out = await apiFetch<{ ok: boolean }>(
    '/api/cora/x',
    {},
    { fetch: reply(200, { ok: true }) }
  );
  assert.deepEqual(out, { ok: true });
});

test('JSON 본문을 보내면 POST와 content-type이 붙는다', async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  await apiFetch(
    '/api/cora/x',
    { json: { a: 1 } },
    {
      fetch: async (url, init) => {
        seen = { url: String(url), init: init ?? {} };
        return new Response('{}', { status: 200 });
      },
    }
  );
  assert.equal(seen?.init.method, 'POST');
  assert.equal(seen?.init.body, '{"a":1}');
  assert.equal(new Headers(seen?.init.headers).get('content-type'), 'application/json');
});

test('envelope 오류는 ApiError로 던진다(code·message·fields)', async () => {
  const body = {
    error: {
      code: 'VALIDATION_FAILED',
      message: '제목을 입력해 주세요.',
      fields: { title: '제목을 입력해 주세요.' },
    },
    code: 'VERSION_CONFLICT',
    currentVersion: 3,
  };
  await assert.rejects(
    () => apiFetch('/api/cora/x', {}, { fetch: reply(400, body) }),
    (e: unknown) => {
      assert.ok(e instanceof ApiError);
      assert.equal(e.code, 'VALIDATION_FAILED');
      assert.equal(e.status, 400);
      assert.equal(e.message, '제목을 입력해 주세요.');
      assert.deepEqual(e.fields, { title: '제목을 입력해 주세요.' });
      assert.deepEqual(e.extra, { code: 'VERSION_CONFLICT', currentVersion: 3 });
      return true;
    }
  );
});

test('옛 문자열 오류와 JSON이 아닌 오류 응답도 ApiError로 던진다', async () => {
  await assert.rejects(
    () => apiFetch('/x', {}, { fetch: reply(404, { error: '옛 문구' }) }),
    (e: unknown) => e instanceof ApiError && e.code === 'NOT_FOUND' && e.message === '옛 문구'
  );
  await assert.rejects(
    () => apiFetch('/x', {}, { fetch: async () => new Response('<html>', { status: 502 }) }),
    (e: unknown) => e instanceof ApiError && e.code === 'INTERNAL' && e.status === 502
  );
});

test('네트워크 실패는 NETWORK 코드로 던진다', async () => {
  await assert.rejects(
    () =>
      apiFetch(
        '/x',
        {},
        {
          fetch: async () => {
            throw new TypeError('Failed to fetch');
          },
        }
      ),
    (e: unknown) => e instanceof ApiError && e.code === 'NETWORK' && e.status === 0
  );
});

test('요청 취소(AbortError)는 그대로 다시 던진다', async () => {
  await assert.rejects(
    () =>
      apiFetch(
        '/x',
        {},
        {
          fetch: async () => {
            throw new DOMException('aborted', 'AbortError');
          },
        }
      ),
    (e: unknown) => e instanceof DOMException && e.name === 'AbortError'
  );
});
