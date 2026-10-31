import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3218',
  out = process.env.CORA_PROOF_DIR || 'test-results/ops-features';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({
    viewport: { width: 1440, height: 1100 },
    timezoneId: 'Asia/Seoul',
  }),
  b = await browser.newContext(),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], numbers: {}, passed: false };
p.setDefaultTimeout(20000);
p.on('pageerror', e => result.errors.push(e.message));
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-ops-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (ctx, url, data) => ctx.request.post(base + url, { headers: { Origin: base }, data });
const get = async (ctx, url) => {
  const r = await ctx.request.get(base + url);
  return {
    status: r.status(),
    json: r.headers()['content-type']?.includes('json') ? await r.json() : null,
    text: r.headers()['content-type']?.includes('json') ? '' : await r.text(),
    headers: r.headers(),
  };
};
const seoulLocal = ms => new Date(ms + 9 * 3600e3).toISOString().slice(0, 16);
try {
  const n = Date.now(),
    email = `ops-review-${n}@example.test`;
  await signup(p, `ops-owner-${n}@example.test`);
  await signup(q, email);
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  await p.getByLabel('검토자 이메일', { exact: true }).fill(email);
  await p.getByRole('button', { name: '저장한 버전 검토 요청', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '저장본 v1 검토를 요청' }).waitFor();
  const review = (await (await a.request.get(base + '/api/cora/reviews')).json()).reviews[0];
  assert.equal(
    (
      await post(b, '/api/cora/reviews', {
        action: 'decide',
        id: review.id,
        status: 'approved',
        comment: '운영 기능 시험 승인',
      })
    ).status(),
    200
  );
  // F068 composer through the UI
  const whenMs = Date.now() + 10 * 86400e3,
    local = seoulLocal(whenMs).slice(0, 15) + '0';
  await p.getByRole('button', { name: '게시 준비함', exact: true }).click();
  await p.getByLabel('예약할 승인본', { exact: true }).selectOption(review.id);
  await p.getByLabel('예약 채널 이름', { exact: true }).fill('Bookshop Instagram');
  await p.getByLabel('예약 일시 (한국 시간)', { exact: true }).fill(local);
  await p.getByLabel('예약 메모 (선택)', { exact: true }).fill('증명용 메모');
  await p.getByLabel('예약 시각부터 모의 큐 자동 진행도 예약').check();
  await p.getByRole('button', { name: '새 예약 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '새 예약을 저장했습니다' }).waitFor();
  await p.screenshot({ path: path.join(out, 'composer-saved.png'), fullPage: true });
  const pubs = (await get(a, '/api/cora/publications')).json;
  assert.equal(pubs.livePublishing, false);
  assert.equal(pubs.publications.length, 1);
  const pub = pubs.publications[0];
  assert.equal(pub.scheduledAt, new Date(seoulLocalToMs(local)).toISOString());
  function seoulLocalToMs(l) {
    return Date.parse(l + ':00+09:00');
  }
  result.checks.push(
    `Composer UI saved one draft; Seoul ${local} stored as UTC ${pub.scheduledAt}; livePublishing=false`
  );
  let cal = (await get(a, '/api/cora/workbench')).json.items.filter(i => i.kind === 'calendar');
  assert.equal(cal.length, 1);
  assert.equal(cal[0].data.publicationId, pub.id);
  assert.equal(cal[0].data.status, 'planned');
  assert.equal(cal[0].data.note, '증명용 메모');
  let sched = (await get(a, '/api/cora/scheduler')).json.jobs.filter(
    j => j.kind === 'publication_tick'
  );
  assert.equal(sched.length, 1);
  assert.equal(sched[0].runAt, seoulLocalToMs(local));
  assert.equal(sched[0].state, 'active');
  result.checks.push(
    'Calendar item (kind calendar, planned) and scheduler publication_tick job (runAt = scheduled time, state active) exist'
  );
  await p.getByRole('button', { name: '새 예약 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '같은 예약이 이미 있어' }).waitFor();
  assert.equal((await get(a, '/api/cora/publications')).json.publications.length, 1);
  assert.equal((await get(a, '/api/cora/scheduler')).json.jobs.length, 1);
  assert.equal(
    (await get(a, '/api/cora/workbench')).json.items.filter(i => i.kind === 'calendar').length,
    1
  );
  result.checks.push('Repeating the composer creates no second draft, calendar item or job');
  const past = await post(a, '/api/cora/publications', {
    action: 'compose',
    reviewId: review.id,
    accountLabel: 'x',
    localDateTime: seoulLocal(Date.now() - 3600e3),
  });
  assert.equal(past.status(), 400);
  assert.match((await past.json()).error, /미래/);
  assert.equal(
    (
      await post(b, '/api/cora/publications', {
        action: 'compose',
        reviewId: review.id,
        accountLabel: 'x',
        localDateTime: local,
      })
    ).status(),
    404
  );
  result.checks.push('Past time refused (400); other account gets 404 for this review');
  // F067 month grid API
  const month = local.slice(0, 7),
    c = await get(a, '/api/cora/ops-calendar?month=' + month);
  assert.equal(c.status, 200);
  const cell = c.json.weeks.flat().find(x => x.date === local.slice(0, 10));
  assert.equal(cell.entries.length, 1);
  const e = cell.entries[0];
  assert.ok(e.calendar && e.publication && e.job);
  assert.equal(e.job.state, 'active');
  assert.equal(e.title.includes('책방') || e.title.length > 0, true);
  result.numbers.calendarEntriesInMonth = c.json.entryCount;
  assert.equal((await get(a, '/api/cora/ops-calendar?month=2026-13')).status, 400);
  assert.equal((await get(b, '/api/cora/ops-calendar?month=' + month)).json.entryCount, 0);
  assert.equal((await q.request.get(base + '/api/cora/ops-calendar')).status(), 200);
  result.checks.push(
    'Month grid API merges calendar item + draft + job on the right Seoul day; bad month 400; other account sees 0 entries'
  );
  // F065 recipes
  const rt = await get(a, '/api/cora/ops-recipes');
  assert.equal(rt.json.templates.length, 3);
  assert.deepEqual(
    rt.json.templates.map(t => t.title),
    ['주간 소식 요약', '시리즈 연재', '성과 기반 재가공']
  );
  const sv = await post(a, '/api/cora/ops-recipes', { templateId: 'series', brand: '책방' });
  assert.equal(sv.status(), 201);
  assert.equal(
    (await post(a, '/api/cora/ops-recipes', { templateId: 'series', brand: '책방' })).status(),
    200
  );
  const auto = (await get(a, '/api/cora/workbench')).json.items.filter(
    i => i.kind === 'automation'
  );
  assert.equal(auto.length, 1);
  assert.equal(auto[0].data.frequency, '주 1회');
  assert.equal((await post(a, '/api/cora/ops-recipes', { templateId: 'nope' })).status(), 404);
  assert.equal(
    (await get(b, '/api/cora/workbench')).json.items.filter(i => i.kind === 'automation').length,
    0
  );
  result.checks.push(
    '3 recipe templates; save creates one automation item (repeat is idempotent); other account has none'
  );
  // F071 threads
  const posts = [
    { text: '첫 글입니다' },
    { text: '두 번째 글', quotePrevious: true },
    { text: '세 번째 글' },
  ];
  const th = await post(a, '/api/cora/ops-threads', {
    action: 'create',
    title: '책방 연재',
    platform: 'threads',
    posts,
    attachDate: local.slice(0, 10),
  });
  assert.equal(th.status(), 201);
  const tid = (await th.json()).thread.id;
  assert.equal(
    (
      await post(a, '/api/cora/ops-threads', {
        action: 'create',
        title: 'x',
        posts: [{ text: '하나' }],
      })
    ).status(),
    400
  );
  assert.equal(
    (
      await post(a, '/api/cora/ops-threads', {
        action: 'create',
        title: 'x',
        posts: [{ text: 'a' }, { text: '가'.repeat(501) }],
      })
    ).status(),
    400
  );
  const tx = await get(a, `/api/cora/ops-threads?id=${tid}&format=text`);
  assert.match(tx.text, /2\/3 \[앞 글 인용\]/);
  assert.match(tx.headers['content-disposition'], /attachment/);
  const tj = await get(a, `/api/cora/ops-threads?id=${tid}&format=json`);
  assert.equal(tj.json.posts.length, 3);
  assert.equal(tj.json.simulationOnly, true);
  assert.equal((await get(b, `/api/cora/ops-threads?id=${tid}&format=text`)).status, 404);
  assert.equal((await get(b, '/api/cora/ops-threads')).json.threads.length, 0);
  const c2 = await get(a, '/api/cora/ops-calendar?month=' + month);
  assert.ok(
    c2.json.weeks
      .flat()
      .find(x => x.date === local.slice(0, 10))
      .entries.some(x => x.type === 'thread')
  );
  result.checks.push(
    'Thread draft: 1 post and 501-char post rejected, exports text/json as attachments, attached to a calendar date, hidden from other account'
  );
  // F087/F088/F089 analytics
  const csv =
    'date,title,reach,saves,likes,comments,shares,followers\n2026-08-03,A1,1000,50,100,10,5,1000\n2026-08-10,A2,500,10,0,,,1010\n2026-08-17,A3,,7,7,7,7,\n2026-08-24,A4,200,4,20,2,0,1040\n2026-09-07,B1,1000,100,200,20,10,1100\n2026-09-14,B2,400,8,40,4,,1150\n2026-09-21,<b>B3</b>,300,3,3,3,3,1300';
  const an = await post(a, '/api/cora/workbench', { action: 'analyze', csv });
  assert.equal(an.status(), 201);
  const aid = (await an.json()).item.id;
  const met = await get(
    a,
    `/api/cora/ops-analytics?analysisId=${aid}&aFrom=2026-08-01&aTo=2026-08-31&bFrom=2026-09-01&bTo=2026-09-30`
  );
  assert.equal(met.status, 200);
  const nm = met.json.normalized;
  assert.equal(nm.sample.reachEligibleRows, 6);
  assert.equal(nm.metrics.comments.missing, 1);
  assert.equal(nm.metrics.shares.n, 4);
  assert.equal(met.json.comparison.a.posts, 4);
  assert.equal(met.json.comparison.b.posts, 3);
  assert.equal(met.json.followers.change, 300);
  assert.ok(met.json.comparison.warnings.some(w => /p값/.test(w)));
  result.numbers.normalized = {
    sample: nm.sample,
    likesMedian: nm.metrics.likes.median,
    commentsN: nm.metrics.comments.n,
    sharesN: nm.metrics.shares.n,
  };
  result.numbers.followerChange = met.json.followers.change;
  assert.equal((await get(b, `/api/cora/ops-analytics?analysisId=${aid}`)).status, 404);
  assert.equal(
    (
      await get(
        a,
        `/api/cora/ops-analytics?analysisId=${aid}&aFrom=2026-08-01&aTo=2026-09-05&bFrom=2026-09-01&bTo=2026-09-30`
      )
    ).status,
    400
  );
  result.checks.push(
    'Normalized metrics (missing != 0, n shown), period comparison with sample sizes and no p-values, follower trend +300; other account 404; overlapping periods 400'
  );
  const rq = `/api/cora/ops-report?analysisId=${aid}&aFrom=2026-08-01&aTo=2026-08-31&bFrom=2026-09-01&bTo=2026-09-30`;
  const md = await get(a, rq + '&format=md'),
    html = await get(a, rq + '&format=html');
  assert.equal(md.status, 200);
  assert.match(md.headers['content-disposition'], /attachment.*\.md/);
  assert.ok(md.text.includes('## 기간 비교') && md.text.includes('## 한계'));
  assert.match(html.headers['content-disposition'], /attachment.*\.html/);
  assert.ok(
    html.text.includes('<h2>기간 비교</h2>') &&
      html.text.includes('&lt;b&gt;B3&lt;/b&gt;') &&
      !html.text.includes('<b>B3</b>')
  );
  assert.match(html.headers['content-security-policy'], /default-src 'none'/);
  assert.equal((await get(b, rq + '&format=md')).status, 404);
  await writeFile(path.join(out, 'report.html'), html.text);
  await writeFile(path.join(out, 'report.md'), md.text);
  result.numbers.reportBytes = { md: md.text.length, html: html.text.length };
  result.checks.push(
    'Report downloads as .md and .html attachments with escaped user text and CSP; other account 404'
  );
  // F070 republish through the UI: finish a simulation first
  await p.getByRole('button', { name: '게시 준비 새로고침' }).click();
  await p.getByRole('button', { name: '모의 단계 실행', exact: true }).click();
  await p.getByText('모의 접수됨 · 모의 전송 시도 1회', { exact: true }).waitFor();
  await new Promise(r => setTimeout(r, 10100));
  await p.getByRole('button', { name: '모의 단계 실행', exact: true }).click();
  await p.getByText('모의 완료 (실제 게시 아님) · 모의 전송 시도 1회', { exact: true }).waitFor();
  const rlocal = seoulLocal(Date.now() + 20 * 86400e3).slice(0, 15) + '0';
  await p.getByLabel('다시 게시 일시 (한국 시간)', { exact: true }).fill(rlocal);
  await p.getByRole('button', { name: '다시 게시 예약', exact: true }).click();
  await p
    .getByRole('status')
    .filter({ hasText: '새 게시 준비를 만들어 다시 게시를 예약했습니다' })
    .waitFor();
  const after = (await get(a, '/api/cora/publications')).json;
  assert.equal(after.publications.length, 2);
  assert.equal(after.republished.length, 1);
  assert.equal(after.republished[0].fromDraftId, pub.id);
  assert.notEqual(after.republished[0].toDraftId, pub.id);
  assert.equal(after.republished[0].toScheduledAt, new Date(seoulLocalToMs(rlocal)).toISOString());
  await p.getByText('다시 게시 기록').waitFor();
  await p.screenshot({ path: path.join(out, 'republished.png'), fullPage: true });
  const q0 = (await get(a, '/api/cora/publications/simulation')).json.jobs.find(
    j => j.draft_id === pub.id
  );
  assert.equal(q0.state, 'published');
  result.checks.push(
    'Republish UI: new draft + history old->new; old simulated job stays published'
  );
  const project = (await get(a, '/api/cora/projects/' + review.project_id)).json.project;
  const ch = await a.request.put(base + '/api/cora/projects/' + review.project_id, {
    headers: { Origin: base },
    data: { ...project, caption: '승인 뒤에 바꾼 문구', version: 1 },
  });
  assert.equal(ch.status(), 200, await ch.text());
  const refuse = await post(a, '/api/cora/publications', {
    action: 'republish',
    fromQueueId: q0.id,
    localDateTime: seoulLocal(Date.now() + 30 * 86400e3),
  });
  assert.equal(refuse.status(), 409);
  assert.match((await refuse.json()).error, /승인 이후 원본이 수정/);
  assert.equal((await get(a, '/api/cora/publications')).json.publications.length, 2);
  assert.equal(
    (
      await post(b, '/api/cora/publications', {
        action: 'republish',
        fromQueueId: q0.id,
        localDateTime: seoulLocal(Date.now() + 30 * 86400e3),
      })
    ).status(),
    404
  );
  result.checks.push(
    'Republish refused (409) after the source content changed since approval; other account 404'
  );
  // Security
  assert.equal(
    (
      await q.request.post(base + '/api/cora/ops-threads', {
        headers: { Origin: 'http://evil.example' },
        data: { action: 'create', title: 'x', posts: ['a', 'b'] },
      })
    ).status(),
    403
  );
  const anon = await browser.newContext();
  assert.equal((await anon.request.get(base + '/api/cora/ops-calendar')).status(), 401);
  await anon.close();
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'ops-features-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(JSON.stringify(result, null, 2));
