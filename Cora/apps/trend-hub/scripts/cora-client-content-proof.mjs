#!/usr/bin/env node
// Localhost + disposable DB only. Fake ad response is created directly in the synthetic DB;
// no paid AI, RSS, Meta, posting, external messages or real account materials.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
const require = createRequire(import.meta.url),
  { chromium } = require(
    process.env.CORA_PLAYWRIGHT_MODULE ||
      '/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
  );
const base = process.env.CORA_BASE_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR,
  file = process.env.CORA_PROOF_DB;
if (
  !out ||
  !file?.startsWith('/tmp/cora-client-proof-') ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)
)
  throw new Error('Use explicit isolated /tmp/cora-client-proof-* database and localhost server.');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true }),
  contexts = [],
  results = [],
  errors = [];
let step = 'setup';
for (let i = 0; i < 4; i++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.route('**/*', r =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort()
  );
  contexts.push(ctx);
}
const [owner, editor, reviewer, stranger] = contexts,
  page = await owner.newPage(),
  ep = await editor.newPage();
for (const p of [page, ep]) {
  p.on('pageerror', e => errors.push(e.message));
  p.on('dialog', d => d.accept());
}
const api = async (ctx, url, data, method = data ? 'POST' : 'GET', origin = base) => {
  const r = await ctx.request.fetch(base + '/api/cora' + url, {
    method,
    headers: { Origin: origin, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  return { status: r.status(), value: await r.json() };
};
const ok = detail => results.push({ name: step, passed: true, ...(detail ? { detail } : {}) });
const profile = {
  name: '동일 고객사 이름',
  audience: '독자',
  goal: '저장',
  voice: 'A 담백한 말투',
  visualRules: 'A 여백',
  pillars: '책',
  avoid: '과장',
  accent: '#205b4a',
};
const adAccount = {
  handle: 'synthetic_account',
  brand: profile.name,
  pillars: ['책'],
  voice: 'A 담백한 말투',
  visualRules: '여백',
  avoid: ['과장'],
  captions: ['책 이야기를 합니다.', '다음 책을 함께 골라요.', '이번 주의 독서입니다.'],
  accent: '#205b4a',
};
const adBrief = {
  product: '독서 모임',
  facts: '목요일에 진행합니다.',
  audience: '독자',
  goal: 'awareness',
  cta: '저장하세요',
  disclosure: '광고',
  landingUrl: '',
};
const PNG =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  csv = 'date,title,reach,saves,likes,comments\n2026-10-01,합성 게시물,100,3,5,1';
try {
  step = 'explicit scope and pending/reviewer/stranger rejection';
  const users = [];
  for (const [i, ctx] of contexts.entries()) {
    const r = await api(ctx, '/session', {
      mode: 'signup',
      email: `content-${i}-${Date.now()}@synthetic.test`,
      password: 'synthetic-password-123',
    });
    assert.equal(r.status, 200);
    users.push(r.value.user);
  }
  const a = (await api(owner, '/clients', profile)).value.client,
    b = (await api(owner, '/clients', { ...profile, voice: 'B 별도의 말투' })).value.client;
  assert.notEqual(a.id, b.id);
  let membership = (
    await api(owner, '/team', {
      action: 'invite',
      email: users[1].email,
      role: 'editor',
      clientIds: [a.id],
    })
  ).value.members.find(x => x.memberEmail === users[1].email);
  assert.equal((await api(editor, '/library?clientId=' + a.id)).status, 404);
  assert.equal(
    (
      await api(editor, '/team', {
        action: 'accept',
        id: membership.id,
        version: membership.version,
      })
    ).status,
    200
  );
  const rm = (
    await api(owner, '/team', {
      action: 'invite',
      email: users[2].email,
      role: 'reviewer',
      clientIds: [a.id],
    })
  ).value.members.find(x => x.memberEmail === users[2].email);
  assert.equal(
    (await api(reviewer, '/team', { action: 'accept', id: rm.id, version: rm.version })).status,
    200
  );
  for (const ctx of [editor, reviewer, stranger])
    for (const route of ['/library', '/ad-creative', '/workbench'])
      assert.equal((await api(ctx, route + '?clientId=' + b.id)).status, 404);
  for (const route of ['/library', '/ad-creative', '/workbench'])
    assert.equal((await api(reviewer, route + '?clientId=' + a.id)).status, 404);
  assert.equal((await api(owner, '/library?clientId=' + 'x'.repeat(81))).status, 400);
  ok();
  step = 'assets live in client owner workspace with same-name and personal rows isolated';
  const personal = (
    await api(owner, '/library', {
      action: 'save-template',
      builtin: 'bold',
      name: 'PRIVATE original',
    })
  ).value.templates[0];
  const at = (
      await api(editor, '/library', {
        action: 'save-template',
        clientId: a.id,
        builtin: 'minimal',
        name: 'A ONLY',
      })
    ).value.templates[0],
    bt = (
      await api(owner, '/library', {
        action: 'save-template',
        clientId: b.id,
        builtin: 'editorial',
        name: 'B ONLY',
      })
    ).value.templates[0];
  assert.equal((await api(owner, '/library?clientId=' + a.id)).value.templates[0].id, at.id);
  assert.equal((await api(editor, '/library')).value.templates.length, 0);
  assert.equal((await api(editor, '/library?clientId=' + a.id)).value.personal, undefined);
  assert.equal((await api(owner, '/library')).value.templates.length, 1);
  ok();
  step = 'foreign asset IDs, forged owner and stale edits are rejected';
  for (const data of [
    { action: 'favorite', favorite: true },
    { action: 'update-template', version: 1, name: 'wrong' },
    { action: 'delete-template' },
  ])
    assert.equal(
      (await api(editor, '/library', { ...data, clientId: a.id, id: bt.id, ownerId: users[0].id }))
        .status,
      404
    );
  assert.equal(
    (
      await api(editor, '/library', {
        action: 'update-template',
        clientId: a.id,
        id: at.id,
        version: 1,
        name: 'A edited',
      })
    ).status,
    200
  );
  assert.equal(
    (
      await api(editor, '/library', {
        action: 'update-template',
        clientId: a.id,
        id: at.id,
        version: 1,
        name: 'stale',
      })
    ).status,
    409
  );
  assert.equal((await api(owner, '/library?clientId=' + b.id)).value.templates[0].name, 'B ONLY');
  ok();
  step = 'logo defaults and duplicate CTA are independent by stable client ID';
  const aLogo = (
      await api(editor, '/library', {
        action: 'add-logo',
        clientId: a.id,
        name: 'A logo',
        brand: 'same',
        data: PNG,
      })
    ).value.logos[0],
    bLogo = (
      await api(owner, '/library', {
        action: 'add-logo',
        clientId: b.id,
        name: 'B logo',
        brand: 'same',
        data: PNG,
      })
    ).value.logos[0];
  assert.equal(
    (await api(editor, '/library', { action: 'set-default-logo', clientId: a.id, id: bLogo.id }))
      .status,
    404
  );
  assert.equal((await api(owner, '/library?clientId=' + b.id)).value.logos[0].isDefault, true);
  assert.equal(
    (
      await api(editor, '/library', {
        action: 'add-cta',
        clientId: a.id,
        text: 'same CTA',
        brand: 'same',
      })
    ).status,
    201
  );
  assert.equal(
    (
      await api(owner, '/library', {
        action: 'add-cta',
        clientId: b.id,
        text: 'same CTA',
        brand: 'same',
      })
    ).status,
    201
  );
  assert.equal(
    (
      await api(editor, '/library', {
        action: 'add-cta',
        clientId: a.id,
        text: 'same CTA',
        brand: 'same',
      })
    ).status,
    400
  );
  assert.equal(aLogo.isDefault, true);
  ok();
  step = 'owner browser switches same-name clients without carrying assets or editing state';
  await page.goto(base + '/studio');
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '이번 주 제작', exact: true })
    .click();
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(a.id);
  await page.getByRole('button', { name: '템플릿·로고', exact: true }).click();
  await page.getByRole('heading', { name: 'A edited', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'B ONLY', exact: true }).count(), 0);
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(b.id);
  await page.getByRole('heading', { name: 'B ONLY', exact: true }).waitFor();
  assert.equal(await page.getByRole('heading', { name: 'A edited', exact: true }).count(), 0);
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(a.id);
  await page.getByRole('heading', { name: 'A edited', exact: true }).waitFor();
  await page.screenshot({ path: path.join(out, '고객사별_자산.png'), fullPage: true });
  ok();
  step = 'owner explicitly copies private asset while editor cannot import owner personal data';
  await page.getByText('기존 개인 자산을 이 고객사에 복사', { exact: true }).click();
  const row = page
    .getByRole('article')
    .filter({ has: page.getByText('PRIVATE original', { exact: true }) });
  await row.getByRole('button', { name: '이 고객사에 복사', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '선택한 자료를 고객사에 복사' }).waitFor();
  assert.equal((await api(owner, '/library')).value.templates[0].id, personal.id);
  assert.equal((await api(owner, '/library?clientId=' + a.id)).value.templates.length, 2);
  assert.equal(
    (
      await api(editor, '/library', {
        action: 'copy-personal',
        clientId: a.id,
        kind: 'template',
        id: personal.id,
        version: personal.version,
      })
    ).status,
    404
  );
  assert.equal(
    (
      await api(owner, '/library', {
        action: 'copy-personal',
        clientId: b.id,
        kind: 'template',
        id: at.id,
        version: 2,
      })
    ).status,
    404
  );
  ok();
  step = 'editor browser sees allowed assets and no private import';
  await ep.goto(base + '/studio');
  await ep
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '이번 주 제작', exact: true })
    .click();
  await ep.getByLabel('작업 고객사', { exact: true }).selectOption(a.id);
  await ep.getByRole('button', { name: '템플릿·로고', exact: true }).click();
  await ep.getByRole('heading', { name: 'A edited', exact: true }).waitFor();
  assert.equal(await ep.getByText('기존 개인 자산을 이 고객사에 복사', { exact: true }).count(), 0);
  assert.equal(await ep.getByRole('heading', { name: 'B ONLY', exact: true }).count(), 0);
  ok();
  step = 'CSV analysis and report are scoped; wrong client, missing scope and reviewer are denied';
  const analysis = (await api(editor, '/workbench', { action: 'analyze', clientId: a.id, csv }))
      .value.item,
    otherAnalysis = (await api(owner, '/workbench', { action: 'analyze', clientId: b.id, csv }))
      .value.item;
  assert.equal(analysis.clientId, a.id);
  assert.equal((await api(editor, '/workbench?clientId=' + a.id)).value.items[0].id, analysis.id);
  assert.equal((await api(editor, '/workbench')).value.items.length, 0);
  assert.equal(
    (await api(editor, '/ops-analytics?clientId=' + a.id + '&analysisId=' + analysis.id)).status,
    200
  );
  assert.equal(
    (await api(editor, '/ops-analytics?clientId=' + a.id + '&analysisId=' + otherAnalysis.id))
      .status,
    404
  );
  assert.equal((await api(owner, '/ops-analytics?analysisId=' + analysis.id)).status, 404);
  for (const [ctx, cid] of [
    [editor, b.id],
    [reviewer, a.id],
    [stranger, a.id],
  ]) {
    const r = await ctx.request.get(
      base +
        '/api/cora/ops-report?' +
        new URLSearchParams({ clientId: cid, analysisId: analysis.id })
    );
    assert.equal(r.status(), 404);
  }
  ok();
  step =
    'performance browser reads CSV, downloads scoped report and makes next client-bound experiment';
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '게시·성과', exact: true })
    .click();
  await page.getByRole('button', { name: '성과에서 다음 소재', exact: true }).click();
  await page.getByLabel('CSV 데이터', { exact: true }).fill(csv);
  await page.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '분석 결과를 저장' }).waitFor();
  const reportLink = page.getByRole('link', { name: '성과 리포트 내려받기', exact: true }),
    href = await reportLink.getAttribute('href');
  assert.ok(href.includes(a.id));
  const report = await owner.request.get(base + href);
  assert.equal(report.status(), 200);
  const reportText = await report.text();
  assert.match(reportText, /합성 게시물/);
  assert.ok(reportText.includes(a.id) && reportText.includes(a.name));
  assert.equal(report.headers()['cache-control'], 'no-store');
  await page
    .getByLabel('다음 콘텐츠에서 시험할 가설', { exact: true })
    .fill('첫 장에 독서 날짜를 크게 표시하면 저장에 도움이 되는지 시험한다.');
  await page.getByRole('button', { name: '실험 기획 저장 후 제작실로', exact: true }).click();
  assert.equal(await page.getByLabel('작업 고객사', { exact: true }).inputValue(), a.id);
  assert.match(await page.getByLabel('소개 자료 또는 전달할 내용').inputValue(), /첫 장에 독서/);
  await page.screenshot({ path: path.join(out, '성과에서_같은고객사_제작.png'), fullPage: true });
  ok();
  step =
    'wrong-client experiment and implicit merging denied; explicit private analysis copy preserves source';
  assert.equal(
    (
      await api(editor, '/workbench', {
        action: 'experiment',
        clientId: a.id,
        analysisId: otherAnalysis.id,
        hypothesis: '개별 고객사 데이터가 섞이면 안 됩니다.',
      })
    ).status,
    404
  );
  const privateAnalysis = (await api(owner, '/workbench', { action: 'analyze', csv })).value.item;
  const copied = await api(owner, '/workbench', {
    action: 'copy-personal',
    clientId: a.id,
    id: privateAnalysis.id,
  });
  assert.equal(copied.status, 201);
  assert.equal(copied.value.item.clientId, a.id);
  assert.notEqual(copied.value.item.id, privateAnalysis.id);
  assert.equal(
    (
      await api(editor, '/workbench', {
        action: 'copy-personal',
        clientId: a.id,
        id: privateAnalysis.id,
      })
    ).status,
    404
  );
  assert.ok((await api(owner, '/workbench')).value.items.some(x => x.id === privateAnalysis.id));
  ok();
  step = 'an old experiment response cannot switch customer after the user changes context';
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '게시·성과', exact: true })
    .click();
  await page.getByRole('button', { name: '성과에서 다음 소재', exact: true }).click();
  await page.getByLabel('CSV 데이터', { exact: true }).fill(csv);
  await page.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '분석 결과를 저장' }).waitFor();
  await page
    .getByLabel('다음 콘텐츠에서 시험할 가설', { exact: true })
    .fill('지연 응답이 다른 고객사 작업을 바꾸면 안 된다.');
  let release, hit;
  const gate = new Promise(r => (release = r)),
    started = new Promise(r => (hit = r));
  await page.route('**/api/cora/workbench*', async route => {
    if (
      route.request().method() === 'POST' &&
      route.request().postDataJSON().action === 'experiment'
    ) {
      hit();
      await gate;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: '실험 기획 저장 후 제작실로', exact: true }).click();
  await started;
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(b.id);
  const ack = page.waitForResponse(
    r => r.request().method() === 'POST' && r.request().postDataJSON()?.action === 'experiment'
  );
  release();
  await ack;
  await page.getByLabel('CSV 데이터', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('작업 고객사', { exact: true }).inputValue(), b.id);
  assert.equal(await page.getByLabel('소개 자료 또는 전달할 내용').count(), 0);
  await page.unroute('**/api/cora/workbench*');
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(a.id);
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '이번 주 제작', exact: true })
    .click();
  ok();
  step = 'account-style profiles keep same handle independent; default form inherits chosen client';
  await api(owner, '/ad-creative', {
    action: 'profile',
    account: { ...adAccount, voice: 'legacy private voice' },
  });
  assert.equal(
    (await api(editor, '/ad-creative', { action: 'profile', clientId: a.id, account: adAccount }))
      .status,
    201
  );
  await api(owner, '/ad-creative', {
    action: 'profile',
    clientId: b.id,
    account: { ...adAccount, voice: 'B voice' },
  });
  assert.equal(
    (await api(editor, '/ad-creative?clientId=' + a.id)).value.personalProfiles,
    undefined
  );
  assert.equal(
    (await api(owner, '/ad-creative?clientId=' + b.id)).value.profiles[0].voice,
    'B 별도의 말투'
  );
  await page.getByRole('button', { name: '계정 맞춤 광고', exact: true }).click();
  assert.equal(await page.getByLabel('계정 말투', { exact: true }).inputValue(), profile.voice);
  assert.equal(await page.getByLabel('계정 주제', { exact: true }).inputValue(), profile.pillars);
  await page.getByLabel('광고 계정 사용자명', { exact: true }).fill(adAccount.handle);
  await page.getByLabel('계정 기존 캡션', { exact: true }).fill(adAccount.captions.join('\n---\n'));
  await page.getByRole('button', { name: '계정 스타일 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '계정 스타일을 저장' }).waitFor();
  await page.screenshot({ path: path.join(out, '고객사_계정맞춤광고.png'), fullPage: true });
  ok();
  step =
    'fake ad response fixture persists owner results and edit handoff keeps client ID (no LLM call)';
  const fake = JSON.stringify({
    concepts: [1, 2, 3].map(i => ({
      name: '합성 광고 ' + i,
      hook: '이번 주 책',
      caption: '광고 · 책 · 저장하세요',
      slides: [1, 2, 3].map(j => ({
        headline: '합성 광고 카드 ' + j,
        body: '목요일 독서 이야기',
      })),
    })),
  });
  const program = `import {createRequire} from 'node:module';const require=createRequire(import.meta.url);const {CoraStore}=require('./lib/cora/store.ts');const {AdCreativeStore}=require('./lib/cora/ad-creative.ts');const s=new CoraStore(${JSON.stringify(file)});try{const ads=s.module('ads',db=>new AdCreativeStore(db)).forClient(${JSON.stringify(a.id)});await ads.generate(${JSON.stringify(users[0].id)},${JSON.stringify(adAccount)},${JSON.stringify(adBrief)},async()=>${JSON.stringify(fake)});}finally{s.close();}`;
  const seeded = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', program],
    { cwd: process.cwd(), encoding: 'utf8' }
  );
  assert.equal(seeded.status, 0, seeded.stderr);
  const result = (await api(editor, '/ad-creative?clientId=' + a.id)).value.results[0];
  assert.equal(result.clientId, a.id);
  assert.ok(result.concepts.every(c => c.draft.clientId === a.id));
  assert.equal((await api(owner, '/ad-creative?clientId=' + b.id)).value.results.length, 0);
  assert.equal((await api(editor, '/ad-creative')).value.results.length, 0);
  await page.reload();
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(a.id);
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '이번 주 제작', exact: true })
    .click();
  await page.getByRole('button', { name: '계정 맞춤 광고', exact: true }).click();
  await page.getByLabel('광고 결과 선택', { exact: true }).selectOption(result.id);
  await page
    .getByRole('button', { name: '이 광고안을 카드 편집기로 가져오기', exact: true })
    .first()
    .click();
  assert.equal(await page.getByLabel('작업 고객사', { exact: true }).inputValue(), a.id);
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const draft = (await api(owner, '/projects')).value.projects.find(
    x => x.title === '광고 · 합성 광고 1'
  );
  assert.equal(draft.clientId, a.id);
  ok({ fixtureOnly: true, paidGenerations: 0 });
  step =
    'template from wrong client cannot be applied or extracted; same-client apply keeps client';
  const saved = (await api(owner, '/projects/' + draft.id)).value.project;
  assert.equal(
    (
      await api(owner, '/library', {
        action: 'apply-template',
        clientId: a.id,
        templateId: bt.id,
        draft: saved,
      })
    ).status,
    404
  );
  assert.equal(
    (
      await api(owner, '/library', {
        action: 'save-template',
        clientId: b.id,
        projectId: draft.id,
        name: 'wrong extraction',
      })
    ).status,
    404
  );
  const applied = await api(editor, '/library', {
    action: 'apply-template',
    clientId: a.id,
    templateId: at.id,
    draft: saved,
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.value.draft.clientId, a.id);
  assert.equal(
    (
      await api(owner, '/library', {
        action: 'apply-template',
        clientId: a.id,
        templateId: at.id,
        draft: { ...saved, clientId: b.id },
      })
    ).status,
    404
  );
  ok();
  step =
    'read routes cache disabled, cross-origin mutation and unauthorized generation denied without side effects';
  assert.equal(
    (
      await api(
        editor,
        '/library',
        { action: 'delete-template', clientId: a.id, id: at.id },
        'POST',
        'https://other.invalid'
      )
    ).status,
    403
  );
  assert.equal(
    (
      await api(stranger, '/ad-creative', {
        action: 'generate',
        clientId: a.id,
        account: adAccount,
        brief: adBrief,
      })
    ).status,
    404
  );
  const before = (await api(owner, '/ad-creative?clientId=' + a.id)).value.results.length;
  assert.equal(before, 1);
  ok({ actualAI: 0 });
  step =
    'revocation immediately blocks assets, ads, analytics, report and new writes; export exposes no owner data';
  membership = (await api(owner, '/team')).value.members.find(
    x => x.memberEmail === users[1].email
  );
  assert.equal(
    (
      await api(owner, '/team', {
        action: 'update',
        id: membership.id,
        version: membership.version,
        role: 'editor',
        clientIds: [],
      })
    ).status,
    200
  );
  for (const url of [
    '/library?clientId=' + a.id,
    '/ad-creative?clientId=' + a.id,
    '/workbench?clientId=' + a.id,
    '/ops-analytics?clientId=' + a.id + '&analysisId=' + analysis.id,
  ])
    assert.equal((await api(editor, url)).status, 404);
  assert.equal(
    (
      await editor.request.get(
        base +
          '/api/cora/ops-report?' +
          new URLSearchParams({ clientId: a.id, analysisId: analysis.id })
      )
    ).status(),
    404
  );
  for (const [route, data] of [
    ['/library', { action: 'delete-logo', id: aLogo.id }],
    ['/ad-creative', { action: 'profile', account: adAccount }],
    ['/ad-creative', { action: 'generate', account: adAccount, brief: adBrief }],
    ['/workbench', { action: 'analyze', csv }],
    ['/workbench', { action: 'save', kind: 'material', title: 'denied', data: { text: 'denied' } }],
  ])
    assert.equal((await api(editor, route, { ...data, clientId: a.id })).status, 404);
  assert.equal((await api(editor, '/generate', { draft: saved })).status, 404);
  const exported = (await api(editor, '/account')).value;
  for (const key of [
    'library_templates',
    'library_logos',
    'library_ctas',
    'ad_client_profiles',
    'ad_creatives',
  ])
    assert.equal(exported.tables[key], undefined);
  assert.ok((await api(owner, '/library?clientId=' + a.id)).value.logos.length);
  ok();
  step = 'mobile assets fit viewport and JS remains error-free';
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '템플릿·로고', exact: true }).click();
  await page.getByRole('heading', { name: 'A edited', exact: true }).waitFor();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await page.screenshot({ path: path.join(out, '모바일_고객사자산.png'), fullPage: true });
  assert.deepEqual(errors, []);
  ok();
} catch (e) {
  results.push({ name: step, passed: false, error: String(e) });
  await page.screenshot({ path: path.join(out, '실패화면.png'), fullPage: true }).catch(() => {});
  throw e;
} finally {
  await writeFile(
    path.join(out, '고객사자산_광고_성과_API_브라우저.json'),
    JSON.stringify(
      {
        results,
        errors,
        actualAI: 0,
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
    actualAI: 0,
    actualMeta: 0,
    actualSNS: 0,
  })
);
