// Browser proof for the durable scheduler: publication auto-progress, recipe schedule with AI gate, isolation, persistence. No paid AI call is made.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/scheduler';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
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
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-scheduler-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (ctx, url, data) => ctx.request.post(base + url, { headers: { Origin: base }, data });
const get = async (ctx, url) => (await ctx.request.get(base + url)).json();
try {
  const n = Date.now(),
    email = `sched-review-${n}@example.test`;
  await signup(p, `sched-owner-${n}@example.test`);
  await signup(q, email);
  // --- approved content -> prepared publication -> simulation queue (same path as queue proof)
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
  const review = (await get(a, '/api/cora/reviews')).reviews[0];
  assert.equal(
    (
      await post(b, '/api/cora/reviews', {
        action: 'decide',
        id: review.id,
        status: 'approved',
        comment: '예약 시험 승인',
      })
    ).status(),
    200
  );
  await p.getByRole('button', { name: '게시 준비함', exact: true }).click();
  await p.getByLabel('승인된 저장 버전').selectOption(review.id);
  await p.getByLabel('게시 대상 계정 메모').fill('Bookshop Instagram');
  await p.getByRole('button', { name: '승인본으로 게시 준비 저장' }).click();
  await p.getByRole('status').filter({ hasText: '승인 버전으로 게시 준비를 저장' }).waitFor();
  await p.getByRole('button', { name: '모의 큐 등록', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '모의 큐에 등록' }).waitFor();
  const qid = (await get(a, '/api/cora/publications/simulation')).jobs[0].id;
  // --- schedule auto progress through the UI; duplicate click keeps one job
  await p.getByRole('button', { name: '자동 진행 예약', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '자동 진행을 예약' }).waitFor();
  let sched = await get(a, '/api/cora/scheduler');
  assert.equal(sched.background, false);
  assert.equal(sched.jobs.length, 1);
  assert.equal(sched.jobs[0].kind, 'publication_tick');
  assert.equal(sched.jobs[0].refId, qid);
  assert.equal(sched.jobs[0].intervalMs, 10000);
  const jobId = sched.jobs[0].id;
  assert.equal(
    (
      await post(a, '/api/cora/scheduler', {
        action: 'schedule',
        kind: 'publication_tick',
        refId: qid,
      })
    ).status(),
    200
  );
  assert.equal((await get(a, '/api/cora/scheduler')).jobs.length, 1);
  result.checks.push(
    'UI schedules publication auto-progress; repeated schedule is idempotent; background flag reported off'
  );
  // --- other account cannot see, control or schedule against this user's queue
  assert.equal((await get(b, '/api/cora/scheduler')).jobs.length, 0);
  assert.equal(
    (await post(b, '/api/cora/scheduler', { action: 'cancel', id: jobId })).status(),
    200
  );
  assert.equal((await get(a, '/api/cora/scheduler')).jobs[0].state, 'active');
  assert.equal((await b.request.get(base + '/api/cora/scheduler?id=' + jobId)).status(), 404);
  assert.equal(
    (
      await post(b, '/api/cora/scheduler', {
        action: 'schedule',
        kind: 'publication_tick',
        refId: qid,
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await p.request.fetch(base + '/api/cora/scheduler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        data: { action: 'run-now' },
      })
    ).status(),
    403
  );
  result.checks.push(
    'Other account cannot list, cancel, read history or schedule; cross-origin POST rejected'
  );
  // --- manual run-now drives the queue: submit, then after the 10s poll interval, published -> job done
  await p.getByRole('button', { name: '실행 시각이 된 예약 지금 실행' }).first().click();
  await p.getByText('모의 접수됨 · 모의 전송 시도 1회', { exact: true }).waitFor();
  sched = await get(a, '/api/cora/scheduler');
  assert.equal(sched.jobs[0].state, 'active');
  assert.equal(sched.jobs[0].lastOutcome, 'ok');
  await p.getByRole('button', { name: '실행 시각이 된 예약 지금 실행' }).first().click();
  await p.getByRole('status').filter({ hasText: '지금 실행할 예약이 없습니다' }).waitFor();
  assert.equal((await get(a, '/api/cora/publications/simulation')).jobs[0].attempts, 1);
  result.checks.push('Run-now submits exactly once; running again before the slot does nothing');
  await p.reload();
  await p.getByRole('button', { name: '게시 준비함', exact: true }).click();
  await p.getByText('모의 접수됨 · 모의 전송 시도 1회', { exact: true }).waitFor();
  await new Promise(r => setTimeout(r, 10100));
  await p.getByRole('button', { name: '실행 시각이 된 예약 지금 실행' }).first().click();
  await p.getByText('모의 완료 (실제 게시 아님) · 모의 전송 시도 1회', { exact: true }).waitFor();
  sched = await get(a, '/api/cora/scheduler');
  assert.equal(sched.jobs[0].state, 'done');
  const runs = (await get(a, '/api/cora/scheduler?id=' + jobId)).runs;
  assert.equal(runs.length, 2);
  assert.equal(runs[0].outcome, 'completed');
  await p.getByRole('button', { name: '실행 기록' }).first().click();
  await p.getByText(/작업 종료 · 모의 게시 published/).waitFor();
  await p.screenshot({ path: path.join(out, 'publication-auto-done.png'), fullPage: true });
  result.checks.push(
    'Job persists across reload, reconciles to simulated completion and stops itself; run log visible in UI'
  );
  // --- recipe schedule: AI gate keeps the paid gateway untouched
  await p.reload();
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '자동화 레시피', exact: true }).click();
  await p.getByLabel('레시피 제목').fill('주간 신간 대본');
  await p.getByLabel('레시피 브랜드', { exact: true }).fill('책방');
  await p.getByLabel('반복할 지시').fill('매주 신간 소식으로 30초 대본을 작성해 주세요.');
  await p.getByRole('button', { name: '레시피 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: /저장/ }).waitFor();
  await p
    .getByLabel('이번 실행에 사용할 소재')
    .fill('책방 신간 소식: 이번 주 새로 들어온 책 세 권을 소개합니다.');
  await p.getByLabel('실행 결과 형식').selectOption('script');
  await p.getByLabel('반복 간격').selectOption('7');
  await p.getByRole('button', { name: '주기 실행 예약', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '반복 실행을 예약' }).waitFor();
  sched = await get(a, '/api/cora/scheduler');
  const recipeJob = sched.jobs.find(j => j.kind === 'recipe_run');
  assert.ok(recipeJob);
  assert.equal(recipeJob.intervalMs, 7 * 86400000);
  assert.equal(recipeJob.aiAllowed, false);
  const runsBefore = (await get(a, '/api/cora/workbench')).items.filter(
    i => i.kind === 'run'
  ).length;
  await p.getByRole('button', { name: '실행 시각이 된 예약 지금 실행' }).first().click();
  await p.getByRole('status').filter({ hasText: '예약 1건을 지금 실행' }).waitFor();
  sched = await get(a, '/api/cora/scheduler');
  const after = sched.jobs.find(j => j.id === recipeJob.id);
  assert.equal(after.lastOutcome, 'skipped');
  assert.equal(after.state, 'active');
  assert.equal(after.runAt, recipeJob.runAt + 7 * 86400000);
  assert.equal(
    (await get(a, '/api/cora/workbench')).items.filter(i => i.kind === 'run').length,
    runsBefore
  );
  const rr = (await get(a, '/api/cora/scheduler?id=' + recipeJob.id)).runs;
  assert.match(rr[0].detail, /허용하지 않았습니다/);
  result.checks.push(
    'Recipe schedule without AI permission is skipped to next weekly slot; no generation run recorded'
  );
  await p.getByRole('button', { name: 'AI 자동 호출 허용', exact: true }).click();
  await p.getByText(/AI 허용/).waitFor();
  assert.equal(
    (await get(a, '/api/cora/scheduler')).jobs.find(j => j.id === recipeJob.id).aiAllowed,
    true
  );
  await p.getByRole('button', { name: '일시정지', exact: true }).click();
  await p.getByText(/일시정지 · 7일마다/).waitFor();
  await p.getByRole('button', { name: '다시 시작', exact: true }).click();
  await p.getByText(/예약 중 · 7일마다/).waitFor();
  await p.getByRole('button', { name: '예약 취소', exact: true }).click();
  await p.getByText(/취소됨 · 7일마다/).waitFor();
  await p.screenshot({ path: path.join(out, 'recipe-schedule.png'), fullPage: true });
  result.checks.push(
    'Owner toggles AI permission, pauses, resumes and cancels the recipe schedule through the UI'
  );
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'scheduler-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
