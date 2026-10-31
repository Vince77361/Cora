// UI proof for mounted platform panels: knowledge note, referral link signup, finished-script import. No AI call.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/platform-ui';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  b = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], passed: false };
for (const pg of [p, q]) {
  pg.setDefaultTimeout(20000);
  pg.on('pageerror', e => result.errors.push(e.message));
  pg.on('dialog', d => void d.accept());
}
async function signup(page, email, url = '/studio') {
  await page.goto(base + url);
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-platform-ui-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const get = async (c, u) => (await c.request.get(base + u)).json();
try {
  const n = Date.now();
  await signup(p, `plat-a-${n}@example.test`);
  await p.getByRole('button', { name: '알림과 언어 설정', exact: true }).click();
  await p.getByLabel('메모 제목').fill('책방 운영 원칙');
  await p
    .getByLabel('메모 내용')
    .fill('모임 신청은 반드시 예약 페이지로 안내한다. 가격은 적지 않는다.');
  await p.getByRole('button', { name: '메모 저장' }).click();
  await p.getByText('책방 운영 원칙').first().waitFor();
  const code = ((await p.getByLabel('내 추천 코드').textContent()) || '').trim();
  assert.ok(code.length >= 4, code);
  result.checks.push(
    'Settings view shows the knowledge panel (note saved) and the referral panel with a code'
  );
  const before = (await get(a, '/api/cora/billing')).account;
  await signup(q, `plat-b-${n}@example.test`, `/studio?ref=${encodeURIComponent(code)}`);
  const refA = await get(a, '/api/cora/platform-referral');
  assert.equal(refA.rewardedCount, 1, JSON.stringify(refA));
  const afterA = (await get(a, '/api/cora/billing')).account;
  assert.ok(afterA.balance > before.balance, `${before.balance} -> ${afterA.balance}`);
  result.checks.push(
    'Signing up through the referral link credits the referrer once (attribution wired into signup)'
  );
  await p.getByRole('button', { name: 'PDF·YouTube 가져오기', exact: true }).click();
  await p.getByLabel('브랜드 이름').first().fill('모퉁이 책방');
  await p
    .getByLabel('완성 대본')
    .fill(
      '1. 목요일 저녁 책 모임\n퇴근 후 조용히 읽는 시간\n\n2. 신청 방법\n예약 페이지에서 신청하세요'
    );
  await p.getByRole('button', { name: '카드로 가져오기' }).click();
  await p.getByRole('heading', { name: '모퉁이 책방의 콘텐츠' }).waitFor();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const list = (await get(a, '/api/cora/projects')).projects;
  const proj = (await get(a, '/api/cora/projects/' + list[0].id)).project;
  const all = proj.slides.map(s => s.headline + ' ' + s.body).join(' ');
  for (const t of ['퇴근 후 조용히 읽는 시간', '예약 페이지에서 신청하세요'])
    assert.ok(all.includes(t), all);
  result.checks.push(
    'Finished script imported from the mounted panel keeps every sentence and saves as v1'
  );
  await p
    .getByRole('button', { name: '2번 카드 선택' })
    .click()
    .catch(() => {});
  assert.ok(await p.getByLabel('디자인 요청').isVisible());
  result.checks.push(
    'Design assist box is mounted in the editor (AI request not sent in this proof)'
  );
  await p.screenshot({ path: path.join(out, 'platform.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'platform-ui-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
