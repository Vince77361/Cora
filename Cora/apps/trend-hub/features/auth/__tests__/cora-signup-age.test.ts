import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { noParams } from '@/tests/support/route-params';
import { signupSchema } from '@/lib/schemas/auth';

const dir = mkdtempSync(join(tmpdir(), 'cora-signup-age-'));
process.env.CORA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));

const post = async (body: Record<string, unknown>) => {
  const { POST } = await import('@/app/api/cora/session/route');
  return POST(
    new NextRequest('http://localhost:3212/api/cora/session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://localhost:3212',
        Host: 'localhost:3212',
      },
      body: JSON.stringify(body),
    }),
    noParams
  );
};

test('만 14세 이상 확인 없이는 가입할 수 없다(서버)', async () => {
  const r = await post({ mode: 'signup', email: 'young@example.test', password: 'password1234' });
  assert.equal(r.status, 400);
  const body = (await r.json()) as { error: { code: string; message: string } };
  assert.match(body.error.message, /14세/);
  const ok = await post({
    mode: 'signup',
    email: 'adult@example.test',
    password: 'password1234',
    ageConfirmed: true,
  });
  assert.equal(ok.status, 200);
});

test('로그인에는 나이 확인이 필요 없다', async () => {
  const r = await post({ mode: 'login', email: 'adult@example.test', password: 'password1234' });
  assert.equal(r.status, 200);
});

test('가입 화면도 만 14세 이상 확인 칸을 체크해야 넘어간다', () => {
  const base = { email: 'a@example.test', password: 'password1234' };
  assert.equal(signupSchema.safeParse(base).success, false);
  assert.equal(signupSchema.safeParse({ ...base, ageConfirmed: true }).success, true);
});
