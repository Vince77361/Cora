// Browser proof for per-card text/photo settings and undo/redo. No AI calls.
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
const require = createRequire(import.meta.url),
  { chromium } = require(process.env.CORA_PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.CORA_TEST_URL || 'http://127.0.0.1:3211',
  out = process.env.CORA_PROOF_DIR || 'test-results/card-style';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 } }),
  p = await ctx.newPage();
p.setDefaultTimeout(20000);
const result = { checks: [], errors: [], passed: false };
p.on('pageerror', e => result.errors.push(e.message));
// 64x40 solid PNG built in memory so the proof needs no fixture file.
function pngFile() {
  const w = 64,
    h = 40,
    raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = 200;
      raw[o + 1] = 120;
      raw[o + 2] = 60;
    }
  }
  const crc = b => {
    let c = ~0;
    for (const v of b) {
      c ^= v;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (t, d) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const preview = async () =>
  decodeURIComponent(
    (await p.getByRole('img', { name: '2번 카드 미리보기' }).getAttribute('src')).replace(
      /^data:image\/svg\+xml;charset=utf-8,/,
      ''
    )
  );
const pause = () => p.waitForTimeout(700);
try {
  await p.goto(base + '/studio');
  await p.getByLabel('이메일', { exact: true }).fill(`style-${Date.now()}@example.test`);
  await p.getByLabel('비밀번호', { exact: true }).fill('Cora-style-test-123');
  await p.getByRole('button', { name: 'Cora 시작하기' }).click();
  await p.getByRole('button', { name: /예시로 먼저/ }).click();
  await p.getByRole('button', { name: /소재 방향 살펴보기/ }).click();
  await p
    .getByRole('button', { name: /이 방향으로 만들기/ })
    .first()
    .click();
  await p.getByRole('button', { name: '2번 카드 선택' }).click();
  assert.equal(await p.getByRole('button', { name: '실행 취소' }).isDisabled(), true);
  const body = await p.getByLabel('카드 본문').inputValue();
  const word = body.includes('독립출판물') ? '독립출판물' : body.slice(0, 4);
  await p.getByLabel('문자 정렬').selectOption('center');
  await pause();
  await p.getByLabel('강조할 단어').fill(word);
  await pause();
  await p.getByLabel('자간').selectOption('2');
  await pause();
  await p.getByLabel('본문 행간').selectOption('2');
  await pause();
  let svg = await preview();
  assert.match(svg, /text-anchor="middle"/);
  assert.match(svg, /letter-spacing="2"/);
  assert.ok(svg.includes(`font-weight="800">${word}</tspan>`));
  result.checks.push(
    'Alignment, emphasis word, letter spacing and line height change the card preview'
  );
  await p
    .getByLabel('사진 추가 또는 바꾸기')
    .setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: pngFile() });
  await p.getByRole('button', { name: '사진 빼기' }).waitFor();
  await pause();
  await p.getByLabel('사진 맞춤').selectOption('contain');
  await pause();
  await p.getByLabel('사진 밝기').fill('80');
  await pause();
  svg = await preview();
  assert.match(svg, /preserveAspectRatio="xMidYMid meet"/);
  assert.match(svg, /slope="0.8"/);
  result.checks.push('Uploaded photo fit and brightness change the card preview');
  await p.getByRole('button', { name: '실행 취소' }).click();
  svg = await preview();
  assert.ok(!svg.includes('slope="0.8"'));
  assert.match(svg, /xMidYMid meet/);
  await p.getByRole('button', { name: '실행 취소' }).click();
  svg = await preview();
  assert.match(svg, /xMidYMid slice/);
  await p.getByRole('button', { name: '다시 실행' }).click();
  await p.getByRole('button', { name: '다시 실행' }).click();
  svg = await preview();
  assert.match(svg, /slope="0.8"/);
  assert.equal(await p.getByRole('button', { name: '다시 실행' }).isDisabled(), true);
  await p.getByLabel('카드 제목').click();
  await p.keyboard.press('Control+z');
  assert.match(await preview(), /slope="0.8"/);
  await p.getByRole('img', { name: '2번 카드 미리보기' }).click();
  await p.keyboard.press('Control+z');
  assert.ok(!(await preview()).includes('slope="0.8"'));
  await p.keyboard.press('Control+Shift+z');
  assert.match(await preview(), /slope="0.8"/);
  result.checks.push(
    'Undo and redo step back and forth through edits; Ctrl+Z/Shift+Ctrl+Z work outside text fields and are left to the field inside them (real Mac Cmd+Z needs a manual check; automation did not deliver Meta+Z)'
  );
  await p.getByRole('button', { name: '작업 저장', exact: true }).click();
  await p.getByRole('status').filter({ hasText: '버전 1 저장 완료' }).waitFor();
  const list = (await (await ctx.request.get(base + '/api/cora/projects')).json()).projects;
  const saved = (await (await ctx.request.get(base + '/api/cora/projects/' + list[0].id)).json())
    .project;
  assert.deepEqual(
    { ...saved.slides[1].style },
    {
      align: 'center',
      emphasis: word,
      letterSpacing: 2,
      lineHeight: 2,
      imageFit: 'contain',
      imageBrightness: 0.8,
    }
  );
  const bad = await ctx.request.put(base + '/api/cora/projects/' + saved.id, {
    headers: { Origin: base },
    data: {
      ...saved,
      slides: saved.slides.map((s, i) => (i === 1 ? { ...s, style: { align: 'justify' } } : s)),
    },
  });
  assert.equal(bad.status(), 400);
  result.checks.push('Settings are saved on the server and invalid settings are refused');
  await p.screenshot({ path: path.join(out, 'editor-style.png'), fullPage: true });
  assert.deepEqual(result.errors, []);
  result.passed = true;
} catch (e) {
  result.failure = String(e);
  await p.screenshot({ path: path.join(out, 'failure.png'), fullPage: true });
  throw e;
} finally {
  await writeFile(path.join(out, 'card-style-proof.json'), JSON.stringify(result, null, 2));
  await browser.close();
}
console.log(result);
