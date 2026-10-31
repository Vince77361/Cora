import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright'),
  base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/text-edit';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' }),
  ctx = await browser.newContext(),
  p = await ctx.newPage(),
  report = { checks: [], passed: false };
const post = data =>
  ctx.request.post(base + '/api/cora/workbench', { headers: { Origin: base }, data });
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`text-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-edit-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  const item = (
    await (
      await post({
        action: 'save',
        kind: 'blog',
        title: '수정 시험 글',
        data: { text: 'original text', source: 'original source' },
      })
    ).json()
  ).item;
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '자산 보관함', exact: true }).click();
  await p.getByRole('button', { name: '열기', exact: true }).click();
  await p.getByLabel('콘텐츠 본문', { exact: true }).fill('내가 고친 본문');
  await p.getByRole('button', { name: '기존 자산에 수정 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '기존 자산의 본문을 수정' }).waitFor();
  let items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].id, item.id);
  assert.equal(items[0].data.source, 'original source');
  report.checks.push('UI edits the existing asset without duplicate and preserves source');
  assert.equal(
    (
      await post({
        action: 'edit-text',
        id: item.id,
        expectedText: '내가 고친 본문',
        text: '다른 창 변경',
      })
    ).status(),
    200
  );
  await p.getByLabel('콘텐츠 본문', { exact: true }).fill('충돌할 편집본');
  await p.getByRole('button', { name: '기존 자산에 수정 저장', exact: true }).click();
  await p.getByRole('alert').filter({ hasText: '다른 창에서 본문이 변경' }).waitFor();
  assert.equal(await p.getByLabel('콘텐츠 본문', { exact: true }).inputValue(), '충돌할 편집본');
  items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  assert.equal(items[0].data.text, '다른 창 변경');
  report.checks.push(
    'Stale UI save returns conflict while retaining unsaved editor text and newer server content'
  );
  await p.screenshot({ path: path.join(out, 'conflict.png'), fullPage: true });
  report.passed = true;
} catch (e) {
  report.failure = String(e);
  throw e;
} finally {
  await writeFile(path.join(out, 'text-edit-proof.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(report);
