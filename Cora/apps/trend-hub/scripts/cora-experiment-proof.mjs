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
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '자산 보관함', exact: true }).click();
  await p.getByRole('button', { name: '열기', exact: true }).first().click();
  await p
    .getByLabel('다음 콘텐츠에서 시험할 가설')
    .fill('첫 장에 행사 날짜를 크게 넣으면 저장에 도움이 되는지 비교한다.');
  await p.getByRole('button', { name: '실험 기획 저장 후 제작실로', exact: true }).click();
  const material = await p.getByLabel('소개 자료 또는 전달할 내용').inputValue();
  assert.ok(material.includes('시험할 가설:'));
  assert.ok(material.includes('1.90%'));
  assert.ok(material.includes('공개용 완성 문안이 아닙니다'));
  const after = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  const experiment = after.find(x => x.data.source === 'analysis-experiment');
  assert.equal(experiment.data.analysisId, item.id);
  assert.equal(experiment.data.text, material);
  report.checks.push(
    'Saved diagnostic hypothesis and provenance reach the production brief without AI calls'
  );
  const outsider = await browser.newContext();
  const op = await outsider.newPage();
  await op.goto(base + '/studio');
  await op
    .getByLabel('이메일', { exact: true })
    .fill(`experiment-other-${Date.now()}@example.test`);
  await op.getByLabel('비밀번호', { exact: true }).fill('Cora-other-test-123');
  await op.getByRole('button', { name: 'Cora 시작하기' }).click();
  await op.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  assert.equal(
    (
      await outsider.request.post(base + '/api/cora/workbench', {
        headers: { Origin: base },
        data: {
          action: 'experiment',
          analysisId: item.id,
          hypothesis: '다른 계정 진단 자료를 이용하려는 요청',
        },
      })
    ).status(),
    404
  );
  await outsider.close();
  report.checks.push('Another account cannot build a brief from the owner diagnostic');
  await p.screenshot({ path: path.join(out, 'experiment-brief.png'), fullPage: true });
  report.passed = true;
} catch (e) {
  report.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'experiment-proof.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(report);
