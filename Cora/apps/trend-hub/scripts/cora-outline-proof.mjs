// Browser proof for outline-first blog writing (F061/F062). Uses the real cora_test gateway exactly twice: one outline, one body.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/outline';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  b = await browser.newContext(),
  p = await a.newPage(),
  q = await b.newPage();
p.setDefaultTimeout(20000);
const result = { checks: [], errors: [], aiCalls: 0, passed: false };
p.on('pageerror', e => result.errors.push(e.message));
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-outline-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (ctx, data) =>
  ctx.request.post(base + '/api/cora/workbench', {
    headers: { Origin: base },
    data,
    timeout: 180000,
  });
try {
  const n = Date.now();
  await signup(p, `outline-a-${n}@example.test`);
  await signup(q, `outline-b-${n}@example.test`);
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: 'AI 글·대본', exact: true }).click();
  await p.getByLabel('브랜드·독자').fill('모퉁이 책방 · 퇴근 후 직장인');
  await p
    .getByLabel('생성용 소재')
    .fill(
      '모퉁이 책방은 독립출판물을 소개하는 작은 동네 책방입니다. 매주 목요일 저녁 7시에 책 모임을 엽니다. 책 모임은 책방 예약 페이지에서 신청합니다.'
    );
  await p.getByRole('button', { name: '현재 소재로 개요 만들기' }).click();
  result.aiCalls++;
  await p
    .getByRole('status')
    .filter({ hasText: '개요를 만들었습니다' })
    .waitFor({ timeout: 180000 });
  const outline = (await (await a.request.get(base + '/api/cora/workbench')).json()).items.find(
    i => i.kind === 'outline'
  );
  assert.equal(outline.data.status, 'draft');
  assert.ok(outline.data.text.length > 20);
  assert.equal((await a.request.get(base + '/api/cora/workbench')).status(), 200);
  result.checks.push('AI outline created as draft through the UI (1 gateway call)');
  assert.equal((await post(a, { action: 'write-from-outline', id: outline.id })).status(), 409);
  result.checks.push('Body generation refused before approval, without an AI call');
  const box = p.getByLabel('개요 본문');
  await box.fill((await box.inputValue()) + '\n- 검토자 추가: 참가 신청 마감 시각 확인');
  await p.getByRole('button', { name: '이 개요 승인' }).click();
  await p.getByRole('status').filter({ hasText: '개요를 승인했습니다' }).waitFor();
  assert.equal(
    (
      await post(a, {
        action: 'approve-outline',
        id: outline.id,
        expectedText: outline.data.text,
        text: 'x',
      })
    ).status(),
    409
  );
  assert.equal(
    (
      await post(b, {
        action: 'approve-outline',
        id: outline.id,
        expectedText: outline.data.text,
        text: 'x',
      })
    ).status(),
    404
  );
  assert.equal((await post(b, { action: 'write-from-outline', id: outline.id })).status(), 404);
  result.checks.push('Edited outline approved once; duplicate approval 409; other account 404');
  const [r1, r2] = await Promise.all([
    post(a, { action: 'write-from-outline', id: outline.id }),
    post(a, { action: 'write-from-outline', id: outline.id }),
  ]);
  result.aiCalls++;
  const codes = [r1.status(), r2.status()].sort();
  assert.deepEqual(codes, [201, 409]);
  const items = (await (await a.request.get(base + '/api/cora/workbench')).json()).items;
  const blogs = items.filter(i => i.kind === 'blog' && i.data.outlineId === outline.id);
  assert.equal(blogs.length, 1);
  assert.match(blogs[0].data.outlineText, /참가 신청 마감 시각 확인/);
  assert.equal(items.find(i => i.id === outline.id).data.status, 'written');
  assert.equal((await post(a, { action: 'write-from-outline', id: outline.id })).status(), 409);
  result.checks.push(
    'Two simultaneous body requests produce exactly one blog (1 gateway call); the body records the approved edited outline; a third request 409'
  );
  await p.reload();
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: 'AI 글·대본', exact: true }).click();
  await p.getByRole('button', { name: '개요 열기' }).first().click();
  await p.getByRole('button', { name: '만든 본문 열기' }).click();
  const body = await p.getByLabel('콘텐츠 본문').inputValue();
  assert.equal(body, blogs[0].data.text);
  await p.screenshot({ path: path.join(out, 'outline-written.png'), fullPage: true });
  result.checks.push('UI opens the written body from the outline');
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'outline-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
