#!/usr/bin/env node
// Disposable localhost-only synthetic proof. No Meta/LLM/network calls or real user database.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(import.meta.url),
  { chromium } = require(
    process.env.CORA_PLAYWRIGHT_MODULE ||
      '/Users/boramlim/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'
  );
const base = process.env.CORA_BASE_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR,
  dbPath = process.env.CORA_PROOF_DB;
if (
  !out ||
  !dbPath?.startsWith('/tmp/cora-client-proof-') ||
  !/^http:\/\/127\.0\.0\.1:\d+$/.test(base)
)
  throw new Error(
    'Use explicit disposable /tmp/cora-client-proof-* database and localhost server.'
  );
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true }),
  results = [];
let step = 'signup';
const owner = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  editor = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  reviewer = await browser.newContext(),
  stranger = await browser.newContext();
const page = await owner.newPage(),
  ep = await editor.newPage();
const api = async (ctx, url, data, method = data ? 'POST' : 'GET') => {
  const r = await ctx.request.fetch(base + '/api/cora' + url, {
    method,
    headers: { Origin: base, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { data } : {}),
  });
  return { status: r.status(), value: await r.json() };
};
const ok = (name, detail) => results.push({ name, passed: true, detail });
try {
  const tag = Date.now(),
    users = [];
  for (const [ctx, label] of [
    [owner, 'owner'],
    [editor, 'editor'],
    [reviewer, 'reviewer'],
    [stranger, 'stranger'],
  ]) {
    const r = await api(ctx, '/session', {
      mode: 'signup',
      email: `${label}-${tag}@client-proof.test`,
      password: 'synthetic-password-123',
    });
    assert.equal(r.status, 200);
    users.push(r.value.user);
  }
  const profile = {
    name: '동명 고객사',
    audience: '독자',
    goal: '저장',
    voice: '차분한 말투',
    visualRules: '여백',
    pillars: '독서',
    avoid: '과장',
    accent: '#205b4a',
  };
  const a = (await api(owner, '/clients', profile)).value.client,
    b = (await api(owner, '/clients', profile)).value.client;
  step = 'owner creates card bound to client';
  await page.goto(base + '/studio');
  await page.getByRole('heading', { name: '고객사', exact: true }).waitFor();
  await page.getByRole('button', { name: '이 고객사 콘텐츠 만들기', exact: true }).first().click();
  const selected = await page.getByLabel('작업 고객사', { exact: true }).inputValue();
  const grantClient = selected === a.id ? a : b,
    otherClient = selected === a.id ? b : a;
  await page
    .getByLabel('소개 자료 또는 전달할 내용')
    .fill(
      '목요일 책 읽기 모임입니다.\n처음 온 독자도 참여합니다.\n공식 페이지에서 안내를 확인하세요.'
    );
  await page.getByRole('button', { name: '소재 방향 살펴보기' }).click();
  await page.getByRole('button', { name: '이 방향으로 만들기' }).first().click();
  await page.getByRole('button', { name: '작업 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const projects = (await api(owner, '/projects')).value.projects,
    p = (await api(owner, '/projects/' + projects[0].id)).value.project;
  const q = (await api(owner, '/projects', { ...p, clientId: otherClient.id })).value.project;
  ok(step);
  step = 'focused API denies implicit scope and unaccepted access';
  assert.equal(
    (
      await api(owner, '/team', {
        action: 'invite',
        email: users[1].email,
        role: 'editor',
        brands: [],
      })
    ).status,
    400
  );
  assert.equal((await api(editor, '/projects/' + p.id)).status, 404);
  assert.equal((await api(stranger, '/client-accounts?clientId=' + selected)).status, 404);
  ok(step);
  step = 'owner explicitly invites one client in UI';
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '고객사', exact: true })
    .click();
  await page.getByRole('button', { name: '팀 권한 관리', exact: true }).click();
  await page.getByLabel('초대할 계정 이메일', { exact: true }).fill(users[1].email);
  await page
    .getByRole('group')
    .filter({ hasText: '허용 고객사' })
    .first()
    .getByRole('checkbox', {
      name: `고객사 ${grantClient.name} ${grantClient.id.slice(0, 8)}`,
      exact: true,
    })
    .check();
  await page.getByRole('button', { name: '팀원 초대', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '초대를 저장' }).waitFor();
  await page.screenshot({ path: path.join(out, '소유자_고객사별초대.png'), fullPage: true });
  let m = (await api(owner, '/team')).value.members[0];
  assert.deepEqual(m.clientIds, [selected]);
  assert.equal((await api(editor, '/projects/' + p.id)).status, 404);
  ok(step);
  step = 'editor accepts invitation in UI';
  await ep.goto(base + '/studio');
  await ep.getByRole('heading', { name: '고객사', exact: true }).waitFor();
  await ep.getByRole('button', { name: '팀 권한 관리', exact: true }).click();
  await ep.getByRole('button', { name: '초대 수락', exact: true }).click();
  await ep.getByRole('status').filter({ hasText: '초대를 수락' }).waitFor();
  assert.equal((await api(editor, '/projects/' + q.id)).status, 404);
  assert.equal((await api(editor, '/projects/' + p.id)).value.project.access, 'editor');
  assert.deepEqual(
    (await api(editor, '/clients')).value.clients.map(c => c.id),
    [selected]
  );
  ok(step);
  step = 'editor opens, edits and saves owner card in UI';
  await ep.getByRole('button', { name: '팀 작업 열기', exact: true }).click();
  await ep.getByLabel('카드 제목', { exact: true }).fill('팀 편집자가 수정한 카드');
  assert.equal(await ep.getByLabel('작업 고객사', { exact: true }).isDisabled(), true);
  assert.equal(await ep.getByRole('button', { name: '작업 삭제', exact: true }).count(), 0);
  assert.equal(await ep.getByRole('heading', { name: '버전 이력', exact: true }).count(), 0);
  await ep.getByRole('button', { name: '작업 저장', exact: true }).click();
  await ep.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  assert.equal(
    (await api(owner, '/projects/' + p.id)).value.project.slides[0].headline,
    '팀 편집자가 수정한 카드'
  );
  await ep.screenshot({ path: path.join(out, '팀편집자_카드수정.png'), fullPage: true });
  const edited = (await api(editor, '/projects/' + p.id)).value.project;
  assert.equal(edited.access, 'editor');
  assert.equal(
    (await api(editor, '/projects/' + p.id, { ...edited, clientId: otherClient.id }, 'PUT')).status,
    400
  );
  assert.equal((await api(editor, '/projects/' + p.id, { version: 2 }, 'DELETE')).status, 404);
  const created = await api(editor, '/projects', {
    ...edited,
    id: undefined,
    caption: 'editor new work',
  });
  assert.equal(created.status, 201);
  assert.equal(created.value.project.access, 'editor');
  assert.equal((await api(owner, '/projects/' + created.value.project.id)).status, 200);
  ok(step);
  step = 'client reviewer gets only requested snapshot and owner actions remain blocked';
  const invited = (
    await api(owner, '/team', {
      action: 'invite',
      email: users[2].email,
      role: 'reviewer',
      clientIds: [selected],
    })
  ).value.members.find(x => x.memberEmail === users[2].email);
  assert.equal(
    (await api(reviewer, '/team', { action: 'accept', id: invited.id, version: invited.version }))
      .status,
    200
  );
  const review = (
    await api(owner, '/reviews', {
      action: 'request',
      projectId: p.id,
      version: 2,
      email: users[2].email,
    })
  ).value.review;
  assert.ok(review);
  assert.equal((await api(reviewer, '/reviews?id=' + review.id)).status, 200);
  assert.equal((await api(reviewer, '/projects/' + p.id)).status, 404);
  assert.equal((await api(reviewer, '/clients')).value.clients.length, 0);
  assert.equal(
    (
      await api(editor, '/reviews', {
        action: 'request',
        projectId: p.id,
        version: 2,
        email: users[2].email,
      })
    ).status,
    404
  );
  ok(step);
  step = 'synthetic connected account binds in UI without any token response';
  assert.equal((await api(owner, '/client-accounts?clientId=' + selected)).status, 200);
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys=ON');
  const now = Date.now();
  for (const [id, name] of [
    ['91001', 'proof_account'],
    ['91002', 'unrelated_account'],
  ])
    db.prepare('INSERT INTO ig_accounts VALUES (?,?,?,?,?,?,?,?)').run(
      users[0].id,
      id,
      name,
      'synthetic-not-a-real-token',
      now + 86400000,
      now,
      now,
      'instagram_business_basic,instagram_business_manage_insights'
    );
  db.close();
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '게시·성과', exact: true })
    .click();
  await page.getByRole('button', { name: 'Instagram 연결', exact: true }).click();
  await page.getByRole('heading', { name: '고객사 Instagram 연결', exact: true }).waitFor();
  await page.getByLabel('고객사에 지정할 계정', { exact: true }).selectOption('91001');
  await page.getByRole('button', { name: '선택 계정을 고객사에 지정', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '선택한 계정을' }).waitFor();
  const bound = (await api(owner, '/client-accounts?clientId=' + selected)).value;
  assert.equal(bound.binding.igUserId, '91001');
  assert.doesNotMatch(JSON.stringify(bound), /synthetic-not-a-real-token|"token"/);
  assert.equal(
    (
      await api(owner, '/client-accounts', {
        action: 'bind',
        clientId: otherClient.id,
        igUserId: '91001',
        expectedBinding: null,
      })
    ).status,
    400
  );
  assert.equal(
    (
      await api(editor, '/client-accounts', {
        action: 'unbind',
        clientId: selected,
        expectedBinding: bound.binding,
      })
    ).status,
    404
  );
  await page.screenshot({ path: path.join(out, '고객사_계정지정.png'), fullPage: true });
  await ep
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '게시·성과', exact: true })
    .click();
  await ep.getByRole('button', { name: 'Instagram 연결', exact: true }).click();
  await ep
    .getByText(
      '편집자는 이 고객사의 지정 계정만 확인할 수 있습니다. 연결 변경은 소유자가 합니다.',
      { exact: true }
    )
    .waitFor();
  assert.equal(await ep.getByLabel('고객사에 지정할 계정', { exact: true }).count(), 0);
  assert.equal(await ep.getByText(/unrelated_account/).count(), 0);
  ok(step, { actualMeta: 0 });
  step =
    'stale permission mutations fail; revocation blocks edit, binding, review and account export';
  m = (await api(owner, '/team')).value.members.find(x => x.memberEmail === users[1].email);
  assert.equal(
    (
      await api(owner, '/team', {
        action: 'update',
        id: m.id,
        version: 1,
        role: 'editor',
        clientIds: [],
      })
    ).status,
    409
  );
  await page
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '고객사', exact: true })
    .click();
  await page.getByRole('button', { name: '팀 권한 관리', exact: true }).click();
  const row = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: users[1].email, exact: true }) });
  await row
    .getByRole('checkbox', {
      name: `고객사 ${grantClient.name} ${selected.slice(0, 8)}`,
      exact: true,
    })
    .uncheck();
  await row.getByRole('button', { name: '권한 저장', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '고객사 권한을 저장' }).waitFor();
  assert.equal((await api(editor, '/projects/' + p.id)).status, 404);
  assert.equal(
    (await api(editor, '/projects/' + p.id, { ...edited, caption: 'revoked', version: 2 }, 'PUT'))
      .status,
    404
  );
  assert.equal((await api(editor, '/projects', edited)).status, 404);
  assert.equal((await api(editor, '/client-accounts?clientId=' + selected)).status, 404);
  const rm = (await api(owner, '/team')).value.members.find(x => x.memberEmail === users[2].email);
  assert.equal(
    (await api(owner, '/team', { action: 'remove', id: rm.id, version: rm.version })).status,
    200
  );
  assert.equal((await api(reviewer, '/reviews?id=' + review.id)).status, 404);
  assert.equal(
    (
      await api(reviewer, '/reviews', {
        action: 'decide',
        id: review.id,
        status: 'approved',
        comment: '',
      })
    ).status,
    404
  );
  const exported = await api(reviewer, '/account');
  assert.equal(exported.status, 200);
  assert.equal(exported.value.tables?.reviews, undefined);
  ok(step);
  await ep.setViewportSize({ width: 390, height: 844 });
  await ep
    .getByRole('navigation', { name: 'Cora 메뉴' })
    .getByRole('button', { name: '고객사', exact: true })
    .click();
  await ep.getByRole('button', { name: '팀 권한 관리', exact: true }).click();
  await ep.getByText('고객사 권한 없음', { exact: false }).waitFor();
  assert.ok((await ep.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await ep.screenshot({ path: path.join(out, '모바일_팀권한.png'), fullPage: true });
} catch (e) {
  results.push({ name: step, passed: false, error: String(e) });
  await page.screenshot({ path: path.join(out, '실패화면.png'), fullPage: true }).catch(() => {});
  throw e;
} finally {
  await writeFile(
    path.join(out, '고객사권한_API_브라우저.json'),
    JSON.stringify(
      {
        results,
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
console.log(JSON.stringify({ passed: true, checks: results.length, actualAI: 0, actualMeta: 0 }));
