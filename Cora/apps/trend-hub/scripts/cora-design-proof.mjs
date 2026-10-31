import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211';
const out = process.env.CORA_PROOF_DIR || 'test-results/design';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } }),
  p = await ctx.newPage();
p.setDefaultTimeout(180000);
const result = { checks: [], passed: false };
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`design-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-design-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByLabel('AI 카드 장수', { exact: true }).selectOption('3');
  await p.getByRole('button', { name: 'AI로 바로 만들기', exact: true }).click();
  await p
    .getByRole('status')
    .filter({ hasText: /실제 AI 생성 완료/ })
    .waitFor();
  assert.equal(await p.getByRole('button', { name: /번 카드 선택/ }).count(), 3);
  result.checks.push('Direct AI creation returned exactly 3 editable cards');
  for (const [ratio, h] of [
    ['1:1', 1080],
    ['9:16', 1920],
    ['4:5', 1350],
  ]) {
    await p.getByLabel('카드 비율', { exact: true }).selectOption(ratio);
    await p.getByLabel('디자인 템플릿', { exact: true }).selectOption('minimal');
    await p.getByLabel('서체', { exact: true }).selectOption('serif');
    await p.getByLabel('글자 크기', { exact: true }).selectOption('0.85');
    const dl = p.waitForEvent('download');
    await p.getByRole('button', { name: /PNG 묶음 내보내기/ }).click();
    const d = await dl;
    const file = path.join(out, `cards-${h}.zip`);
    await d.saveAs(file);
    const data = await readFile(file),
      start = 30 + data.readUInt16LE(26) + data.readUInt16LE(28);
    assert.equal(data.readUInt32BE(start + 16), 1080);
    assert.equal(data.readUInt32BE(start + 20), h);
    result.checks.push(`PNG export ${ratio} = 1080x${h}`);
  }
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const items = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  const item = (await (await ctx.request.get(base + '/api/cora/projects/' + items[0].id)).json())
    .project;
  assert.equal(item.design.font, 'serif');
  assert.equal(item.design.template, 'minimal');
  result.checks.push('Design saved on server');
  await p.screenshot({ path: path.join(out, 'design.png'), fullPage: true });
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'design-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
