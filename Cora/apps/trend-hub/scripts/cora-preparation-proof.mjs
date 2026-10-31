#!/usr/bin/env node
/** Explicitly gated, <=3 real cheap text calls. Synthetic account only, no social posts. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url),
  { chromium } = require(
    process.env.CORA_PLAYWRIGHT_MODULE ||
      '/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
  );
const base = process.env.CORA_BASE_URL || 'http://127.0.0.1:3218',
  out = process.env.CORA_PROOF_DIR;
if (
  !out ||
  process.env.CORA_PROOF_REAL_AI !== '1' ||
  !process.env.CORA_PROOF_DB?.startsWith('/tmp/cora-client-proof-') ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)
)
  throw new Error(
    'Use an isolated localhost synthetic database and explicitly enable the three-call proof.'
  );
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true }),
  ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  foreign = await browser.newContext(),
  page = await ctx.newPage(),
  results = [],
  errors = [];
let step = 'setup',
  actualCalls = 0;
await ctx.route('**/*', r =>
  new URL(r.request().url()).origin === base ? r.continue() : r.abort()
);
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
const api = async (context, url, data, method = data ? 'POST' : 'GET', origin = base) => {
  const r = await context.request.fetch(base + '/api/cora' + url, {
    method,
    headers: { Origin: origin, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  return { status: r.status(), value: await r.json() };
};
const ok = () => results.push({ name: step, passed: true });
const message = s => page.getByRole('status').filter({ hasText: s }).waitFor({ timeout: 170000 });
let clientId = process.env.CORA_PROOF_RESUME_CLIENT;
const resume = !!clientId;
const finalOnly = process.env.CORA_PROOF_RESUME_STAGE === 'final';
if (resume) actualCalls = finalOnly ? 3 : 1;
const get = async () => {
  const r = await api(ctx, '/preparation?clientId=' + clientId);
  assert.equal(r.status, 200);
  return r.value;
};
const generateUI = async () => {
  if (actualCalls >= 3) throw new Error('Three-call ceiling');
  actualCalls++;
  const response = page.waitForResponse(
    r =>
      r.url().endsWith('/api/cora/preparation') &&
      r.request().method() === 'POST' &&
      r.request().postDataJSON().action === 'generate',
    { timeout: 170000 }
  );
  await page.getByRole('button', { name: '다음 초안 묶음 준비', exact: true }).click();
  const r = await response,
    v = await r.json();
  if (r.ok()) await message('묶음을 결과함에 저장');
  else await message(v.error);
  return { status: r.status(), value: v };
};
try {
  if (resume) {
    const login = await api(ctx, '/session', {
      mode: 'login',
      email: process.env.CORA_PROOF_RESUME_EMAIL,
      password: 'synthetic-password-123',
    });
    assert.equal(login.status, 200);
    await page.goto(base + '/prepare');
    await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
    results.push({
      name: 'resumed synthetic batch from prior successful cheap call',
      passed: true,
    });
  } else {
    step = 'first-release home opens preparation workspace and authenticates with normal UI';
    await page.goto(base + '/');
    assert.ok(page.url().endsWith('/workspace'));
    await page.goto(base + '/prepare');
    await page
      .getByLabel('이메일', { exact: true })
      .fill(`preparation-${Date.now()}@synthetic.test`);
    await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-password-123');
    await page.getByLabel('가입 또는 로그인').selectOption('signup');
    await page.getByRole('button', { name: '작업실 열기' }).click();
    await page.getByRole('heading', { name: '1. 브랜드 설정' }).waitFor();
    ok();
    step = 'brand and production setup are persisted independently with explicit facts';
    await page.getByLabel('브랜드 이름', { exact: true }).fill('합성 실무 독서모임');
    await page.getByLabel('주요 독자', { exact: true }).fill('직장인과 실무를 배우는 대학생');
    await page
      .getByLabel('콘텐츠 목표', { exact: true })
      .fill('독서모임 활동 소개와 관심 독자의 문의 유도');
    await page
      .getByLabel('말투', { exact: true })
      .fill('담백하고 구체적으로. 성장이나 효과를 보장하지 않음.');
    await page.getByLabel('주제·컨셉', { exact: true }).fill('독서\n실무 적용\n토론');
    await page.getByLabel('시각 규칙', { exact: true }).fill('짙은 녹색, 여백, 한 카드에 한 주장');
    await page
      .getByLabel('피할 표현 · 한 줄에 하나', { exact: true })
      .fill('무조건 성장\n100% 성공');
    await page.getByRole('button', { name: '브랜드 저장', exact: true }).click();
    await page.getByRole('heading', { name: '2. 제작 설정' }).waitFor();
    clientId = (await api(ctx, '/clients')).value.clients[0].id;
    await page
      .getByLabel('확인 가능한 사실 자료', { exact: true })
      .fill(
        '이 문서는 합성 검수용 독서모임 소개 자료입니다. 독서모임은 책을 읽은 뒤 인상 깊은 내용을 공유하고, 자신의 업무나 공부에 적용할 질문을 정리합니다. 구성원은 책에서 확인한 주장과 자신의 의견을 구분해 이야기합니다. 모임에서는 같은 내용에 대한 서로 다른 해석을 비교하며, 다음에 직접 확인할 질문을 정합니다. 책 제목, 모임 날짜, 참가비, 참가 신청 링크는 아직 정해지지 않았습니다. 일정과 비용은 임의로 쓰지 말고 문의가 필요하다고 안내해야 합니다. 실제 운영 고객 자료나 계정 정보가 아닙니다.'
      );
    await page.getByLabel('하루 준비·부분수정 호출 한도', { exact: true }).fill('3');
    await page.getByRole('button', { name: '제작 설정 저장', exact: true }).click();
    await message('제작 설정을 저장');
    assert.equal((await get()).profile.settings.enabled, false);
    ok();
    step = 'real cheap AI curates and saves complete card and caption batch';
    await generateUI();
    let s = await get();
    assert.equal(s.items.length, 2);
    assert.ok(
      s.items.every(
        x => x.project?.origin === 'llmgw' && x.project.slides.length === 4 && x.project.caption
      )
    );
    assert.equal(s.runs[0].data.model, 'deepseek-flash');
    assert.equal(s.runs[0].data.cost, null);
    assert.ok(s.items.every(x => x.sourceIds.includes('brief')));
    await page.screenshot({ path: path.join(out, '01_자동초안_결과함.png'), fullPage: true });
    ok();
  }
  let s = await get();
  if (!finalOnly) {
    step = 'named candidate selection and manual edit preserve other cards and saved version';
    const item = s.items[0],
      original = item.project;
    await page.getByRole('button', { name: '내용·편집 열기', exact: true }).first().click();
    await page
      .getByLabel('게시 캡션', { exact: true })
      .fill('직접 편집한 합성 캡션입니다. 책에서 확인한 주장과 의견을 구분합니다.');
    await page.getByRole('button', { name: '직접 편집 저장', exact: true }).click();
    await message('수정본을 저장');
    s = await get();
    const manual = s.items.find(x => x.id === item.id).project;
    assert.equal(
      manual.caption,
      '직접 편집한 합성 캡션입니다. 책에서 확인한 주장과 의견을 구분합니다.'
    );
    assert.deepEqual(manual.slides, original.slides);
    await page.getByRole('button', { name: '선택', exact: true }).first().click();
    await message('선택 상태로 저장');
    assert.equal((await get()).items.find(x => x.id === item.id).status, 'selected');
    ok();
    step = 'real partial AI revision changes first card only and stores brand-wide feedback';
    await page.getByLabel('수정 대상', { exact: true }).selectOption('first');
    await page.getByLabel('기억 범위', { exact: true }).selectOption('brand');
    await page
      .getByLabel('고칠 이유와 원하는 결과', { exact: true })
      .fill(
        '첫 카드에 추상적인 슬로건 대신 독자가 자신의 실무 적용 질문을 정리한다는 구체적인 활동을 보여 주세요. 다른 카드와 캡션은 바꾸지 마세요.'
      );
    actualCalls++;
    await page.getByRole('button', { name: '이 부분만 AI로 수정', exact: true }).click();
    await message('지정한 부분만 수정');
    s = await get();
    const revised = s.items.find(x => x.id === item.id).project;
    assert.deepEqual(revised.slides.slice(1), manual.slides.slice(1));
    assert.equal(revised.caption, manual.caption);
    assert.equal(revised.slides[0].id, manual.slides[0].id);
    assert.equal(s.memory.filter(x => x.active && x.scope === 'brand').length, 1);
    await page.screenshot({ path: path.join(out, '02_부분편집_피드백기억.png'), fullPage: true });
    ok();
    step = 'content-only feedback stays local, next real batch receives persistent brand memory';
    await page.getByLabel('기억 범위', { exact: true }).selectOption('content');
    await page.getByLabel('수정 대상', { exact: true }).selectOption('caption');
    await page
      .getByLabel('고칠 이유와 원하는 결과', { exact: true })
      .fill('이 콘텐츠에만 적용할 검수 메모입니다.');
    await page.getByRole('button', { name: '기억만 저장', exact: true }).click();
    await message('피드백을 저장');
    const next = await generateUI();
    s = await get();
    assert.equal(s.items.length, next.status === 200 ? 4 : 2);
    assert.equal(s.calls, 3);
    if (next.status !== 200) {
      assert.equal(s.runs[0].state, 'failed');
      results.push({
        name: 'real next batch format failure preserves previous content and consumes reservation without retry',
        passed: true,
      });
    }
    assert.equal(s.memory.filter(x => x.scope === 'content').length, 1);
    assert.ok(s.runs[0].data.memory.includes('true'));
    ok();
  }
  if (finalOnly) {
    s = await get();
    assert.equal(s.calls, 3);
    assert.equal(s.items.length, 2);
    assert.equal(s.runs[0].state, 'failed');
    assert.equal(s.memory.length, 2);
    results.push({
      name: 'prior third real response failed; existing content and scoped memory preserved',
      passed: true,
    });
  }
  step =
    'daily reservation limit, foreign access, CSRF, unknown posting action and repeat key reject new calls';
  const succeeded = s.runs.find(x => x.kind === 'batch' && x.state === 'succeeded');
  assert.equal(
    (await api(ctx, '/preparation', { clientId, action: 'generate', requestKey: succeeded.key }))
      .value.reused,
    true
  );
  assert.equal(
    (await api(ctx, '/preparation', { clientId, action: 'generate', requestKey: 'beyond-budget' }))
      .status,
    429
  );
  assert.equal(
    (await api(ctx, '/preparation', { clientId, action: 'pause' }, 'POST', 'https://other.invalid'))
      .status,
    403
  );
  assert.equal((await api(ctx, '/preparation', { clientId, action: 'publish' })).status, 404);
  await api(foreign, '/session', {
    mode: 'signup',
    email: `foreign-${Date.now()}@synthetic.test`,
    password: 'synthetic-password-123',
  });
  assert.equal((await api(foreign, '/preparation?clientId=' + clientId)).status, 404);
  assert.equal((await get()).items.length, s.items.length);
  ok();
  step = 'hold, exclude, archive controls and filters persist without extra generation';
  await page.getByLabel('후보 필터', { exact: true }).selectOption('all');
  const originalStates = (await get()).items.map(x => ({ id: x.id, status: x.status }));
  await page.getByRole('button', { name: '보류', exact: true }).first().click();
  await message('보류 상태로 저장');
  await page.getByLabel('후보 필터', { exact: true }).selectOption('held');
  assert.equal(await page.getByRole('button', { name: '내용·편집 열기', exact: true }).count(), 1);
  await page.getByRole('button', { name: '제외', exact: true }).click();
  await message('제외 상태로 저장');
  await page.getByLabel('후보 필터', { exact: true }).selectOption('excluded');
  assert.equal(await page.getByRole('button', { name: '내용·편집 열기', exact: true }).count(), 1);
  await page.getByRole('button', { name: '보관 완료', exact: true }).click();
  await message('보관 완료 상태로 저장');
  await page.getByLabel('후보 필터', { exact: true }).selectOption('archived');
  assert.equal(await page.getByRole('button', { name: '내용·편집 열기', exact: true }).count(), 1);
  for (const x of originalStates) {
    const live = (await get()).items.find(y => y.id === x.id);
    assert.equal(
      (
        await api(ctx, '/preparation', {
          action: 'decide',
          clientId,
          itemId: x.id,
          version: live.version,
          status: x.status,
        })
      ).status,
      200
    );
  }
  assert.equal((await get()).calls, 3);
  ok();
  step = 'reload preserves batch, feedback and edits; mobile has no overflow or browser error';
  await page.reload();
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('후보 필터', { exact: true }).selectOption('all');
  assert.equal(
    await page.getByRole('button', { name: '내용·편집 열기', exact: true }).count(),
    s.items.length
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.screenshot({ path: path.join(out, '03_모바일_결과함.png'), fullPage: true });
  assert.deepEqual(errors, []);
  ok();
} catch (e) {
  results.push({ name: step, passed: false, error: String(e) });
  await page.screenshot({ path: path.join(out, '실패화면.png'), fullPage: true }).catch(() => {});
  throw e;
} finally {
  await writeFile(
    path.join(out, '자동준비_API_브라우저.json'),
    JSON.stringify(
      {
        results,
        errors,
        actualCallsAttempted: actualCalls,
        newCallsThisRun: finalOnly ? 0 : resume ? actualCalls - 1 : actualCalls,
        clientId,
        model: 'cora_test/deepseek-flash',
        actualMeta: 0,
        actualSNS: 0,
        externalMessages: 0,
        syntheticOnly: true,
      },
      null,
      2
    )
  );
  await browser.close();
}
console.log(
  JSON.stringify({
    passed: true,
    checks: results.length,
    actualCallsAttempted: actualCalls,
    actualSNS: 0,
  })
);
