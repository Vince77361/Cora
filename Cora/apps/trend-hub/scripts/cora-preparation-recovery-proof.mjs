#!/usr/bin/env node
/** Synthetic existing batch only. Zero AI calls, no network outside localhost, no SNS writes. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
const require = createRequire(import.meta.url),
  { chromium } = require(
    process.env.CORA_PLAYWRIGHT_MODULE ||
      '/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
  );
const base = process.env.CORA_BASE_URL,
  out = process.env.CORA_PROOF_DIR,
  dbdir = process.env.CORA_PROOF_DB;
if (
  !out ||
  !dbdir?.startsWith('/tmp/cora-client-proof-') ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(base ?? '')
)
  throw new Error('Synthetic localhost proof database required.');
const db = new DatabaseSync(path.join(dbdir, 'studio.sqlite'), { readOnly: true }),
  email = db
    .prepare(
      "SELECT email FROM users WHERE email LIKE 'preparation-%@synthetic.test' ORDER BY rowid DESC LIMIT 1"
    )
    .get()?.email;
db.close();
if (!email) throw new Error('Run the synthetic preparation proof first.');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true }),
  ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  page = await ctx.newPage(),
  checks = [],
  errors = [];
let step = 'setup';
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
await ctx.route('**/*', r =>
  new URL(r.request().url()).origin === base ? r.continue() : r.abort()
);
const api = async (url, data, method = data ? 'POST' : 'GET') => {
  const r = await ctx.request.fetch(base + '/api/cora' + url, {
    method,
    headers: { Origin: base, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  return { status: r.status(), value: await r.json() };
};
const status = text => page.getByRole('status').filter({ hasText: text }).first().waitFor();
const ok = () => checks.push({ step, passed: true });
try {
  const login = await api('/session', { mode: 'login', email, password: 'synthetic-password-123' });
  assert.equal(login.status, 200);
  const actorId = login.value.user.id,
    clients = (await api('/clients')).value.clients,
    clientId = (clients.find(c => c.name === '합성 실무 독서모임') ?? clients[0]).id;
  const get = async () => (await api('/preparation?clientId=' + clientId)).value;
  step = 'third real generation succeeded, complete persisted batch and scoped memory';
  let state = await get();
  assert.equal(state.items.length, 4);
  assert.equal(state.runs.filter(r => r.state === 'succeeded').length, 3);
  assert.equal(state.runs.filter(r => r.state === 'failed').length, 0);
  assert.equal(state.calls, 3);
  assert.equal(state.memory.length, 2);
  ok();
  await page.goto(base + '/prepare');
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('고객사 선택', { exact: true }).selectOption(clientId);
  await page.getByLabel('후보 필터').selectOption('all');
  await page.getByRole('button', { name: '내용·편집 열기', exact: true }).first().click();
  await page.getByLabel('콘텐츠 제목', { exact: true }).waitFor();
  const item = state.items[0],
    projectId = item.project.id,
    originalTitle = item.project.idea,
    baseVersion = item.project.version;
  step =
    'unsaved brand, production, source, caption and feedback survive reload through server recovery';
  const marker = '합성 복구 검수 ' + Date.now(),
    voice = '복구한 브랜드 말투',
    material = '복구한 사실 자료입니다. 독서모임의 실제 입력으로만 구성합니다.';
  await page.getByLabel('말투', { exact: true }).fill(voice);
  await page.getByLabel('확인 가능한 사실 자료', { exact: true }).fill(material);
  await page.getByLabel('콘텐츠 제목', { exact: true }).fill(marker);
  await page.getByLabel('게시 캡션', { exact: true }).fill('복구할 캡션');
  await page.getByLabel('고칠 이유와 원하는 결과', { exact: true }).fill('복구한 피드백');
  await page.getByText('새 소재 보관하기', { exact: true }).click();
  await page.getByLabel('자료 이름', { exact: true }).fill('복구할 원문');
  await page.getByLabel('원문 사실 자료', { exact: true }).fill('작성 중 원문입니다.');
  await page.getByLabel('출처 HTTPS 링크', { exact: true }).fill('https://example.com/source');
  await page.getByRole('button', { name: '지금 초안 보관', exact: true }).click();
  await status('복구용 초안 보관됨');
  const draft = (await api('/recovery?actorId=' + actorId)).value.drafts.find(
    d => d.title === marker
  );
  assert.ok(draft);
  assert.equal((await get()).items[0].project.idea, originalTitle);
  await page.reload();
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByText(/복구 가능한 초안 \d+개/).click();
  const row = page
    .getByRole('region', { name: '미저장 초안 복구' })
    .locator('div')
    .filter({ has: page.locator('b').filter({ hasText: marker }) })
    .filter({ has: page.getByRole('button', { name: '초안 복구', exact: true }) })
    .first();
  await row.getByRole('button', { name: '초안 복구', exact: true }).click();
  await status('자동 제작 입력을 복구했습니다');
  assert.equal(await page.getByLabel('말투', { exact: true }).inputValue(), voice);
  assert.equal(
    await page.getByLabel('확인 가능한 사실 자료', { exact: true }).inputValue(),
    material
  );
  assert.equal(await page.getByLabel('콘텐츠 제목', { exact: true }).inputValue(), marker);
  assert.equal(await page.getByLabel('게시 캡션', { exact: true }).inputValue(), '복구할 캡션');
  assert.equal(
    await page.getByLabel('고칠 이유와 원하는 결과', { exact: true }).inputValue(),
    '복구한 피드백'
  );
  await page.getByText('새 소재 보관하기', { exact: true }).click();
  assert.equal(
    await page.getByLabel('원문 사실 자료', { exact: true }).inputValue(),
    '작성 중 원문입니다.'
  );
  ok();
  step = 'saving one section preserves unsaved changes in the other sections';
  await page.getByRole('button', { name: '브랜드 저장', exact: true }).click();
  await status('브랜드 규칙을 저장');
  assert.equal(await page.getByLabel('콘텐츠 제목', { exact: true }).inputValue(), marker);
  assert.equal(
    await page.getByLabel('확인 가능한 사실 자료', { exact: true }).inputValue(),
    material
  );
  await page.getByRole('button', { name: '제작 설정 저장', exact: true }).click();
  await status('제작 설정을 저장');
  assert.equal(await page.getByLabel('게시 캡션', { exact: true }).inputValue(), '복구할 캡션');
  await page.getByRole('button', { name: '직접 편집 저장', exact: true }).click();
  await status('수정본을 저장');
  assert.equal((await get()).items[0].project.caption, '복구할 캡션');
  assert.equal(
    await page.getByLabel('원문 사실 자료', { exact: true }).inputValue(),
    '작성 중 원문입니다.'
  );
  ok();
  step = 'version comparison is read-only, restoring creates an editable draft and a new version';
  const firstVersion = (
    await api('/revisions', {
      action: 'restore',
      projectId,
      version: 1,
      currentVersion: (await get()).items[0].project.version,
    })
  ).value.draft;
  await page.getByText('수정 이력·이전 버전 비교', { exact: true }).click();
  await page.getByRole('button', { name: '버전 1 비교', exact: true }).click();
  await page.getByRole('button', { name: '비교한 버전을 편집 초안으로', exact: true }).waitFor();
  const before = (await get()).items[0].project.version;
  assert.equal(before, baseVersion + 1);
  assert.ok(await page.getByText('왼쪽: 버전 1', { exact: false }).count());
  await page.getByRole('button', { name: '비교한 버전을 편집 초안으로', exact: true }).click();
  await status('이전 내용을 편집 초안으로 불러');
  assert.equal(
    await page.getByLabel('콘텐츠 제목', { exact: true }).inputValue(),
    firstVersion.idea
  );
  assert.equal((await get()).items[0].project.version, before);
  await page.getByRole('button', { name: '직접 편집 저장', exact: true }).click();
  await status('수정본을 저장');
  assert.equal((await get()).items[0].project.version, baseVersion + 2);
  await page.screenshot({ path: path.join(out, '01_복구_버전비교.png'), fullPage: true });
  ok();
  step = 'exact candidate opens full design editor and PNG download';
  await page.getByRole('button', { name: '이 콘텐츠 디자인·검토·PNG 출력', exact: true }).click();
  await page.waitForURL('**/studio?**');
  await page.getByLabel('카드 제목', { exact: true }).waitFor();
  state = await get();
  assert.equal(
    await page.getByLabel('카드 제목', { exact: true }).inputValue(),
    state.items[0].project.slides[0].headline
  );
  assert.equal(await page.getByLabel('작업 고객사', { exact: true }).inputValue(), clientId);
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PNG 묶음 내보내기 ↓', exact: true }).click();
  const png = await dl;
  await png.saveAs(path.join(out, '출력_카드_묶음.zip'));
  await page.screenshot({ path: path.join(out, '02_디자인_직접연결.png'), fullPage: true });
  ok();
  step =
    'client-granted reviewer approves the exact saved version; publication preparation never posts';
  const reviewer = await browser.newContext(),
    reviewerEmail = 'reviewer-' + Date.now() + '@synthetic.test';
  const reviewerApi = async (url, data) => {
    const r = await reviewer.request.fetch(base + '/api/cora' + url, {
      method: data ? 'POST' : 'GET',
      headers: { Origin: base, ...(data ? { 'Content-Type': 'application/json' } : {}) },
      ...(data ? { data } : {}),
    });
    return { status: r.status(), value: await r.json() };
  };
  assert.equal(
    (
      await reviewerApi('/session', {
        mode: 'signup',
        email: reviewerEmail,
        password: 'synthetic-password-123',
      })
    ).status,
    200
  );
  const invited = await api('/team', {
    action: 'invite',
    email: reviewerEmail,
    role: 'reviewer',
    clientIds: [clientId],
  });
  assert.equal(invited.status, 201);
  const invitation = (await reviewerApi('/team')).value.memberships[0];
  assert.equal(
    (
      await reviewerApi('/team', {
        action: 'accept',
        id: invitation.id,
        version: invitation.version,
      })
    ).status,
    200
  );
  await page.getByLabel('검토자 이메일', { exact: true }).fill(reviewerEmail);
  await page.getByRole('button', { name: '저장한 버전 검토 요청', exact: true }).click();
  await status('검토를 요청했습니다');
  const review = (await reviewerApi('/reviews')).value.reviews.find(
    r => r.project_id === projectId
  );
  assert.ok(review);
  assert.equal(
    (
      await reviewerApi('/reviews', {
        action: 'decide',
        id: review.id,
        status: 'approved',
        comment: '합성 검수 승인',
      })
    ).status,
    200
  );
  const secondClient = (await api('/clients', { name: '다른 합성 고객사', accent: '#205b4a' }))
    .value.client;
  const member = (await api('/team')).value.members.find(m => m.memberEmail === reviewerEmail);
  assert.equal(
    (
      await api('/team', {
        action: 'update',
        id: member.id,
        version: member.version,
        role: 'reviewer',
        clientIds: [clientId, secondClient.id],
      })
    ).status,
    200
  );
  const { brandRules, ...secondDraft } = state.items[0].project;
  const secondProject = (
    await api('/projects', {
      ...secondDraft,
      clientId: secondClient.id,
      idea: '다른 고객사의 검토 대상',
    })
  ).value.project;
  assert.ok(secondProject);
  const secondReview = (
    await api('/reviews', {
      action: 'request',
      projectId: secondProject.id,
      version: secondProject.version,
      email: reviewerEmail,
    })
  ).value.review;
  assert.equal(
    (
      await reviewerApi('/reviews', {
        action: 'decide',
        id: secondReview.id,
        status: 'approved',
        comment: '다른 합성 고객사 승인',
      })
    ).status,
    200
  );
  await page.goto(base + '/studio?' + new URLSearchParams({ clientId, view: 'publications' }));
  await page.getByLabel('승인된 저장 버전', { exact: true }).selectOption(review.id);
  assert.equal(
    await page
      .locator('select[aria-label="승인된 저장 버전"] option[value="' + secondReview.id + '"]')
      .count(),
    0
  );
  checks.push({
    step: 'other-client approval excluded from selected-client publication screen',
    passed: true,
  });
  await page.getByLabel('게시 대상 계정 메모', { exact: true }).fill('synthetic-only-no-post');
  await page.getByRole('button', { name: '승인본으로 게시 준비 저장', exact: true }).click();
  await status('게시 준비');
  let pubs = (await api('/publications')).value;
  assert.equal(pubs.livePublishing, false);
  assert.ok(
    pubs.publications.some(
      p => p.reviewId === review.id && p.effectiveStatus === 'awaiting_connection'
    )
  );
  const latest = (await get()).items[0];
  assert.equal(
    (
      await api('/preparation', {
        action: 'edit',
        clientId,
        itemId: latest.id,
        version: latest.project.version,
        patch: { caption: '승인 이후 합성 수정' },
      })
    ).status,
    200
  );
  pubs = (await api('/publications')).value;
  assert.equal(
    pubs.publications.find(p => p.reviewId === review.id).effectiveStatus,
    'needs_review'
  );
  assert.equal(
    (
      await api('/publications', {
        action: 'prepare',
        reviewId: review.id,
        accountLabel: 'synthetic-only-no-post',
      })
    ).status,
    400
  );
  await reviewer.close();
  ok();
  step =
    'brand navigation maintains the same client across advertising, analytics, account connection and operations';
  for (const [view, heading] of [
    ['ads', '1. 광고가 올라갈 계정의 평소 모습'],
    ['performance', '내 게시물 성과에서 다음 실험 찾기'],
    ['connections', '고객사 Instagram 연결'],
    ['reviews', null],
    ['publications', null],
    ['settings', null],
  ]) {
    await page.goto(base + '/studio?' + new URLSearchParams({ clientId, view }));
    await page.getByLabel('작업 고객사', { exact: true }).waitFor();
    await page.waitForFunction(
      id => document.querySelector('select[aria-label="작업 고객사"]')?.value === id,
      clientId
    );
    if (heading) await page.getByRole('heading', { name: heading, exact: true }).waitFor();
    assert.equal(await page.getByLabel('작업 고객사', { exact: true }).inputValue(), clientId);
    checks.push({ step: 'same-client destination ' + view, passed: true });
  }
  step = 'CSV diagnosis saves real supplied metrics and exposes limits';
  await page.goto(base + '/studio?' + new URLSearchParams({ clientId, view: 'performance' }));
  await page
    .getByLabel('CSV 데이터', { exact: true })
    .fill(
      'date,title,reach,saves,likes,comments\n2026-10-01,실무 팁,1000,20,50,5\n2026-10-02,다음 질문,500,15,20,2'
    );
  await page.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await status('분석 결과를 저장');
  assert.ok(
    await page.getByRole('heading', { name: '다음 콘텐츠에 적용할 제안', exact: true }).count()
  );
  ok();
  step =
    'account changed in another tab rejects account-bound client creation and preparation reads';
  await page.goto(base + '/prepare');
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('고객사 선택', { exact: true }).selectOption(clientId);
  await api('/session', {
    mode: 'signup',
    email: 'changed-' + Date.now() + '@synthetic.test',
    password: 'synthetic-password-123',
  });
  assert.equal(
    (await api('/clients', { actorId, name: '차단되어야 함', accent: '#205b4a' })).status,
    409
  );
  assert.equal(
    (await api('/preparation?clientId=' + clientId + '&actorId=' + actorId)).status,
    409
  );
  assert.equal(
    (await api('/revisions?projectId=' + projectId + '&actorId=' + actorId)).status,
    409
  );
  assert.equal((await api('/clients')).value.clients.length, 0);
  await page.getByRole('button', { name: '브랜드 저장', exact: true }).click();
  await page.getByRole('heading', { name: '작업실 로그인', exact: true }).waitFor();
  assert.equal(await page.getByLabel('브랜드 이름', { exact: true }).count(), 0);
  ok();
  await api('/session', { mode: 'login', email, password: 'synthetic-password-123' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '/prepare');
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(out, '03_모바일_결과함.png'), fullPage: true });
  assert.equal(errors.length, 0);
  checks.push({ step: 'mobile layout and browser errors', passed: true });
  await writeFile(
    path.join(out, 'browser.json'),
    JSON.stringify(
      {
        passed: true,
        checks,
        errors,
        actualAI: 0,
        actualSNS: 0,
        syntheticOnly: true,
        clientId,
        projectId,
      },
      null,
      2
    )
  );
  console.log(JSON.stringify({ passed: true, checks: checks.length, actualAI: 0, actualSNS: 0 }));
} catch (e) {
  await page.screenshot({ path: path.join(out, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(
    path.join(out, 'failure.json'),
    JSON.stringify({ step, error: e.message, checks, errors, actualAI: 0 }, null, 2)
  );
  throw e;
} finally {
  await browser.close();
}
