// Browser proof for workspace team roles: invite → accept → brand-scoped editing → owner-only actions → removal. No AI calls.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/team';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = async () =>
  browser.newContext({ viewport: { width: 1440, height: 1100 }, timezoneId: 'Asia/Seoul' });
const [A, B, Cx, D] = await Promise.all([ctx(), ctx(), ctx(), ctx()]);
const [pa, pb, pc, pd] = await Promise.all([A.newPage(), B.newPage(), Cx.newPage(), D.newPage()]);
const result = { checks: [], errors: [], passed: false };
for (const p of [pa, pb]) {
  p.setDefaultTimeout(20000);
  p.on('pageerror', e => result.errors.push(e.message));
  p.on('dialog', d => void d.accept());
}
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-team-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (c, url, data) => c.request.post(base + url, { headers: { Origin: base }, data });
const put = (c, url, data) => c.request.put(base + url, { headers: { Origin: base }, data });
const get = async (c, url) => (await c.request.get(base + url)).json();
try {
  const n = Date.now(),
    ea = `team-owner-${n}@example.test`,
    eb = `team-editor-${n}@example.test`,
    ec = `team-reviewer-${n}@example.test`,
    ed = `team-outsider-${n}@example.test`;
  await signup(pa, ea);
  await signup(pb, eb);
  await signup(pc, ec);
  await signup(pd, ed);
  // owner: two projects in two brands, one saved brand preset
  await pa.getByRole('button', { name: /예시로 먼저/ }).click();
  await pa.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await pa
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await pa.getByRole('button', { name: '작업 저장', exact: true }).click();
  await pa.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const own = (await get(A, '/api/cora/projects')).projects[0];
  const book = (await get(A, '/api/cora/projects/' + own.id)).project;
  const cafeRes = await post(A, '/api/cora/projects', {
    ...book,
    brief: { ...book.brief, brand: '골목 카페' },
  });
  assert.equal(cafeRes.status(), 201, await cafeRes.text());
  const cafe = (await cafeRes.json()).project;
  assert.equal(
    (
      await post(A, '/api/cora/brands', {
        name: '모퉁이 책방',
        audience: '직장인',
        goal: '모임 안내',
        accent: '#205b4a',
        notes: '',
      })
    ).status(),
    201
  );
  // invite through UI
  await pa.getByRole('button', { name: '팀 관리', exact: true }).click();
  await pa.getByLabel('초대할 계정 이메일').fill(eb);
  await pa.getByLabel('역할').selectOption('editor');
  await pa.getByLabel('브랜드 모퉁이 책방').check();
  await pa.getByRole('button', { name: '팀원 초대', exact: true }).click();
  await pa.getByRole('status').filter({ hasText: '초대를 저장' }).waitFor();
  await pa.getByLabel('초대할 계정 이메일').fill(ec);
  await pa.getByLabel('역할').selectOption('reviewer');
  await pa.getByLabel('브랜드 모퉁이 책방').uncheck();
  await pa.getByRole('button', { name: '팀원 초대', exact: true }).click();
  await pa.getByRole('status').filter({ hasText: '초대를 저장' }).waitFor();
  await pa.getByText('편집자 · 수락 대기 · 모퉁이 책방').waitFor();
  assert.equal(
    (await post(A, '/api/cora/team', { action: 'invite', email: ea, role: 'editor' })).status(),
    400
  );
  assert.equal(
    (
      await post(A, '/api/cora/team', {
        action: 'invite',
        email: 'nobody-' + n + '@example.test',
        role: 'editor',
      })
    ).status(),
    400
  );
  result.checks.push(
    'Owner invites existing accounts as editor (one brand) and reviewer through UI; self and unknown emails refused'
  );
  assert.equal((await B.request.get(base + '/api/cora/projects/' + book.id)).status(), 404);
  const inv = (await get(B, '/api/cora/team')).memberships[0];
  assert.equal((await post(D, '/api/cora/team', { action: 'accept', id: inv.id })).status(), 404);
  result.checks.push('Pending invitation grants no access; another account cannot accept it');
  // editor accepts and edits
  await pb.getByRole('button', { name: '팀 관리', exact: true }).click();
  await pb.getByText(`${ea}의 워크스페이스`).waitFor();
  await pb.getByRole('button', { name: '초대 수락', exact: true }).click();
  await pb.getByRole('status').filter({ hasText: '초대를 수락' }).waitFor();
  const shared = (await get(B, '/api/cora/team')).sharedProjects;
  assert.equal(shared.length, 1);
  assert.equal(shared[0].id, book.id);
  assert.equal((await B.request.get(base + '/api/cora/projects/' + cafe.id)).status(), 404);
  assert.equal((await get(B, '/api/cora/projects')).projects.length, 0);
  result.checks.push(
    'Accepted editor sees only the granted brand; other brand stays hidden; own library unchanged'
  );
  await pb.getByRole('button', { name: '팀 작업 열기', exact: true }).click();
  await pb.getByRole('note').filter({ hasText: '팀 편집자로' }).waitFor();
  assert.equal(await pb.getByRole('button', { name: '저장한 버전 검토 요청' }).count(), 0);
  assert.equal(await pb.getByRole('button', { name: '작업 삭제' }).count(), 0);
  assert.equal(await pb.getByRole('button', { name: '새 사본 만들기' }).count(), 0);
  await pb.getByLabel('함께 올릴 캡션').fill('편집자가 고친 캡션 ' + n);
  await pb.getByRole('button', { name: '작업 저장', exact: true }).click();
  await pb.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  await pb.getByRole('note').filter({ hasText: '팀 편집자로' }).waitFor();
  assert.equal(await pb.getByRole('button', { name: '작업 삭제' }).count(), 0);
  assert.equal(await pb.getByRole('button', { name: '저장한 버전 검토 요청' }).count(), 0);
  await pb.screenshot({ path: path.join(out, 'editor-editing.png'), fullPage: true });
  const after = (await get(A, '/api/cora/projects/' + book.id)).project;
  assert.equal(after.version, 2);
  assert.equal(after.caption, '편집자가 고친 캡션 ' + n);
  result.checks.push(
    'Editor opens shared work with notice, owner-only controls hidden, saves v2 onto the owner project'
  );
  assert.equal(
    (await put(B, '/api/cora/projects/' + book.id, { ...after, version: 1 })).status(),
    409
  );
  assert.equal(
    (
      await put(B, '/api/cora/projects/' + book.id, {
        ...after,
        brief: { ...after.brief, brand: '골목 카페' },
        version: 2,
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await post(B, '/api/cora/reviews', {
        action: 'request',
        projectId: book.id,
        version: 2,
        email: ec,
      })
    ).status() >= 400,
    true
  );
  assert.equal(
    (
      await B.request.fetch(base + '/api/cora/projects/' + book.id, {
        method: 'DELETE',
        headers: { Origin: base },
        data: { version: 2 },
      })
    ).status(),
    404
  );
  assert.ok((await get(A, '/api/cora/projects/' + book.id)).project);
  result.checks.push(
    'Stale save 409, moving to an ungranted brand refused, editor review request and delete refused'
  );
  // reviewer role cannot open work; outsider cannot manage
  await pc.getByRole('button', { name: '팀 관리', exact: true }).click();
  await pc.getByRole('button', { name: '초대 수락', exact: true }).click();
  await pc.getByRole('status').filter({ hasText: '초대를 수락' }).waitFor();
  assert.equal((await Cx.request.get(base + '/api/cora/projects/' + book.id)).status(), 404);
  assert.equal((await get(Cx, '/api/cora/team')).sharedProjects.length, 0);
  const members = (await get(A, '/api/cora/team')).members;
  assert.equal(
    (await post(D, '/api/cora/team', { action: 'remove', id: members[0].id })).status(),
    404
  );
  assert.equal(
    (
      await D.request.fetch(base + '/api/cora/team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
        data: { action: 'invite', email: eb, role: 'editor' },
      })
    ).status(),
    403
  );
  result.checks.push(
    'Reviewer cannot open work; outsider cannot remove members; cross-origin POST rejected'
  );
  // owner removes editor through UI; access ends immediately
  await pa.reload();
  await pa.getByRole('button', { name: '팀 관리', exact: true }).click();
  await pa.getByText('편집자 · 참여 중 · 모퉁이 책방').waitFor();
  await pa.screenshot({ path: path.join(out, 'owner-team.png'), fullPage: true });
  await pa
    .getByRole('article')
    .filter({ hasText: eb })
    .getByRole('button', { name: '팀원 제거' })
    .click();
  await pa.getByRole('status').filter({ hasText: '팀원을 제거' }).waitFor();
  assert.equal((await B.request.get(base + '/api/cora/projects/' + book.id)).status(), 404);
  assert.equal(
    (await put(B, '/api/cora/projects/' + book.id, { ...after, version: 2 })).status(),
    404
  );
  assert.equal((await get(B, '/api/cora/team')).sharedProjects.length, 0);
  result.checks.push(
    'Owner removes editor through UI; open and save are refused immediately afterwards'
  );
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await pa.screenshot({ path: path.join(out, 'failure-owner.png'), fullPage: true });
  await pb.screenshot({ path: path.join(out, 'failure-editor.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'team-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
