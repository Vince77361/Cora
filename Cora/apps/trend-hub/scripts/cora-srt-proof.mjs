import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/timeline';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const a = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    timezoneId: 'Asia/Seoul',
  }),
  b = await browser.newContext(),
  p = await a.newPage(),
  q = await b.newPage();
const result = { checks: [], errors: [], passed: false };
p.setDefaultTimeout(20000);
p.on('pageerror', e => result.errors.push(e.message));
async function signup(page, email) {
  await page.goto(base + '/studio');
  await page.getByLabel('이메일', { exact: true }).fill(email);
  await page.getByLabel('비밀번호', { exact: true }).fill('Cora-publication-test-123');
  await page.getByRole('button', { name: 'Cora 시작하기' }).click();
  await page.getByRole('button', { name: /예시로 먼저/ }).waitFor();
}
const post = (ctx, url, data) => ctx.request.post(base + url, { headers: { Origin: base }, data });
try {
  const n = Date.now();
  await signup(p, `pub-owner-${n}@example.test`);
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  await p.getByLabel('선택한 장면 길이 (초)').fill('7');
  await p.getByLabel('선택한 장면 자막').fill('한글 자막 검수\n두 번째 줄');
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 2 저장 완료' }).waitFor();
  const projects = (await (await a.request.get(base + '/api/cora/projects')).json()).projects;
  const project = (
    await (await a.request.get(base + '/api/cora/projects/' + projects[0].id)).json()
  ).project;
  assert.equal(project.slides[0].seconds, 7);
  assert.equal(project.slides[0].subtitle, '한글 자막 검수\n두 번째 줄');
  result.checks.push('UI scene duration and Korean subtitle persist in saved project');
  const srtDownload = p.waitForEvent('download');
  await p.getByRole('button', { name: '편집 중인 SRT 자막 다운로드', exact: true }).click();
  await (await srtDownload).saveAs(path.join(out, 'editor.srt'));
  const editorSrt = await readFile(path.join(out, 'editor.srt'), 'utf8');
  assert.ok(editorSrt.includes('00:00:00,000 --> 00:00:07,000'));
  assert.ok(editorSrt.includes('한글 자막 검수'));
  result.checks.push('Editor exports actual UTF-8 Korean SRT before rendering');
  const dl = p.waitForEvent('download', { timeout: 180000 });
  await p.getByRole('button', { name: 'MP4 영상 만들기', exact: true }).click();
  await (await dl).saveAs(path.join(out, 'timeline.mp4'));
  result.checks.push(
    'Authenticated browser renders and downloads unequal-duration MP4 with subtitles'
  );
  const probe = JSON.parse(
    execFileSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_name,codec_type,width,height:format=duration',
        '-of',
        'json',
        path.join(out, 'timeline.mp4'),
      ],
      { encoding: 'utf8' }
    )
  );
  assert.ok(Math.abs(Number(probe.format.duration) - (project.slides.length * 3 + 4)) < 0.001);
  assert.ok(probe.streams.some(x => x.codec_name === 'mov_text'));
  const extracted = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', path.join(out, 'timeline.mp4'), '-map', '0:s:0', '-f', 'srt', '-'],
    { encoding: 'utf8' }
  );
  assert.ok(extracted.includes('00:00:00,000 --> 00:00:07,000'));
  assert.ok(extracted.includes('한글 자막 검수'));
  await writeFile(path.join(out, 'media-probe.json'), JSON.stringify(probe, null, 2));
  result.checks.push(
    'ffprobe confirms exact total duration and subtitle track; ffmpeg recovers Korean timed text'
  );
  await p.screenshot({ path: path.join(out, 'timeline-editor.png'), fullPage: true });
  const items = (await (await a.request.get(base + '/api/cora/workbench')).json()).items;
  const video = items.find(x => x.kind === 'video');
  assert.equal(video.data.seconds, project.slides.length * 3 + 4);
  assert.equal(video.data.subtitles, true);
  const sr = await a.request.get(base + '/api/cora/video/' + video.id + '?format=srt');
  assert.equal(sr.status(), 200);
  assert.equal(await sr.text(), editorSrt);
  assert.ok(sr.headers()['content-type'].includes('application/x-subrip'));
  assert.equal(
    (await b.request.get(base + '/api/cora/video/' + video.id + '?format=srt')).status(),
    401
  );
  assert.equal(
    (await a.request.get(base + '/api/cora/video/' + video.id + '?format=../../other')).status(),
    400
  );
  await signup(q, `other-srt-${Date.now()}@example.test`);
  assert.equal(
    (await b.request.get(base + '/api/cora/video/' + video.id + '?format=srt')).status(),
    404
  );
  result.checks.push(
    'Rendered SRT matches editor text; anonymous, other-user and arbitrary-format requests rejected'
  );
  assert.equal((await b.request.get(base + '/api/cora/video/' + video.id)).status(), 404);
  result.checks.push('Render metadata matches timeline; other-user download rejected');
  await p.getByLabel('선택한 장면 자막').fill('렌더 후 수정된 자막');
  await p.getByRole('button', { name: '소재 · 글 · 영상 대본 · 운영', exact: true }).click();
  await p.getByRole('button', { name: '자산 보관함', exact: true }).click();
  const savedDownload = p.waitForEvent('download');
  await p.getByRole('link', { name: '영상에 사용한 SRT 다운로드', exact: true }).click();
  await (await savedDownload).saveAs(path.join(out, 'rendered.srt'));
  assert.equal(await readFile(path.join(out, 'rendered.srt'), 'utf8'), editorSrt);
  result.checks.push(
    'Asset library downloads the original rendered subtitle even after editor text changes'
  );
  await p.screenshot({ path: path.join(out, 'srt-library.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'srt-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
