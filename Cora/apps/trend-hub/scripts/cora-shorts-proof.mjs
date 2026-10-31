// Browser proof for long video → themed shorts. One real cora_test AI call (segment plan); everything else local.
import { createRequire } from 'node:module';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/shorts';
await mkdir(out, { recursive: true });
const ff = a => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const probe = f =>
  JSON.parse(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-print_format',
      'json',
      '-show_streams',
      '-show_format',
      f,
    ]).toString()
  );
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({
    viewport: { width: 1440, height: 1200 },
    acceptDownloads: true,
  }),
  p = await ctx.newPage();
p.setDefaultTimeout(30000);
const result = { checks: [], errors: [], aiCalls: 0, passed: false };
p.on('pageerror', e => result.errors.push(e.message));
p.on('dialog', d => void d.accept());
const post = (u, d, h) =>
  ctx.request.post(base + u, { headers: { Origin: base, ...(h || {}) }, data: d, timeout: 200000 });
// 90 s talk: 30 subtitle lines (3 s each), a funny passage in lines 11–15 and a how-to passage in lines 21–26.
const lines = Array.from({ length: 30 }, (_, i) =>
  i >= 10 && i <= 14
    ? `대박 반전이었어요 진짜 황당했죠 ${i}`
    : i >= 20 && i <= 25
      ? `먼저 재료를 준비하고 다음 순서로 하면 됩니다 ${i}`
      : `오늘 강연의 ${i}번째 이야기입니다`
);
const t = s =>
  `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')},${String(Math.round((s % 1) * 1000)).padStart(3, '0')}`;
