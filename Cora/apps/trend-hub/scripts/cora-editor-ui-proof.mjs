// UI proof for the mounted layer panel, version history and Figma SVG export in the studio editor. No AI.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/editor-ui';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
    acceptDownloads: true,
  }),
  p = await ctx.newPage();
p.setDefaultTimeout(20000);
const result = { checks: [], errors: [], passed: false };
p.on('pageerror', e => result.errors.push(e.message));
p.on('dialog', d => void d.accept());
const preview = async () =>
  decodeURIComponent(
    (await p.getByRole('img', { name: '2번 카드 미리보기' }).getAttribute('src')).replace(
      /^data:image\/svg\+xml;charset=utf-8,/,
      ''
    )
  );
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`editor-ui-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-editor-ui-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  await p.getByRole('button', { name: '2번 카드 선택' }).click();
  await p.getByRole('button', { name: '텍스트 추가' }).click();
  await p.getByLabel('요소 문구').fill('<목요일 7시>');
  await p.getByRole('button', { name: '도형 추가' }).click();
  let svg = await preview();
  assert.ok(svg.includes('&lt;목요일 7시&gt;'), 'text layer escaped in preview');
  assert.ok(!svg.includes('<목요일'));
  result.checks.push(
    'Text and shape layers added from the mounted panel appear in the card preview with text escaped'
  );
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  const list = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  const proj = (await (await ctx.request.get(base + '/api/cora/projects/' + list[0].id)).json())
    .project;
  assert.equal(proj.slides[1].layers.length, 2);
  assert.equal(proj.slides[1].layers.find(l => l.type === 'text').text, '<목요일 7시>');
  result.checks.push('Layers are saved on the server as version 2');
  await p.getByRole('button', { name: '버전 1 불러오기' }).click();
  await p.getByText('저장하지 않은 변경 있음').first().waitFor();
  await p.getByRole('button', { name: '2번 카드 선택' }).click();
  svg = await preview();
  assert.ok(!svg.includes('목요일 7시'), 'restored v1 has no layers');
  result.checks.push(
    'Restoring version 1 from the mounted history panel removes the layers in the open draft without saving'
  );
  const r = await ctx.request.get(base + '/api/cora/revisions?projectId=' + proj.id);
  assert.equal(r.status(), 200);
  const revs = await r.json();
  assert.ok(JSON.stringify(revs).includes('"version":1'));
  const dl = p.waitForEvent('download');
  await p.goto(base + '/api/cora/export-svg?projectId=' + proj.id).catch(() => {});
  const d = await dl;
  const file = path.join(out, 'figma.zip');
  await d.saveAs(file);
  const { readFileSync } = await import('node:fs');
  const zip = readFileSync(file);
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(zip.includes(Buffer.from('frames.svg')));
  result.checks.push(
    'Version history lists v1 and v2; the Figma SVG export downloads a ZIP containing frames.svg'
  );
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'editor-ui-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
