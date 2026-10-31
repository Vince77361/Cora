import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211';
const out = path.resolve(process.env.CORA_PROOF_DIR || 'test-results/cora-operations');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const p = await ctx.newPage();
const report = { checks: [], errors: [], passed: false };
p.on('pageerror', e => report.errors.push(e.message));
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`ops-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-operation-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByLabel('브랜드 작업 메모', { exact: true }).fill('존댓말, 행사 날짜 재확인');
  await p.getByRole('button', { name: '현재 브랜드 설정 저장' }).click();
  await p.getByRole('status').filter({ hasText: '브랜드 설정을 보관' }).waitFor();
  await p.reload();
  const brands = (await (await ctx.request.get(base + '/api/cora/brands')).json()).brands;
  assert.equal(brands.length, 1);
  await p.getByLabel('저장한 브랜드', { exact: true }).selectOption(brands[0].id);
  assert.equal(
    await p.getByLabel('브랜드 작업 메모', { exact: true }).inputValue(),
    '존댓말, 행사 날짜 재확인'
  );
  report.checks.push('Brand saved and reapplied after reload');
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByLabel('작업 상태', { exact: true }).selectOption('ready');
  await p.getByLabel('검토 메모', { exact: true }).fill('날짜 확인 완료');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const items = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  const id = items[0].id;
  await p.getByLabel('함께 올릴 캡션', { exact: true }).fill('수정한 캡션');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  assert.equal(await p.getByLabel('작업 상태', { exact: true }).inputValue(), 'draft');
  report.checks.push('Content edit invalidates personal review status on server');
  await p.getByLabel('작업 상태', { exact: true }).selectOption('review');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 3 저장 완료' }).waitFor();
  await p.getByRole('button', { name: /콘텐츠 보관함/ }).click();
  await p.getByLabel('브랜드 필터', { exact: true }).selectOption('모퉁이 책방');
  await p.getByLabel('상태 필터', { exact: true }).selectOption('review');
  await p.getByRole('button').filter({ hasText: '모퉁이 책방을 만나는 첫 장면' }).click();
  assert.equal(await p.getByLabel('검토 메모', { exact: true }).inputValue(), '날짜 확인 완료');
  report.checks.push('Brand/status filter and review notes persist');
  const original = (await (await ctx.request.get(base + '/api/cora/projects/' + id)).json())
    .project;
  await p.getByRole('button', { name: '새 사본 만들기' }).click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const copies = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  assert.equal(copies.length, 2);
  assert.equal(
    (await (await ctx.request.get(base + '/api/cora/projects/' + id)).json()).project.version,
    3
  );
  report.checks.push('Copy saved under a new ID without modifying original');
  p.once('dialog', d => d.accept());
  await p.getByRole('button', { name: '작업 삭제', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '작업을 삭제' }).waitFor();
  assert.equal(
    (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects.length,
    1
  );
  await p.getByLabel('JSON 백업 불러오기', { exact: true }).setInputFiles({
    name: 'project.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(original)),
  });
  await p.getByRole('status').filter({ hasText: '백업을 새 작업' }).waitFor();
  assert.equal(await p.getByLabel('작업 상태', { exact: true }).inputValue(), 'draft');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  report.checks.push('Delete and JSON restoration work; restored content resets review provenance');
  await p.getByRole('button', { name: '＋ 카드 추가', exact: true }).click();
  assert.equal(
    await p.getByRole('button', { name: /번 카드 선택/ }).count(),
    original.slides.length + 1
  );
  p.once('dialog', d => d.accept());
  await p.getByRole('button', { name: '카드 삭제', exact: true }).click();
  assert.equal(
    await p.getByRole('button', { name: /번 카드 선택/ }).count(),
    original.slides.length
  );
  report.checks.push('Card add and delete work');
  await p.screenshot({ path: path.join(out, '05-operations-editor.png'), fullPage: true });
  const other = await browser.newContext();
  const b = await other.newPage();
  await b.goto(base + '/studio');
  await b.getByLabel('이메일', { exact: true }).fill(`ops-other-${Date.now()}@example.test`);
  await b.getByLabel('비밀번호', { exact: true }).fill('Cora-operation-test-456');
  await b.getByRole('button', { name: 'Cora 시작하기' }).click();
  await b.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  assert.equal(
    (await (await other.request.get(base + '/api/cora/brands')).json()).brands.length,
    0
  );
  assert.equal(
    (
      await other.request.delete(base + '/api/cora/projects/' + id, {
        headers: { Origin: base },
        data: { version: 3 },
      })
    ).status(),
    404
  );
  report.checks.push('Another account cannot see brand presets or delete the project');
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (e) {
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'operations-proof.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(JSON.stringify(report, null, 2));
