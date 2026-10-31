// UI proof for the mounted import, link page and API key views. No AI, no real YouTube call.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/inputs-ui';
await mkdir(out, { recursive: true });
const stream = data => {
  const b = deflateSync(Buffer.from(data, 'latin1'));
  return Buffer.concat([
    Buffer.from(`<< /Filter /FlateDecode /Length ${b.length} >>\nstream\n`),
    b,
    Buffer.from('\nendstream'),
  ]);
};
const pdf = objs =>
  Buffer.concat([
    Buffer.from('%PDF-1.5\n'),
    ...objs.flatMap((o, i) => [
      Buffer.from(`${i + 1} 0 obj\n`),
      Buffer.isBuffer(o) ? o : Buffer.from(o),
      Buffer.from('\nendobj\n'),
    ]),
    Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF'),
  ]);
const file = pdf([
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
  stream(
    'BT /F1 12 Tf 72 700 Td (Bookshop reading club meets every Thursday.) Tj 0 -16 Td (Sign up on the booking page.) Tj ET'
  ),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
]);
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  anon = await browser.newContext(),
  p = await ctx.newPage();
p.setDefaultTimeout(20000);
const result = { checks: [], errors: [], passed: false };
p.on('pageerror', e => result.errors.push(e.message));
p.on('dialog', d => void d.accept());
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`inputs-ui-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-inputs-ui-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  await p.getByRole('button', { name: 'PDF·YouTube 가져오기', exact: true }).click();
  await p.getByLabel('PDF 브랜드 이름').fill('모퉁이 책방');
  await p
    .getByLabel('PDF 파일')
    .setInputFiles({ name: 'club.pdf', mimeType: 'application/pdf', buffer: file });
  await p.getByRole('heading', { name: /모퉁이 책방의 콘텐츠/ }).waitFor();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const list = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  const proj = (await (await ctx.request.get(base + '/api/cora/projects/' + list[0].id)).json())
    .project;
  const text = proj.slides.map(s => s.body).join(' ');
  assert.ok(text.includes('Bookshop reading club meets every Thursday'), text);
  assert.ok(text.includes('Sign up on the booking page'), text);
  assert.equal(proj.brief.brand, '모퉁이 책방');
  result.checks.push(
    'PDF uploaded from the mounted import view opens an editable card draft that saves as v1'
  );
  await p.getByRole('button', { name: '링크 페이지와 API', exact: true }).click();
  const slug = `ui-${Date.now().toString(36)}`;
  await p.getByLabel('페이지 주소').fill(slug);
  await p.getByLabel('페이지 제목').fill('<b>모퉁이</b> 책방');
  await p.getByRole('button', { name: '링크 추가' }).click();
  await p.getByLabel('링크 1 이름').fill('예약');
  await p.getByLabel('링크 1 주소').fill('https://example.com/book');
  await p.getByRole('button', { name: '저장', exact: true }).first().click();
  await p.waitForTimeout(800);
  const pub = await anon.request.get(base + '/l/' + slug);
  assert.equal(pub.status(), 200);
  const html = await pub.text();
  assert.ok(html.includes('&lt;b&gt;모퉁이&lt;/b&gt;'));
  assert.ok(!html.includes('<script'));
  result.checks.push('Link page saved from the mounted editor is public, escaped and script-free');
  await p.getByLabel('API 키 이름').fill('보고서 연동');
  await p.getByRole('button', { name: '키 만들기' }).click();
  const key = ((await p.getByLabel('새 API 키').textContent()) || '').trim();
  assert.match(key, /^cora_/);
  const api = await anon.request.get(base + '/api/v1/projects', {
    headers: { Authorization: 'Bearer ' + key },
  });
  assert.equal(api.status(), 200);
  assert.equal((await api.json()).projects.length, 1);
  await p.getByRole('button', { name: '폐기' }).first().click();
  await p.waitForTimeout(800);
  assert.equal(
    (
      await anon.request.get(base + '/api/v1/projects', {
        headers: { Authorization: 'Bearer ' + key },
      })
    ).status(),
    401
  );
  result.checks.push(
    'API key created in the mounted panel lists the owner project, and revoking it returns 401'
  );
  const help = await anon.request.get(base + '/help');
  assert.equal(help.status(), 200);
  assert.equal((await anon.request.get(base + '/api-docs')).status(), 200);
  assert.equal((await anon.request.get(base + '/api/discover')).status() >= 400, true);
  result.checks.push('Help and API docs are public; legacy operator API remains blocked');
  await p.screenshot({ path: path.join(out, 'publicpage.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'inputs-ui-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
