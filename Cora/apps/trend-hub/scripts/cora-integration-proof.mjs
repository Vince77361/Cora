// Browser proof that the library, ideas, billing and settings views are mounted, work from the UI, and that review/team events create in-app notifications. No AI calls.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/integration';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  b = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], passed: false };
for (const pg of [p, q]) {
  pg.setDefaultTimeout(20000);
  pg.on('pageerror', e => result.errors.push(e.message));
  pg.on('dialog', d => void d.accept());
}
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-integration-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const get = async (c, u) => (await c.request.get(base + u)).json();
try {
  const n = Date.now(),
    ea = `int-a-${n}@example.test`,
    eb = `int-b-${n}@example.test`;
  await signup(p, ea);
  await signup(q, eb);
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const project = (await get(a, '/api/cora/projects')).projects[0];
  const before = (await get(a, '/api/cora/projects/' + project.id)).project;
  // library: save built-in 'bold' as template via API, then apply from the mounted UI to the open draft
  const save = await a.request.post(base + '/api/cora/library', {
    headers: { Origin: base },
    data: { action: 'save-template', builtin: 'bold', name: '굵은 표지 템플릿' },
  });
  assert.ok(save.ok(), await save.text());
  await p.getByRole('button', { name: '자산 라이브러리', exact: true }).click();
  await p.getByText('굵은 표지 템플릿').first().waitFor();
  await p.getByRole('button', { name: '이 템플릿 적용' }).first().click();
  await p.getByRole('heading', { name: /모퉁이 책방의 콘텐츠/ }).waitFor();
  await p.getByText('저장하지 않은 변경 있음').first().waitFor();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  const saved = (await get(a, '/api/cora/projects/' + project.id)).project;
  assert.equal(saved.design.template, 'bold');
  assert.equal(saved.slides[1].body, before.slides[1].body);
  assert.equal(saved.slides.length, before.slides.length);
  result.checks.push(
    'Library view is mounted; applying a saved template from the UI changes the open draft design and saves as v2'
  );
  // review request -> reviewer gets an in-app notification visible in the mounted settings view
  const rq = await a.request.post(base + '/api/cora/reviews', {
    headers: { Origin: base },
    data: { action: 'request', projectId: project.id, version: 2, email: eb },
  });
  assert.equal(rq.status(), 201, await rq.text());
  await q.getByRole('button', { name: '알림과 언어 설정', exact: true }).click();
  await q
    .getByText(new RegExp(`${ea.replace(/[.]/g, '\\.')}님이 검토를 요청했습니다`))
    .first()
    .waitFor();
  const review = (await rq.json()).review;
  const dec = await b.request.post(base + '/api/cora/reviews', {
    headers: { Origin: base },
    data: { action: 'decide', id: review.id, status: 'approved', comment: '좋습니다' },
  });
  assert.equal(dec.status(), 200);
  const na = await get(a, '/api/cora/settings');
  assert.ok(JSON.stringify(na).includes('승인했습니다'));
  result.checks.push(
    'Review request and decision create in-app notifications for the other account; settings view shows them'
  );
  const inv = await a.request.post(base + '/api/cora/team', {
    headers: { Origin: base },
    data: { action: 'invite', email: eb, role: 'editor' },
  });
  assert.equal(inv.status(), 201);
  assert.ok(JSON.stringify(await get(b, '/api/cora/settings')).includes('팀에 초대했습니다'));
  result.checks.push('Team invitation creates an in-app notification for the invitee');
  await p.getByRole('button', { name: '아이디어 보드', exact: true }).click();
  await p.waitForTimeout(800);
  await p.getByRole('button', { name: '사용량과 결제', exact: true }).click();
  await p
    .getByText(/체험|크레딧/)
    .first()
    .waitFor();
  await p.getByRole('button', { name: '알림과 언어 설정', exact: true }).click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(out, 'settings.png'), fullPage: true });
  result.checks.push('Ideas, billing and settings views render without page errors');
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure-a.png'), fullPage: true });
  await q.screenshot({ path: path.join(out, 'failure-b.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'integration-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
