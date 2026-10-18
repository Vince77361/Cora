import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { ocr, readingText } from '../lib/ocr.mjs';
import { similarity } from '../lib/text.mjs';

// 합성 숏폼 프레임. Vision 이 원본에서는 큰 제목 '200g 단위 판매' 를 놓쳤고, 흑백·대비 보정본에서는 읽었다.
const FRAME = path.join(import.meta.dirname, 'fixtures', 'ocr-missed-heading.png');

test('robust OCR 은 보정본에서만 읽힌 글자를 합친다', { timeout: 120000 }, async () => {
  const boxes = (await ocr([FRAME], { robust: true }))[FRAME];
  const text = readingText(boxes);
  assert.ok(similarity('200g 단위 판매', text) >= 0.9, text);
  assert.ok(boxes.find(b => b.text.includes('200g')).extra, '보정본에서만 읽힌 상자는 extra 표시');
  assert.ok(similarity('각각 18,000원과 16,000원', text) >= 0.9, text);
  // 같은 글자가 두 번 들어가지 않는다
  assert.equal(boxes.filter(b => b.text.includes('18,000')).length, 1);
});

test('robust OCR 은 같은 자리의 다른 판독을 alts 로 남긴다', { timeout: 120000 }, async () => {
  const boxes = (await ocr([FRAME], { robust: true }))[FRAME];
  for (const b of boxes) if (b.alts) { assert.ok(Array.isArray(b.alts)); assert.ok(!b.alts.includes(b.text)); }
});
