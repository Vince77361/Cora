#!/usr/bin/env node
// Isolated localhost proof. Fake injected generators only, never gateway/Meta/SNS.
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
  throw new Error('Use isolated DB and localhost.');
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
const ok = () => results.push({ name: step, passed: true });
const profile = {
  name: '합성 브랜드',
  audience: '독자',
  goal: '저장',
  voice: '담백',
  visualRules: '여백',
  pillars: '독서',
  avoid: '금지문구',
  accent: '#205b4a',
  ruleEvidence: '합성 고객사가 확인한 지침',
  changeNote: '강요 대신 일정 안내',
};
const account = {
  handle: 'synthetic_only',
  brand: '잘못된 브랜드',
  voice: '잘못된 말투',
  visualRules: '잘못된 시각 규칙',
  pillars: ['판매'],
  avoid: ['wrong'],
  captions: ['기존 독서 소개', '책을 읽는 시간', '함께 나누는 책 이야기'],
  accent: '#ff0000',
};
const brief = {
  product: '책 모임',
  facts: '독서 모임',
  audience: '독자',
  goal: 'awareness',
  cta: '일정 보기',
  disclosure: '광고',
  landingUrl: '',
};
try {
  step =
    'history is scoped to current accepted editor grants; reviewer and foreign clients rejected';
  const users = [];
  for (const [i, ctx] of contexts.entries()) {
    const r = await api(ctx, '/session', {
      mode: 'signup',
      email: `brand-${i}-${Date.now()}@synthetic.test`,
      password: 'synthetic-password-123',
    });
    assert.equal(r.status, 200);
    users.push(r.value.user);
  }
  const c = (await api(owner, '/clients', profile)).value.client,
    b = (await api(owner, '/clients', { ...profile, name: '다른 합성 브랜드' })).value.client;
  let m = (
    await api(owner, '/team', {
      action: 'invite',
      email: users[1].email,
      role: 'editor',
      clientIds: [c.id],
    })
  ).value.members.find(x => x.memberEmail === users[1].email);
  assert.equal((await api(editor, '/clients?id=' + c.id)).status, 404);
  assert.equal(
    (await api(editor, '/team', { action: 'accept', id: m.id, version: m.version })).status,
    200
  );
  const rm = (
    await api(owner, '/team', {
      action: 'invite',
      email: users[2].email,
      role: 'reviewer',
      clientIds: [c.id],
    })
  ).value.members.find(x => x.memberEmail === users[2].email);
  await api(reviewer, '/team', { action: 'accept', id: rm.id, version: rm.version });
  for (const ctx of [reviewer, stranger])
    assert.equal((await api(ctx, '/clients?id=' + c.id)).status, 404);
  assert.equal((await api(editor, '/clients?id=' + b.id)).status, 404);
  assert.equal((await api(editor, '/clients?id=' + c.id)).value.rules.version, 1);
  ok();
  step = 'client saves record immutable evidence, version, actor and revision reason with CAS';
  const long = '차분 '.repeat(490).trim(),
    v2 = (
      await api(owner, '/clients', {
        ...profile,
        id: c.id,
        version: 1,
        voice: long,
        visualRules: '시각 '.repeat(490).trim(),
        pillars: 'p'.repeat(2000),
        avoid: '금지문구\n' + 'x'.repeat(1800),
        changeNote: '느낌표를 줄이고 질문으로 안내',
      })
    ).value.client;
  assert.equal(v2.version, 2);
  assert.equal((await api(owner, '/clients', { ...profile, id: c.id, version: 1 })).status, 409);
  assert.equal((await api(editor, '/clients', { ...profile, id: c.id, version: 2 })).status, 404);
  const history = (await api(editor, '/clients?id=' + c.id)).value;
  assert.equal(history.history.length, 2);
  assert.equal(history.rules.voice.length, long.length);
  assert.equal(history.rules.confirmedBy, users[0].id);
  assert.equal(history.rules.changes[0].note, '느낌표를 줄이고 질문으로 안내');
  assert.equal(history.history[1].client.voice, profile.voice);
  const longAd = await api(editor, '/ad-creative', { action: 'profile', clientId: c.id, account });
  assert.equal(longAd.status, 201);
  assert.equal(longAd.value.profile.voice, long);
  assert.equal(longAd.value.profile.pillars[0].length, 2000);
  assert.equal(longAd.value.profile.avoid[1].length, 1800);
  ok();
  step =
    'owner sees history and can restore old rules as a new version, editor gets read-only history';
  await page.goto(base + '/studio');
  const article = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: profile.name, exact: true }) });
  await article.getByRole('button', { name: '맥락 수정', exact: true }).click();
  await page.getByRole('heading', { name: '브랜드 규칙 수정 이력' }).waitFor();
  assert.equal(await page.getByLabel('규칙의 근거·참고 자료').inputValue(), profile.ruleEvidence);
  await page.locator('summary').filter({ hasText: 'v1 ·' }).click();
  await page.getByRole('button', { name: '이 규칙을 불러와 새 버전으로 수정' }).last().click();
  await page.getByRole('button', { name: '고객사 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '고객사 맥락을 저장' }).waitFor();
  assert.equal((await api(owner, '/clients?id=' + c.id)).value.rules.version, 3);
  await ep.goto(base + '/studio');
  await ep.getByRole('button', { name: '규칙 이력 보기', exact: true }).click();
  await ep.locator('summary').filter({ hasText: 'v3 ·' }).waitFor();
  assert.equal(
    await ep.getByRole('button', { name: '이 규칙을 불러와 새 버전으로 수정' }).count(),
    0
  );
  assert.ok(await ep.getByLabel('말투와 문장 예시').isDisabled());
  await page.screenshot({ path: path.join(out, '브랜드규칙_근거_수정이력.png'), fullPage: true });
  ok();
  step =
    'scoped ad account profile ignores stale rule overrides and retains manual caption evidence';
  const saved = await api(editor, '/ad-creative', { action: 'profile', clientId: c.id, account });
  assert.equal(saved.status, 201);
  assert.equal(saved.value.profile.voice, profile.voice);
  assert.equal(saved.value.profile.brand, profile.name);
  assert.equal(saved.value.profile.accent, profile.accent);
  assert.deepEqual(saved.value.profile.captions, account.captions);
  assert.equal((await api(owner, '/ad-creative?clientId=' + b.id)).value.profiles.length, 0);
  ok();
  step =
    'ordinary source outline attaches common rule version before save; editor UI preserves snapshots';
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: profile.name, exact: true }) })
    .getByRole('button', { name: '이 고객사 콘텐츠 만들기', exact: true })
    .click();
  await page
    .getByLabel('소개 자료 또는 전달할 내용')
    .fill('목요일에 책을 함께 읽습니다.\n참여 안내는 공식 페이지에서 확인합니다.');
  await page.getByRole('button', { name: '소재 방향 살펴보기' }).click();
  await page.getByRole('button', { name: '이 방향으로 만들기' }).first().click();
  await page.locator('summary').filter({ hasText: '참조 브랜드 규칙 · v3' }).waitFor();
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const project = (await api(owner, '/projects')).value.projects[0],
    stored = (await api(owner, '/projects/' + project.id)).value.project;
  assert.equal(stored.brandRules.version, 3);
  assert.equal(stored.brandRules.evidence, profile.ruleEvidence);
  ok();
  step = 'injected general/card and ad generators use identical captured rules; no gateway call';
  const program = `import {createRequire} from 'node:module';const require=createRequire(import.meta.url);const {CoraStore}=require('./lib/cora/store.ts');const {AdCreativeStore}=require('./lib/cora/ad-creative.ts');const {generateCards}=require('./lib/cora/content-generation.ts');const assert=require('node:assert/strict');const s=new CoraStore(${JSON.stringify(file)});try{const rules=s.clients.rules(${JSON.stringify(users[0].id)},${JSON.stringify(c.id)}),base=${JSON.stringify(stored)};let cp='',ap='';const draft=await generateCards(base,'',rules,'',async p=>{cp=p;return JSON.stringify({slides:base.slides,caption:'금지문구는 수정해야 합니다.'});});s.save(${JSON.stringify(users[0].id)},draft);const a=s.module('brand-ads',db=>new AdCreativeStore(db)).forClient(rules.clientId);const fake=JSON.stringify({concepts:[1,2,3].map(i=>({name:'합성광고 '+i,hook:'책',caption:'광고 · 독서 · 일정 보기',slides:[1,2,3].map(j=>({headline:'책 '+j,body:'책 모임'}))}))});const r=await a.generate(${JSON.stringify(users[0].id)},${JSON.stringify(account)},${JSON.stringify(brief)},async p=>{ap=p;return fake;},write=>write(),rules);assert.deepEqual(r.brandRules,draft.brandRules);assert.ok(cp.includes(JSON.stringify(rules))&&ap.includes(JSON.stringify(rules)));}finally{s.close();}`;
  const seeded = spawnSync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', program],
    { cwd: process.cwd(), encoding: 'utf8' }
  );
  assert.equal(seeded.status, 0, seeded.stderr);
  const result = (await api(editor, '/ad-creative?clientId=' + c.id)).value.results[0];
  assert.equal(result.brandRules.version, 3);
  assert.ok(result.concepts.every(x => x.draft.brandRules.version === 3));
  ok();
  step =
    'rule changes do not overwrite old results; editor warns on older version and forbidden text';
  await api(owner, '/clients', {
    ...profile,
    id: c.id,
    version: 3,
    changeNote: '다음 제작의 최신 규칙',
  });
  await page.reload();
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '이번 주 제작', exact: true })
    .click();
  await page.getByLabel('작업 고객사', { exact: true }).selectOption(c.id);
  await page.getByRole('button', { name: '계정 맞춤 광고', exact: true }).click();
  assert.equal(await page.getByLabel('계정 말투', { exact: true }).inputValue(), profile.voice);
  assert.ok(
    (await page.getByLabel('계정 말투', { exact: true }).getAttribute('readonly')) !== null
  );
  await page.getByLabel('광고 결과 선택', { exact: true }).selectOption(result.id);
  await page.locator('summary').filter({ hasText: '현재 v4, 다시 확인 필요' }).waitFor();
  await page.getByRole('button', { name: '이 광고안을 카드 편집기로 가져오기' }).first().click();
  await page.locator('summary').filter({ hasText: '참조 브랜드 규칙 · v3' }).click();
  assert.equal(
    (await api(owner, '/ad-creative?clientId=' + c.id)).value.results[0].brandRules.version,
    3
  );
  await page.getByLabel('함께 올릴 캡션', { exact: true }).fill('광고 · 금지문구 · 일정 보기');
  await page.getByRole('alert').filter({ hasText: '피할 표현 일치: 금지문구' }).waitFor();
  await page.screenshot({ path: path.join(out, '공통규칙_광고편집_버전차이.png'), fullPage: true });
  ok();
  step =
    'API overwrites forged snapshot evidence with actual historical values while retaining the historical version';
  const forged = await api(owner, '/projects', {
    ...stored,
    brandRules: { ...stored.brandRules, evidence: 'FORGED', confirmedBy: 'FORGED' },
  });
  assert.equal(forged.status, 201);
  assert.equal(forged.value.project.brandRules.evidence, profile.ruleEvidence);
  assert.equal(forged.value.project.brandRules.version, 3);
  assert.equal(
    (await api(owner, '/clients', { ...profile, id: c.id, version: 4, voice: 'x'.repeat(2001) }))
      .status,
    400
  );
  ok();
  step = 'shared history revoke, account export isolation and cross-origin mutation rejection';
  assert.equal((await api(editor, '/account')).value.tables.client_rule_history, undefined);
  assert.equal(
    (
      await api(
        owner,
        '/clients',
        { ...profile, id: c.id, version: 4 },
        'POST',
        'https://other.invalid'
      )
    ).status,
    403
  );
  m = (await api(owner, '/team')).value.members.find(x => x.memberEmail === users[1].email);
  assert.equal(
    (
      await api(owner, '/team', {
        action: 'update',
        id: m.id,
        version: m.version,
        role: 'editor',
        clientIds: [],
      })
    ).status,
    200
  );
  assert.equal((await api(editor, '/clients?id=' + c.id)).status, 404);
  assert.equal((await api(editor, '/ad-creative?clientId=' + c.id)).status, 404);
  ok();
  step = 'mobile history and brand reference remain within viewport and error-free';
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await page.screenshot({ path: path.join(out, '모바일_브랜드규칙사본.png'), fullPage: true });
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '고객사', exact: true })
    .click();
  await page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: profile.name, exact: true }) })
    .getByRole('button', { name: '맥락 수정', exact: true })
    .click();
  await page.locator('summary').filter({ hasText: 'v4 ·' }).click();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  assert.deepEqual(errors, []);
  ok();
} catch (e) {
  results.push({ name: step, passed: false, error: String(e) });
  await page.screenshot({ path: path.join(out, '실패화면.png'), fullPage: true }).catch(() => {});
  throw e;
} finally {
  await writeFile(
    path.join(out, '브랜드규칙_API_브라우저.json'),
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
