import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/reviews';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  b = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], passed: false };
for (const page of [p, q]) {
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => result.errors.push(e.message));
}
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-review-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
try {
  const suffix = Date.now();
  await signup(p, `owner-${suffix}@example.test`);
  const email = `reviewer-${suffix}@example.test`;
  await signup(q, email);
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  await p.getByLabel('검토자 이메일', { exact: true }).fill(email);
  await p.getByRole('button', { name: '저장한 버전 검토 요청', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '저장본 v1 검토를 요청' }).waitFor();
  result.checks.push('Owner shared saved version with an existing separate account through UI');
  await q.getByRole('button', { name: '검토함', exact: true }).click();
  await q.getByRole('button', { name: '검토 열기', exact: true }).click();
  await q
    .getByRole('img', { name: /검토 카드/ })
    .first()
    .waitFor();
  assert.ok((await q.getByRole('img', { name: /검토 카드/ }).count()) > 1);
  await q.getByLabel('검토 의견', { exact: true }).fill('행사 시각과 신청 안내 확인');
  await q.getByRole('button', { name: '이 버전 승인', exact: true }).click();
  await q.getByRole('status').filter({ hasText: '이 버전 승인' }).waitFor();
  result.checks.push('Reviewer saw actual snapshot cards and approved with a recorded comment');
  let reviews = (await (await a.request.get(base + '/api/cora/reviews')).json()).reviews;
  const first = reviews[0];
  assert.equal(first.effectiveStatus, 'approved');
  assert.equal(
    (await b.request.get(base + '/api/cora/projects/' + first.project_id)).status(),
    404
  );
  assert.equal(
    (
      await a.request.post(base + '/api/cora/reviews', {
        headers: { Origin: base },
        data: { action: 'decide', id: first.id, status: 'approved', comment: 'owner' },
      })
    ).status(),
    404
  );
  result.checks.push('Sharing does not grant project access or owner self-approval');
  await p.getByLabel('함께 올릴 캡션', { exact: true }).fill('수정된 v2 캡션');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  await q.getByRole('button', { name: '검토 목록 새로고침' }).click();
  await q.getByRole('status').filter({ hasText: '재검토 필요' }).waitFor();
  assert.equal(await q.getByRole('button', { name: '이 버전 승인', exact: true }).count(), 0);
  const previous = (await (await b.request.get(base + '/api/cora/reviews?id=' + first.id)).json())
    .review;
  assert.notEqual(previous.snapshot.caption, '수정된 v2 캡션');
  result.checks.push('New version invalidates prior approval while old snapshot remains unchanged');
  await q.screenshot({ path: path.join(out, 'stale-review.png'), fullPage: true });
  await p.getByRole('button', { name: '저장한 버전 검토 요청', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '저장본 v2 검토를 요청' }).waitFor();
  await q.getByRole('button', { name: '검토 목록 새로고침' }).click();
  await q.getByRole('button', { name: '검토 열기', exact: true }).nth(1).waitFor();
  await q.getByRole('button', { name: '검토 열기', exact: true }).first().click();
  await q.getByLabel('검토 의견', { exact: true }).fill('신청 경로를 더 구체적으로 적어 주세요.');
  await q.getByRole('button', { name: '수정 요청', exact: true }).click();
  await q.getByRole('status').filter({ hasText: '수정 요청' }).waitFor();
  result.checks.push('New version can receive a separate change request');
  await p.getByRole('button', { name: '검토함', exact: true }).click();
  await p.getByRole('button', { name: '검토 열기', exact: true }).first().click();
  p.once('dialog', d => d.accept());
  await p.getByRole('button', { name: '검토 공유 회수', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '공유 회수' }).waitFor();
  reviews = (await (await a.request.get(base + '/api/cora/reviews')).json()).reviews;
  assert.equal((await b.request.get(base + '/api/cora/reviews?id=' + reviews[0].id)).status(), 404);
  result.checks.push('Owner revokes server access to shared snapshot');
  await p.screenshot({ path: path.join(out, 'owner-reviews.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'review-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