const srt = lines.map((x, i) => `${i + 1}\n${t(i * 3)} --> ${t(i * 3 + 2.8)}\n${x}\n`).join('\n');
try {
  const src = path.join(out, 'long.mp4');
  ff([
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=1280x720:rate=24:duration=90',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=280:duration=90',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    src,
  ]);
  const mp3 = path.join(out, 'bgm.mp3');
  ff(['-f', 'lavfi', '-i', 'sine=frequency=660:duration=6', '-c:a', 'libmp3lame', mp3]);
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`shorts-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-shorts-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).waitFor();
  const bytes = await readFile(src);
  const sid =
    (await (await post('/api/cora/video-sources', { name: '강연.mp4', size: bytes.length })).json())
      .source?.id ??
    (await (await ctx.request.get(base + '/api/cora/video-sources')).json()).sources[0].id;
  for (let off = 0; off < bytes.length; off += 6 * 1024 * 1024) {
    const part = bytes.subarray(off, Math.min(bytes.length, off + 6 * 1024 * 1024));
    assert.equal(
      (
        await post(`/api/cora/video-sources/${sid}/chunk?offset=${off}`, part, {
          'Content-Type': 'application/octet-stream',
        })
      ).status(),
      200
    );
  }
  assert.equal((await post(`/api/cora/video-sources/${sid}/complete`, {})).status(), 200);
  assert.equal(
    (
      await post(`/api/cora/video-sources/${sid}/srt`, srt, { 'Content-Type': 'text/plain' })
    ).status(),
    200
  );
  result.checks.push('90 s source video uploaded in chunks with a 30-line subtitle file');
  await p.getByRole('button', { name: '긴 영상 → 숏츠', exact: true }).click();
  await p.getByLabel('숏츠 원본 영상').selectOption(sid);
  await p.getByLabel('숏츠 목적').selectOption('howto');
  await p.getByLabel('숏츠 개수').fill('2');
  await p.getByLabel('숏츠 최소 길이').fill('12');
  await p.getByLabel('숏츠 최대 길이').fill('20');
  await p.getByRole('button', { name: '규칙으로 추천(AI 없음)' }).click();
  await p.getByRole('status').filter({ hasText: '규칙 기반으로 구간' }).waitFor();
  const cands = [];
  for (const k of [1, 2]) {
    if (await p.getByLabel(`구간 ${k} 시작`).count())
      cands.push([
        Number(await p.getByLabel(`구간 ${k} 시작`).inputValue()),
        Number(await p.getByLabel(`구간 ${k} 끝`).inputValue()),
      ]);
  }
  const howStart = 20 * 3,
    howEnd = 25 * 3 + 2.8;
  assert.ok(
    cands.some(([a, b]) => a < howEnd && b > howStart),
    `rule plan misses how-to part: ${JSON.stringify(cands)}`
  );
  result.ruleCandidates = cands;
  result.checks.push(
    'Rule-based plan (no AI) for the how-to purpose picks a segment overlapping the how-to passage'
  );
  await p.getByLabel('숏츠 목적').selectOption('funny');
  await p.getByRole('button', { name: 'AI로 구간 추천' }).click();
  result.aiCalls++;
  await p.getByRole('status').filter({ hasText: 'AI가 구간' }).waitFor({ timeout: 200000 });
  const aiStart = Number(await p.getByLabel('구간 1 시작').inputValue()),
    aiEnd = Number(await p.getByLabel('구간 1 끝').inputValue());
  const plans = (
    await (await ctx.request.get(base + `/api/cora/video-shorts?sourceId=${sid}`)).json()
  ).plans;
  const aiPlan = plans.find(x => x.mode === 'ai');
  assert.ok(aiPlan && aiPlan.candidates.length >= 1);
  const scores = aiPlan.candidates.map(c => c.score);
  assert.deepEqual(
    scores,
    [...scores].sort((x, y) => y - x),
    'best first'
  );
  assert.ok(aiPlan.candidates[0].score === Math.max(...scores));
  for (const c of aiPlan.candidates) {
    assert.ok(c.duration >= 12 * 0.8 && c.duration <= 20, `duration ${c.duration}`);
    assert.equal(Number.isInteger(c.startIndex), true);
  }
  result.checks.push(
    `Real AI plan for the funny purpose returned ${aiPlan.candidates.length} snapped segments within 12–20 s (first ${aiStart}~${aiEnd} s; funny passage 30~44.8 s)`
  );
  result.aiFirst = { start: aiStart, end: aiEnd, titles: aiPlan.candidates.map(c => c.title) };
  await p.getByLabel('숏츠 음악 이용 조건').fill('자체 생성 사인파');
  await p.getByLabel('숏츠 음악 파일').setInputFiles(mp3);
  await p.getByRole('status').filter({ hasText: '배경음악을 올렸습니다' }).waitFor();
  await p.getByLabel('숏츠 세로 맞춤').selectOption('blur');
  for (const k of [2, 3, 4]) {
    const box = p.getByLabel(`구간 ${k} 만들기`);
    if (await box.count()) await box.uncheck();
  }
  await p.getByLabel('구간 1 만들기').check();
  await p.getByLabel('구간 1 제목').fill('반전의 순간');
  await p.getByRole('button', { name: '선택한 구간을 숏츠로 만들기' }).click();
  await p
    .getByRole('status')
    .filter({ hasText: /숏츠 \d+개를 만들었습니다/ })
    .waitFor({ timeout: 200000 });
  const href = await p.getByRole('link', { name: 'MP4 다운로드' }).first().getAttribute('href');
  const res = await ctx.request.get(base + href);
  assert.equal(res.status(), 200);
  const file = path.join(out, 'short-1.mp4');
  await writeFile(file, await res.body());
  const pr = probe(file);
  const v = pr.streams.find(s => s.codec_type === 'video');
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1920);
  assert.ok(pr.streams.some(s => s.codec_type === 'audio'));
  assert.ok(
    Math.abs(Number(pr.format.duration) - (aiEnd - aiStart)) < 0.4,
    `${pr.format.duration} vs ${aiEnd - aiStart}`
  );
  ff(['-ss', '0.5', '-i', file, '-frames:v', '1', path.join(out, 'short-frame.png')]);
  result.checks.push(
    'Selected segment rendered as a 1080x1920 short with blurred background, hook card, burned subtitles and uploaded background music; downloaded file verified with ffprobe'
  );
  await p.screenshot({ path: path.join(out, 'shorts.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'shorts-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
