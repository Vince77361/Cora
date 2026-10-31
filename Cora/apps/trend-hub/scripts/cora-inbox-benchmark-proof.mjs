#!/usr/bin/env node
/** Inspect existing synthetic results only; never calls a generation endpoint. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const { chromium } = createRequire(import.meta.url)(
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
  throw new Error('Use existing synthetic localhost DB only.');
const db = new DatabaseSync(path.join(dbdir, 'studio.sqlite'), { readOnly: true }),
  email = db
    .prepare(
      "SELECT email FROM users WHERE email LIKE 'preparation-%@synthetic.test' ORDER BY rowid DESC LIMIT 1"
    )
    .get()?.email;
db.close();
const browser = await chromium.launch({ headless: true }),
  ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  page = await ctx.newPage(),
  checks = [],
  errors = [];
await mkdir(out, { recursive: true });
page.on('pageerror', e => errors.push(e.message));
await ctx.route('**/*', r =>
  new URL(r.request().url()).origin === base ? r.continue() : r.abort()
);
const api = async (url, data) => {
  assert.ok(!['generate', 'revise'].includes(data?.action));
  const r = await ctx.request.fetch(base + '/api/cora' + url, {
    method: data ? 'POST' : 'GET',
    headers: { Origin: base, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  assert.ok(r.ok(), await r.text());
  return r.json();
};
let profile, clientId;
const ok = step => checks.push({ step, passed: true });
try {
  await api('/session', { mode: 'login', email, password: 'synthetic-password-123' });
  clientId = (await api('/clients')).clients.find(c => c.name === '합성 실무 독서모임').id;
  const original = await api('/preparation?clientId=' + clientId);
  profile = original.profile.settings;
  const p = original.items.find(i => i.project)?.project;
  assert.ok(p);
  await page.goto(base + '/prepare');
  await page.getByLabel('고객사 선택', { exact: true }).selectOption(clientId);
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('후보 필터').selectOption('all');
  const group = page.getByRole('group', { name: '콘텐츠 미리보기 ' + p.idea, exact: true }).first();
  await group.waitFor();
  await group.getByRole('button', { name: '다음 카드', exact: true }).click();
  assert.equal(await group.getByRole('heading').innerText(), p.slides[1].headline);
  await group.getByRole('button', { name: '이전 카드', exact: true }).click();
  assert.equal(await group.getByRole('heading').innerText(), p.slides[0].headline);
  ok('Full carousel can be read in inbox without editing or generating');
  await group.getByText('게시 캡션 보기', { exact: true }).click();
  assert.equal(await group.locator('details').first().locator('p').innerText(), p.caption);
  await group.getByText('제작 당시 자료·목표 보기', { exact: true }).click();
  assert.equal(await group.locator('pre').innerText(), p.brief.material);
  assert.ok(await group.getByText(p.brief.audience, { exact: true }).count());
  ok('Caption, audience, goal and actual saved source snapshot are visible before selection');
  await page.getByLabel('브랜드 이름', { exact: true }).fill('저장 전 합성 변경');
  assert.ok(
    await page
      .getByLabel('다음 묶음 준비 상태')
      .getByText('브랜드 설정을 먼저 저장해 주세요.', { exact: true })
      .count()
  );
  assert.equal(
    await page.getByRole('button', { name: '다음 초안 묶음 준비', exact: true }).isEnabled(),
    false
  );
  await page.getByLabel('브랜드 이름', { exact: true }).fill(original.client.name);
  ok('Unsaved brand explains why generation is disabled');
  let state = await api('/preparation?clientId=' + clientId);
  await api('/preparation', {
    action: 'settings',
    clientId,
    version: state.profile.version,
    settings: { ...profile, material: '', sourceIds: [], maxBacklog: 100 },
  });
  await page.reload();
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('고객사 선택', { exact: true }).selectOption(clientId);
  await page
    .getByLabel('다음 묶음 준비 상태')
    .getByText(/10자 이상/)
    .waitFor();
  assert.equal(
    await page.getByRole('button', { name: '다음 초안 묶음 준비', exact: true }).isEnabled(),
    false
  );
  ok('Missing facts have a visible remedy and block empty generation');
  state = await api('/preparation?clientId=' + clientId);
  await api('/preparation', {
    action: 'settings',
    clientId,
    version: state.profile.version,
    settings: {
      ...profile,
      material: '현재 자료만 바꾼 합성 사실 설명입니다.',
      sourceIds: [],
      maxBacklog: 1,
    },
  });
  await page.reload();
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('고객사 선택', { exact: true }).selectOption(clientId);
  await page
    .getByLabel('다음 묶음 준비 상태')
    .getByText(/재고 여유가 없습니다/)
    .waitFor();
  await page.getByLabel('후보 필터').selectOption('all');
  const snapshot = page
    .getByRole('group', { name: '콘텐츠 미리보기 ' + p.idea, exact: true })
    .first();
  await snapshot.getByText('제작 당시 자료·목표 보기', { exact: true }).click();
  assert.equal(await snapshot.locator('pre').innerText(), p.brief.material);
  ok('Inventory gives a remedy; changing current facts does not rewrite the generation snapshot');
  await page.screenshot({
    path: path.join(out, '01_전체미리보기_근거_준비상태.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole('heading', { name: '3. 콘텐츠 결과함' }).waitFor();
  await page.getByLabel('후보 필터').selectOption('all');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.equal(errors.length, 0);
  await page.screenshot({ path: path.join(out, '02_모바일미리보기.png'), fullPage: true });
  ok('Mobile preview has no horizontal overflow or browser errors');
  await writeFile(
    path.join(out, 'browser.json'),
    JSON.stringify(
      { passed: true, checks, errors, actualAI: 0, actualSNS: 0, competitorActualUse: false },
      null,
      2
    )
  );
  console.log(JSON.stringify({ passed: true, checks: checks.length, actualAI: 0 }));
} finally {
  if (profile && clientId) {
    const s = await api('/preparation?clientId=' + clientId);
    await api('/preparation', {
      action: 'settings',
      clientId,
      version: s.profile.version,
      settings: profile,
    });
  }
  await browser.close();
}
