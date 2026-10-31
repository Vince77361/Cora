// UI proof for the mounted ops panels: month calendar, thread drafts, recipe templates, normalized analytics and report links. No AI call.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/ops-ui';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  p = await ctx.newPage();
p.setDefaultTimeout(20000);
const result = { checks: [], errors: [], passed: false };
p.on('pageerror', e => result.errors.push(e.message));
p.on('dialog', d => void d.accept());
const csv =
  'date,title,reach,saves,likes,comments,shares,followers\n2026-09-01,첫 글,1000,50,80,5,3,1200\n2026-09-02,둘째,800,,60,4,2,1210\n2026-09-10,셋째,0,3,5,0,0,1230\n2026-09-15,넷째,1200,90,100,8,6,1260\n';
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`ops-ui-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-ops-ui-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '콘텐츠 달력', exact: true }).click();
  await p.getByLabel('연속 게시물 제목').fill('책방 모임 연재');
  await p.getByLabel('연속 게시물 1번째 글').fill('이번 주 목요일 책 모임을 엽니다.');
  await p.getByLabel('연속 게시물 2번째 글').fill('신청은 예약 페이지에서 받습니다.');
  await p.getByLabel('2번째 글에서 앞 글 인용').check();
  await p.getByRole('button', { name: '초안 저장' }).click();
  await p.getByRole('status').filter({ hasText: '연속 게시물 초안을 저장' }).waitFor();
  const threads = (await (await ctx.request.get(base + '/api/cora/ops-threads')).json()).threads;
  assert.equal(threads.length, 1);
  assert.equal(threads[0].posts[1].quotePrevious, true);
  const txt = await ctx.request.get(base + `/api/cora/ops-threads?id=${threads[0].id}&format=text`);
  assert.ok((await txt.text()).includes('신청은 예약 페이지'));
  result.checks.push(
    'Calendar tab shows the thread composer; a 2-post draft with quote flag saves and exports as text'
  );
  await p.getByRole('button', { name: '자동화 레시피', exact: true }).click();
  await p.getByLabel('예시 레시피 브랜드').fill('모퉁이 책방');
  await p.getByRole('button', { name: '내 레시피로 저장' }).first().click();
  await p.getByRole('status').filter({ hasText: '내 레시피로 저장했습니다' }).waitFor();
  const items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  assert.ok(items.some(i => i.kind === 'automation' && i.data.templateId === 'weekly-digest'));
  result.checks.push('Recipe template saved from the automation tab becomes an automation recipe');
  await p.getByRole('button', { name: '성과 분석', exact: true }).click();
  await p
    .getByLabel('성과 CSV 파일')
    .setInputFiles({ name: 'posts.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await p.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await p.getByRole('region', { name: '지표 정규화와 기간 비교' }).waitFor();
  await p.getByText(/비율 계산 \d+행/).waitFor();
  const body = await p.getByRole('region', { name: '지표 정규화와 기간 비교' }).innerText();
  assert.match(body, /도달 빈칸·0 1행/);
  assert.match(body, /팔로워 1200 \(2026-09-01\) → 1260 \(2026-09-15\), 변화 \+60/);
  result.checks.push(
    'Saved CSV analysis shows normalized rates with blank/zero reach excluded and follower change'
  );
  await p.getByLabel('기간 aFrom').fill('2026-09-01');
  await p.getByLabel('기간 aTo').fill('2026-09-05');
  await p.getByLabel('기간 bFrom').fill('2026-09-10');
  await p.getByLabel('기간 bTo').fill('2026-09-20');
  await p.getByRole('button', { name: '기간 비교 계산' }).click();
  await p.getByLabel('기간 비교 결과').waitFor();
  const href = await p.getByRole('link', { name: 'HTML 리포트' }).getAttribute('href');
  const rep = await ctx.request.get(base + href);
  assert.equal(rep.status(), 200);
  assert.match(await rep.text(), /<html/i);
  assert.equal(await p.getByRole('button', { name: 'AI 해석 받기' }).isDisabled(), true);
  result.checks.push(
    'Period comparison renders; HTML report downloads; AI question stays disabled until a question is typed (not called)'
  );
  await p.screenshot({ path: path.join(out, 'analysis.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'ops-ui-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
