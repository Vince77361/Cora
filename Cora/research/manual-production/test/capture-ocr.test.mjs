import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { capture } from '../lib/chrome.mjs';
import { pngSize } from '../lib/png.mjs';
import { ocr, readingText } from '../lib/ocr.mjs';
import { similarity } from '../lib/text.mjs';

const page = body => `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1080px;height:1350px;background:#fff;color:#111;font-family:'Apple SD Gothic Neo'">${body}</body>`;

test('HTML 을 정확한 크기의 PNG 로 캡처하고 한국어를 읽는다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-cap-'));
  const html = path.join(dir, 'a.html'), png = path.join(dir, 'a.png');
  const expected = ['겨울방학 연산 습관 특강', '수강료는 4주 240,000원이며 교재비가 포함됩니다.', '상담 신청은 12월 19일까지'];
  await writeFile(html, page(`<div style="padding:120px 96px"><h1 style="font-size:84px">${expected[0]}</h1><p style="font-size:44px;line-height:1.6">${expected[1]}<br>${expected[2]}</p></div>`));
  await capture(html, png, { width: 1080, height: 1350 });
  assert.deepEqual(pngSize(await readFile(png)), { width: 1080, height: 1350 });
  const boxes = (await ocr([png]))[png];
  const sim = similarity(expected.join(' '), readingText(boxes));
  console.log('OCR 기준선 일치율', sim.toFixed(3));
  assert.ok(sim >= 0.95, `일치율 ${sim}`);
  for (const b of boxes) for (const k of ['x', 'y', 'w', 'h']) assert.ok(b[k] >= 0 && b[k] <= 1);
  const title = boxes.find(b => b.text.includes('겨울방학'));
  assert.ok(title.y < 0.2, '제목은 위쪽에 있어야 한다(왼쪽 위 기준 좌표)');
});

test('투명 배경 캡처', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-cap-'));
  const html = path.join(dir, 't.html'), png = path.join(dir, 't.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:transparent"><div style="margin-top:900px;font-size:60px;color:#fff;background:#000c">자막</div></body>`);
  await capture(html, png, { width: 1080, height: 1920, transparent: true });
  assert.deepEqual(pngSize(await readFile(png)), { width: 1080, height: 1920 });
});
