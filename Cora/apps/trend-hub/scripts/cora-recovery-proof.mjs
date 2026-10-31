#!/usr/bin/env node
// Synthetic browser/API proof. Never calls AI, Meta, publishing or external messages.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
const require = createRequire(import.meta.url),
  { chromium } = require(
    process.env.CORA_PLAYWRIGHT_MODULE ||
      '/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
  );
const base = process.env.CORA_BASE_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR;
if (!out) throw new Error('Set CORA_PROOF_DIR. Use an isolated synthetic database.');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true }),
  ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  page = await ctx.newPage();
const checks = [],
  errors = [];
let step = 'initial';
page.on('pageerror', e => errors.push(e.message));
page.on('dialog', d => d.accept());
const check = (name, detail) => checks.push({ name, passed: true, detail });
async function api(url, data, context = ctx, method = data ? 'POST' : 'GET', origin = base) {
  const r = await context.request.fetch(base + '/api/cora' + url, {
    method,
    headers: { Origin: origin, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  return { status: r.status(), value: await r.json() };
}
async function list() {
  const r = await api('/recovery');
  assert.equal(r.status, 200);
  return r.value.drafts;
}
async function held() {
  await page
    .locator('[aria-label="미저장 초안 복구"]')
    .getByRole('status')
    .filter({ hasText: '복구용 초안 보관됨' })
    .waitFor();
}
async function recoverFirst(kind) {
  const drafts = (await list()).filter(d => d.kind === kind);
  assert.ok(drafts.length);
  const d = drafts[0];
  await page.locator('summary').filter({ hasText: '복구 가능한 초안' }).click();
  const row = page
    .locator('[aria-label="미저장 초안 복구"]')
    .locator('div')
    .filter({ has: page.locator('b').filter({ hasText: d.title }) })
    .filter({ has: page.getByRole('button', { name: '초안 복구', exact: true }) })
    .first();
  await row.getByRole('button', { name: '초안 복구', exact: true }).click();
  await page
    .getByRole('status')
    .filter({
      hasText:
        kind === 'brief'
          ? '제작 자료를 복구했습니다.'
          : /초안을 (새 사본으로 )?복구했습니다|저장본이 다른 창에서/,
    })
    .waitFor();
  return d;
}
try {
  step = 'brief survives reload with explicit recovery';
  await page.goto(base + '/studio');
  await page
    .getByLabel('이메일', { exact: true })
    .fill('recover-' + Date.now() + '@synthetic.test');
  await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-password-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: '가상 자료로 제작해 보기', exact: true }).click();
  await page
    .getByLabel('소개 자료 또는 전달할 내용')
    .fill('입력 단계부터 복구할 합성 자료입니다.\n매주 목요일에 책을 읽습니다.');
  await page.getByRole('button', { name: '지금 초안 보관', exact: true }).click();
  await held();
  await page.reload();
  await page.getByRole('button', { name: '이번 주 제작', exact: true }).click();
  assert.equal(await page.getByLabel('소개 자료 또는 전달할 내용').inputValue(), '');
  await recoverFirst('brief');
  assert.match(await page.getByLabel('소개 자료 또는 전달할 내용').inputValue(), /입력 단계부터/);
  check(step);
  step = 'cards, caption and design survive reload without browser storage';
  await page.getByRole('button', { name: '소재 방향 살펴보기' }).click();
  await page.getByRole('button', { name: '이 방향으로 만들기' }).first().click();
  await page.getByLabel('카드 제목', { exact: true }).fill('새로고침 복구 제목');
  await page.getByLabel('함께 올릴 캡션', { exact: true }).fill('복구할 미저장 캡션');
  await page.getByLabel('카드 비율', { exact: true }).selectOption('1:1');
  await page.getByLabel('디자인 템플릿', { exact: true }).selectOption('bold');
  await page.getByRole('button', { name: '지금 초안 보관', exact: true }).click();
  await held();
  assert.equal((await api('/projects')).value.projects.length, 0);
  await page.reload();
  await recoverFirst('cards');
  assert.equal(
    await page.getByLabel('카드 제목', { exact: true }).inputValue(),
    '새로고침 복구 제목'
  );
  assert.equal(
    await page.getByLabel('함께 올릴 캡션', { exact: true }).inputValue(),
    '복구할 미저장 캡션'
  );
  assert.equal(await page.getByLabel('카드 비율', { exact: true }).inputValue(), '1:1');
  const stored = await page.evaluate(() => ({
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
  }));
  assert.ok(!JSON.stringify(stored).includes('복구할 미저장 캡션'));
  await page.screenshot({ path: path.join(out, '미저장_초안_복구.png'), fullPage: true });
  check(step, { browserStorageContent: false });
  step = 'an old autosave acknowledgement cannot claim latest edits are safe';
  let releaseFirst, releaseSecond, firstStarted, secondStarted;
  const firstGate = new Promise(r => (releaseFirst = r)),
    secondGate = new Promise(r => (releaseSecond = r)),
    firstHit = new Promise(r => (firstStarted = r)),
    secondHit = new Promise(r => (secondStarted = r));
  let writeCount = 0;
  await page.route('**/api/cora/recovery', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().action === 'put') {
      writeCount++;
      if (writeCount === 1) {
        firstStarted();
        await firstGate;
      }
      if (writeCount === 2) {
        secondStarted();
        await secondGate;
      }
    }
    await route.continue();
  });
  await page.getByLabel('카드 제목', { exact: true }).fill('지연 응답 전 제목');
  await firstHit;
  await page
    .getByLabel('함께 올릴 캡션', { exact: true })
    .fill('복구할 미저장 캡션 · 가장 최신 변경');
  releaseFirst();
  await secondHit;
  assert.ok(
    !(
      await page.locator('[aria-label="미저장 초안 복구"]').getByRole('status').innerText()
    ).includes('복구용 초안 보관됨')
  );
  releaseSecond();
  await held();
  await page.unroute('**/api/cora/recovery');
  const currentCards = (await list()).filter(d => d.kind === 'cards'),
    snapshots = [];
  for (const d of currentCards)
    snapshots.push((await api('/recovery?id=' + d.id)).value.draft.payload);
  assert.ok(snapshots.some(p => p.draft.caption.includes('가장 최신 변경')));
  check(step);
  step = 'manual save retires recovery and preserves saved work';
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const projectId = (await api('/projects')).value.projects[0].id;
  assert.equal((await list()).filter(d => d.kind === 'cards').length, 0);
  check(step);
  step = 'failed manual save leaves a recoverable snapshot';
  await page.getByLabel('카드 제목', { exact: true }).fill('저장 실패에도 남는 초안');
  await page.route('**/api/cora/projects/' + projectId, route =>
    route.request().method() === 'PUT'
      ? route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'synthetic save failure' }),
        })
      : route.continue()
  );
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'synthetic save failure' }).waitFor();
  assert.equal((await api('/projects/' + projectId)).value.project.version, 1);
  assert.ok((await list()).some(d => d.kind === 'cards'));
  await page.unroute('**/api/cora/projects/' + projectId);
  await page.reload();
  await recoverFirst('cards');
  assert.equal(
    await page.getByLabel('카드 제목', { exact: true }).inputValue(),
    '저장 실패에도 남는 초안'
  );
  check(step);
  step = 'stale recovered version conflicts, saved content remains unchanged';
  const saved = (await api('/projects/' + projectId)).value.project;
  assert.equal(
    (
      await api(
        '/projects/' + projectId,
        { ...saved, caption: 'saved in another tab', version: saved.version },
        ctx,
        'PUT'
      )
    ).status,
    200
  );
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: '다른 창에서 수정' }).waitFor();
  assert.equal((await api('/projects/' + projectId)).value.project.caption, 'saved in another tab');
  check(step);
  step = 'separate browser tabs keep distinct recoveries';
  const second = await ctx.newPage();
  second.on('dialog', d => d.accept());
  await second.goto(base + '/studio');
  await second.getByRole('button', { name: '이번 주 제작', exact: true }).click();
  await second.getByRole('button', { name: '저장한 콘텐츠', exact: true }).click();
  await second.getByRole('button').filter({ hasText: '저장본 v2' }).click();
  await second.getByLabel('카드 제목', { exact: true }).fill('독립 탭 두 번째 내용');
  await second.getByRole('button', { name: '지금 초안 보관', exact: true }).click();
  await second
    .locator('[aria-label="미저장 초안 복구"]')
    .getByRole('status')
    .filter({ hasText: '복구용 초안 보관됨' })
    .waitFor();
  const cardEntries = (await list()).filter(d => d.kind === 'cards');
  assert.ok(cardEntries.length >= 2);
  const recovered = [];
  for (const d of cardEntries)
    recovered.push(
      (await api('/recovery?id=' + d.id)).value.draft.payload.draft.slides[0].headline
    );
  assert.ok(recovered.includes('독립 탭 두 번째 내용'));
  assert.ok(recovered.includes('저장 실패에도 남는 초안'));
  await second.close();
  check(step);
  step = 'edits during a manual save remain in the editor and the recovery snapshot';
  const concurrent = await ctx.newPage();
  concurrent.on('dialog', d => d.accept());
  await concurrent.goto(base + '/studio');
  await concurrent.getByRole('button', { name: '이번 주 제작', exact: true }).click();
  await concurrent.getByRole('button', { name: '저장한 콘텐츠', exact: true }).click();
  await concurrent.getByRole('button').filter({ hasText: '저장본 v2' }).click();
  await concurrent.getByLabel('카드 제목', { exact: true }).fill('동시 저장 시험');
  let releasePut, putStarted;
  const putGate = new Promise(r => (releasePut = r)),
    putHit = new Promise(r => (putStarted = r));
  await concurrent.route('**/api/cora/projects/' + projectId, async route => {
    if (route.request().method() === 'PUT') {
      putStarted();
      await putGate;
    }
    await route.continue();
  });
  await concurrent.getByRole('button', { name: '작업 저장', exact: true }).click();
  await putHit;
  await concurrent.getByLabel('카드 비율', { exact: true }).selectOption('4:5');
  releasePut();
  await concurrent.getByRole('status').filter({ hasText: '버전 3 저장 완료' }).waitFor();
  assert.equal(await concurrent.getByLabel('카드 비율', { exact: true }).inputValue(), '4:5');
  assert.equal((await api('/projects/' + projectId)).value.project.design.ratio, '1:1');
  await concurrent
    .locator('[aria-label="미저장 초안 복구"]')
    .getByRole('status')
    .filter({ hasText: '복구용 초안 보관됨' })
    .waitFor();
  const remaining = (await list()).filter(d => d.kind === 'cards');
  let found = false;
  for (const entry of remaining) {
    const p = (await api('/recovery?id=' + entry.id)).value.draft.payload;
    if (p.source?.version === 3 && p.draft.design.ratio === '4:5') found = true;
  }
  assert.ok(found);
  await concurrent.close();
  check(step);
  step = 'different user, stale browser actor and bad origin cannot access or save recovery';
  const me = (await api('/session')).value.user,
    other = await browser.newContext();
  const joined = await api(
      '/session',
      {
        mode: 'signup',
        email: 'other-' + Date.now() + '@synthetic.test',
        password: 'synthetic-password-123',
      },
      other
    ),
    entry = (await list()).find(d => d.kind === 'cards');
  assert.equal((await api('/recovery?id=' + entry.id, undefined, other)).status, 404);
  assert.equal((await api('/recovery?actorId=' + me.id, undefined, other)).status, 409);
  assert.equal((await api('/recovery')).status, 200);
  const samplePayload = (await api('/recovery?id=' + entry.id)).value.draft.payload;
  assert.equal(
    (
      await api(
        '/recovery',
        { action: 'put', actorId: me.id, id: randomUUID(), version: null, payload: samplePayload },
        other
      )
    ).status,
    409
  );
  assert.equal(
    (
      await api(
        '/recovery',
        { action: 'put', actorId: me.id, id: randomUUID(), version: null, payload: samplePayload },
        ctx,
        'POST',
        'https://foreign.invalid'
      )
    ).status,
    403
  );
  assert.equal((await api('/recovery', undefined, other)).value.drafts.length, 0);
  await other.close();
  check(step, { staleActorRejected: true });
  step = 'logout checkpoints and a new login sees no former customer material';
  await page.getByRole('button', { name: '로그아웃', exact: true }).click();
  await page
    .getByLabel('이메일', { exact: true })
    .fill('new-user-' + Date.now() + '@synthetic.test');
  await page.getByLabel('비밀번호', { exact: true }).fill('synthetic-password-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('heading', { name: '고객사', exact: true }).waitFor();
  assert.equal((await list()).length, 0);
  assert.ok(!(await page.locator('body').innerText()).includes('저장 실패에도 남는 초안'));
  await page.getByRole('button', { name: '가상 자료로 제작해 보기', exact: true }).click();
  await page.getByRole('button', { name: '소재 방향 살펴보기' }).click();
  await page.getByRole('button', { name: '이 방향으로 만들기' }).first().click();
  assert.equal(
    await page.getByRole('button', { name: '실행 취소', exact: true }).isDisabled(),
    true
  );
  check(step, { undoHistoryReset: true });
  step = 'mobile recovery panel fits 390px viewport';
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  check(step);
  assert.deepEqual(errors, []);
  step = 'revoked client grants block recovery reads, writes and export at API boundary';
  const ownerCtx = await browser.newContext(),
    editorCtx = await browser.newContext();
  const ownerJoin = await api(
      '/session',
      {
        mode: 'signup',
        email: 'grant-owner-' + Date.now() + '@synthetic.test',
        password: 'synthetic-password-123',
      },
      ownerCtx
    ),
    editorJoin = await api(
      '/session',
      {
        mode: 'signup',
        email: 'grant-editor-' + Date.now() + '@synthetic.test',
        password: 'synthetic-password-123',
      },
      editorCtx
    );
  const ownerId = ownerJoin.value.user.id,
    editorId = editorJoin.value.user.id;
  const client = (await api('/clients', { name: 'private synthetic', accent: '#205b4a' }, ownerCtx))
    .value.client;
  const invited = (
    await api(
      '/team',
      {
        action: 'invite',
        email: editorJoin.value.user.email,
        role: 'editor',
        clientIds: [client.id],
      },
      ownerCtx
    )
  ).value.members[0];
  await api('/team', { action: 'accept', id: invited.id, version: invited.version }, editorCtx);
  const card = { ...samplePayload.draft, clientId: client.id };
  const grantedProject = (await api('/projects', card, ownerCtx)).value.project;
  const rid = randomUUID(),
    privatePayload = {
      kind: 'cards',
      draft: { ...card, caption: 'synthetic grant-bound recovery' },
      source: { projectId: grantedProject.id, version: grantedProject.version },
    };
  assert.equal(
    (
      await api(
        '/recovery',
        { action: 'put', actorId: editorId, id: rid, version: null, payload: privatePayload },
        editorCtx
      )
    ).status,
    200
  );
  const member = (await api('/team', undefined, ownerCtx)).value.members[0];
  assert.equal(
    (await api('/team', { action: 'remove', id: member.id, version: member.version }, ownerCtx))
      .status,
    200
  );
  assert.equal((await api('/recovery?id=' + rid, undefined, editorCtx)).status, 404);
  assert.equal(
    (
      await api(
        '/recovery',
        { action: 'put', actorId: editorId, id: rid, version: 1, payload: privatePayload },
        editorCtx
      )
    ).status,
    404
  );
  assert.equal((await api('/recovery', undefined, editorCtx)).value.drafts.length, 0);
  const exported = await api('/account', undefined, editorCtx);
  assert.equal(exported.status, 200);
  assert.ok(!JSON.stringify(exported.value).includes('synthetic grant-bound recovery'));
  await ownerCtx.close();
  await editorCtx.close();
  check(step);
  await writeFile(
    path.join(out, 'browser-api.json'),
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        checks,
        actual_AI: 0,
        actual_Meta: 0,
        actual_SNS: 0,
        pageErrors: errors,
      },
      null,
      2
    )
  );
  process.stdout.write(
    JSON.stringify({
      passed: checks.length,
      failed: 0,
      actual_AI: 0,
      actual_Meta: 0,
      actual_SNS: 0,
    }) + '\n'
  );
} catch (e) {
  await page.screenshot({ path: path.join(out, 'failure.png'), fullPage: true }).catch(() => {});
  await writeFile(
    path.join(out, 'failure.json'),
    JSON.stringify({ step, error: String(e), checks, pageErrors: errors }, null, 2)
  );
  throw new Error(step + ': ' + String(e));
} finally {
  await browser.close();
}
