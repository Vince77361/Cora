import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/queue';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'Asia/Seoul',
  }),
  b = await browser.newContext(),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], passed: false };
p.setDefaultTimeout(20000);
p.on('pageerror', e => result.errors.push(e.message));
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-publication-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (ctx, url, data) => ctx.request.post(base + url, { headers: { Origin: base }, data });
try {
  const n = Date.now(),
    email = `pub-review-${n}@example.test`;
  await signup(p, `pub-owner-${n}@example.test`);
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
  const review = (await (await a.request.get(base + '/api/cora/reviews')).json()).reviews[0];
  assert.equal(
    (
      await post(b, '/api/cora/reviews', {
        action: 'decide',
        id: review.id,
        status: 'approved',
        comment: '게시 준비 시험 승인',
      })
    ).status(),
    200
  );
  await p.getByRole('button', { name: '게시 준비함', exact: true }).click();
  await p.getByLabel('승인된 저장 버전').selectOption(review.id);
  await p.getByLabel('게시 대상 계정 메모').fill('Bookshop Instagram');
  await p.getByLabel('희망 게시 시각').fill('2035-01-01T09:00');
  await p.getByRole('button', { name: '승인본으로 게시 준비 저장' }).click();
  await p.getByRole('status').filter({ hasText: '승인 버전으로 게시 준비를 저장' }).waitFor();
  let data = await (await a.request.get(base + '/api/cora/publications')).json();
  assert.equal(data.livePublishing, false);
  assert.equal(data.publications.length, 1);
  const job = data.publications[0];
  assert.equal(job.scheduledAt, '2035-01-01T00:00:00.000Z');
  assert.equal(job.effectiveStatus, 'awaiting_connection');
  result.checks.push(
    'UI saves approved snapshot and converts Korean local time to UTC; explicitly no live sending'
  );
  await p.getByRole('button', { name: '승인본으로 게시 준비 저장' }).click();
  await p.getByRole('status').filter({ hasText: '승인 버전으로 게시 준비를 저장' }).waitFor();
  data = await (await a.request.get(base + '/api/cora/publications')).json();
  assert.equal(data.publications.length, 1);
  assert.equal(data.publications[0].id, job.id);
  result.checks.push('Repeated preparation returns same job without duplicate');
  assert.equal(
    (await (await b.request.get(base + '/api/cora/publications')).json()).publications.length,
    0
  );
  assert.equal(
    (
      await post(b, '/api/cora/publications', {
        action: 'prepare',
        reviewId: review.id,
        accountLabel: 'brand',
      })
    ).status(),
    404
  );
  assert.equal(
    (await post(a, '/api/cora/publications', { action: 'submit', id: job.id })).status(),
    400
  );
  result.checks.push('Other account cannot access preparation; sending action is unavailable');
  await p.screenshot({ path: path.join(out, 'prepared.png'), fullPage: true });
  await p.getByRole('button', { name: '모의 큐 등록', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '모의 큐에 등록' }).waitFor();
  let queued = (await (await a.request.get(base + '/api/cora/publications/simulation')).json())
    .jobs;
  assert.equal(queued.length, 1);
  const qid = queued[0].id;
  await p.getByRole('button', { name: '모의 큐 등록', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '모의 큐에 등록' }).waitFor();
  assert.equal(
    (await (await a.request.get(base + '/api/cora/publications/simulation')).json()).jobs.length,
    1
  );
  await p.getByRole('button', { name: '모의 단계 실행', exact: true }).click();
  await p.getByText('모의 접수됨 · 모의 전송 시도 1회', { exact: true }).waitFor();
  result.checks.push(
    'Simulation enqueue is idempotent and UI starts exactly one network-free submission'
  );
  await p.reload();
  await p.getByRole('button', { name: '게시 준비함', exact: true }).click();
  await p.getByText('모의 접수됨 · 모의 전송 시도 1회', { exact: true }).waitFor();
  assert.equal(
    (await (await b.request.get(base + '/api/cora/publications/simulation')).json()).jobs.length,
    0
  );
  assert.equal(
    (await post(b, '/api/cora/publications/simulation', { action: 'tick', id: qid })).status(),
    404
  );
  assert.equal(
    (await b.request.get(base + '/api/cora/publications/simulation?id=' + qid)).status(),
    404
  );
  result.checks.push(
    'Queue persists across page reload; another account cannot advance or read job history'
  );
  await new Promise(r => setTimeout(r, 10100));
  await p.getByRole('button', { name: '모의 단계 실행', exact: true }).click();
  await p.getByText('모의 완료 (실제 게시 아님) · 모의 전송 시도 1회', { exact: true }).waitFor();
  const events = (
    await (await a.request.get(base + '/api/cora/publications/simulation?id=' + qid)).json()
  ).events;
  assert.equal(events.at(-1).state, 'published');
  await p.screenshot({ path: path.join(out, 'simulation-completed.png'), fullPage: true });
  result.checks.push(
    'After polling interval UI reconciles to explicit simulated completion and keeps audit events'
  );
  const project = (
    await (await a.request.get(base + '/api/cora/projects/' + review.project_id)).json()
  ).project;
  const change = await a.request.put(base + '/api/cora/projects/' + review.project_id, {
    headers: { Origin: base },
    data: { ...project, caption: 'Changed after approval', version: 1 },
  });
  assert.equal(change.status(), 200, await change.text());
  await p.getByRole('button', { name: '게시 준비 새로고침' }).click();
  await p.getByText('재검토 필요 · 현재 원본 v2', { exact: true }).waitFor();
  data = await (await a.request.get(base + '/api/cora/publications')).json();
  assert.equal(data.publications[0].caption, job.caption);
  assert.equal(data.publications[0].effectiveStatus, 'needs_review');
  result.checks.push('Editing source requires re-review and preserves prepared caption');
  await p.screenshot({ path: path.join(out, 'needs-review.png'), fullPage: true });
  await p.getByRole('button', { name: '게시 준비 취소', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '게시 준비를 취소' }).waitFor();
  assert.equal(
    (await (await a.request.get(base + '/api/cora/publications')).json()).publications[0]
      .effectiveStatus,
    'cancelled'
  );
  result.checks.push('Owner cancels prepared job through UI');
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'queue-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
