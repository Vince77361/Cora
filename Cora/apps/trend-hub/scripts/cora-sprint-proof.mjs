import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211';
const out = path.resolve(process.env.CORA_PROOF_DIR || 'test-results/cora-sprint');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const p = await ctx.newPage();
p.setDefaultTimeout(25000);
const report = { checks: [], errors: [], passed: false };
p.on('pageerror', e => report.errors.push(e.message));
const originalPush = report.checks.push.bind(report.checks);
report.checks.push = (...items) => {
  console.log(...items);
  return originalPush(...items);
};
p.on('response', r => {
  if (r.url().includes('/api/cora/'))
    console.log('API', r.status(), r.url().split('/api/cora/')[1]);
});

async function action(data) {
  const r = await ctx.request.post(base + '/api/cora/workbench', {
    headers: { Origin: base },
    data,
    timeout: 180000,
  });
  const v = await r.json();
  assert.equal(r.ok(), true, JSON.stringify(v));
  return v;
}
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`sprint-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-sprint-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영' }).click();
  await p.getByLabel('소재 제목', { exact: true }).fill('책방 독서 모임');
  await p
    .getByLabel('소재 본문', { exact: true })
    .fill(
      '모퉁이 책방은 목요일 저녁 7시에 독서 모임을 엽니다. 참여자는 읽고 있는 책을 가져옵니다. 신청은 책방에 문의합니다.'
    );
  await p.getByRole('button', { name: '소재 저장', exact: true }).click();
  await p.getByText('내 보관함에 저장했습니다.', { exact: true }).waitFor();
  report.checks.push('Material saved through UI');
  await p.getByRole('button', { name: '성과 분석', exact: true }).click();
  await p
    .getByLabel('CSV 데이터', { exact: true })
    .fill(
      'date,title,reach,saves,likes,comments\n2026-09-28,"첫, 글",1000,20,50,3\n2026-09-29,둘째,500,5,20,1\n2026-09-30,빈도달,,0,0,0'
    );
  await p.getByRole('button', { name: 'CSV 성과 분석', exact: true }).click();
  await p.getByText(/도달 가중 저장률은 1.67%/).waitFor();
  report.checks.push('CSV quoted field, missing reach and weighted save rate rendered');
  await p.screenshot({ path: path.join(out, 'analysis.png'), fullPage: true });
  await p.getByRole('button', { name: '콘텐츠 달력', exact: true }).click();
  await p.getByLabel('발행 계획 제목', { exact: true }).fill('독서 모임 안내');
  await p.getByLabel('예정 일시 (현재 기기 시간대)', { exact: true }).fill('2026-10-02T18:00');
  await p.getByRole('button', { name: '발행 계획 저장', exact: true }).click();
  await p.getByRole('heading', { name: '독서 모임 안내', exact: true }).waitFor();
  report.checks.push('Editorial calendar plan persisted without pretending to publish');
  await p.getByRole('button', { name: '자동화 레시피', exact: true }).click();
  await p.getByLabel('레시피 제목', { exact: true }).fill('모임 안내 반복');
  await p.getByLabel('반복할 지시', { exact: true }).fill('확인된 정보만으로 모임을 소개하세요.');
  await p.getByRole('button', { name: '레시피 저장', exact: true }).click();
  await p.getByRole('heading', { name: '모임 안내 반복', exact: true }).waitFor();
  report.checks.push('Reusable prompt recipe persisted');
  const extracted = await action({ action: 'fetch', url: 'https://example.com' });
  assert.ok(extracted.text.length > 30);
  report.checks.push('Live public HTTPS extraction succeeded');
  const rss = await action({ action: 'discover', query: '' });
  assert.ok(rss.articles.length > 0, 'No live RSS articles');
  report.checks.push(
    `Live RSS returned ${rss.articles.length} deduplicated articles (${rss.failed.length} feeds failed)`
  );
  await p.getByRole('button', { name: 'AI 글·대본', exact: true }).click();
  await p.getByLabel('브랜드·독자', { exact: true }).fill('모퉁이 책방 · 독자');
  await p
    .getByLabel('추가 지시', { exact: true })
    .fill('짧게 300자 이내. 자료에 없는 날짜와 가격을 만들지 마세요.');
  await p.getByRole('button', { name: 'AI 콘텐츠 생성', exact: true }).click();
  await p
    .getByText('생성 결과를 보관함에 저장했습니다. 내용을 검토한 뒤 사용해 주세요.', {
      exact: true,
    })
    .waitFor({ timeout: 180000 });
  assert.ok((await p.getByLabel(/^콘텐츠 본문/).inputValue()).length > 100);
  report.checks.push('Real gateway AI blog generated, editable and saved');
  await p.screenshot({ path: path.join(out, 'ai-blog.png'), fullPage: true });
  await p.getByRole('button', { name: '카드뉴스 제작실로', exact: true }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: 'AI로 카드 다시 쓰기', exact: true }).click();
  await p
    .getByRole('status')
    .filter({ hasText: /deepseek/ })
    .waitFor({ timeout: 180000 });
  report.checks.push('Real AI JSON cards returned into editor');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const dl = p.waitForEvent('download', { timeout: 180000 });
  await p.getByRole('button', { name: 'MP4 영상 만들기', exact: true }).click();
  const download = await dl;
  await download.saveAs(path.join(out, 'cora-reel.mp4'));
  report.checks.push('MP4 rendered on server and downloaded through authenticated browser');
  await p.screenshot({ path: path.join(out, 'ai-cards-video.png'), fullPage: true });
  await p.reload();
  const items = (await (await ctx.request.get(base + '/api/cora/workbench')).json()).items;
  for (const kind of ['material', 'analysis', 'calendar', 'automation', 'blog', 'video'])
    assert.ok(
      items.some(x => x.kind === kind),
      kind
    );
  report.checks.push('All six work item types survive reload');
  const outsider = await browser.newContext();
  assert.equal(
    (
      await outsider.request.get(base + '/api/cora/video/' + items.find(x => x.kind === 'video').id)
    ).status(),
    401
  );
  report.checks.push('Anonymous video access rejected');
  await outsider.close();
  assert.deepEqual(report.errors, []);
  report.passed = true;
} catch (e) {
  report.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'sprint-proof.json'), JSON.stringify(report, null, 2));
  await browser.close();
}
console.log(JSON.stringify(report, null, 2));
