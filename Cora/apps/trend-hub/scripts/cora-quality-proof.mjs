import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright'),
  base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/quality';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' }),
  ctx = await browser.newContext(),
  p = await ctx.newPage();
const report = { checks: [], passed: false };
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`quality-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-test-quality-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '성과 분석', exact: true }).click();
  await p
    .getByLabel('CSV 데이터')
    .fill(
      'date,title,reach,saves,likes,comments\n2026-09-01,a,100,10,0,0\n2026-09-01,a,100,10,0,0\n2026-09-02,b,900,9,,0'
    );
  await p.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await p.getByRole('heading', { name: '집계에 사용한 데이터' }).waitFor();
  await p.getByText('중복으로 제외한 행: 1개', { exact: true }).waitFor();
  assert.ok((await p.locator('body').innerText()).includes('1.90%'));
  let items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  const item = items.find(x => x.kind === 'analysis');
  assert.equal(item.data.quality.rateEligibleRows, 2);
  assert.equal(item.data.quality.missing.likes, 1);
  report.checks.push('CSV UI exposes duplicate exclusion, missingness and corrected weighted rate');
  await p.screenshot({ path: path.join(out, 'quality.png'), fullPage: true });
  await p.reload();
  items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  assert.deepEqual(items.find(x => x.id === item.id).data.quality, item.data.quality);
  report.checks.push('Quality metadata persists after reload');
  const response = await ctx.request.post(base + '/api/cora/workbench', {
    headers: { Origin: base },
    data: {
      action: 'analyze',
      csv: 'date,title,reach,saves,likes,comments\n2026-09-01,a,1,1,1,1,extra',
    },
  });
  assert.equal(response.status(), 400);
  report.checks.push('Malformed column counts rejected by server API');
  report.passed = true;
} catch (e) {
  report.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'quality-proof.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(report);
