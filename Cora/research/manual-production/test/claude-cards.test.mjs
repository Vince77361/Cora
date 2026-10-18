import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBriefs } from '../lib/brief.mjs';
import { cardHtml } from '../make/card-html.mjs';
import { validateCardCopy } from '../make/copy.mjs';
const { math } = await loadBriefs();

test('대본 검증: 장수·첫/끝 장·글자 수·CTA', () => {
  const ok = { slides: [{ kind: 'cover', headline: '겨울방학 연산 습관', body: '하루 10분' }, ...Array.from({ length: 4 }, () => ({ kind: 'body', headline: '제목', body: '본문' })), { kind: 'cta', headline: '상담 신청', body: math.cta }], caption: '캡션' };
  assert.deepEqual(validateCardCopy(ok, math), []);
  const bad = { slides: [{ kind: 'body', headline: 'x'.repeat(40), body: 'y'.repeat(200) }], caption: '' };
  assert.deepEqual(validateCardCopy(bad, math).sort(), ['body:0', 'caption', 'count', 'cover', 'cta', 'headline:0']);
});

test('HTML 은 글자를 이스케이프하고 브랜드 색을 쓴다', () => {
  const html = cardHtml(math, { kind: 'cover', headline: '<b>제목</b>', body: '본문' }, 0, 6);
  assert.ok(html.includes('&lt;b&gt;제목&lt;/b&gt;'));
  assert.ok(html.includes(math.visual.primary));
  // 쪽 번호는 OCR 이 '7/8' 을 '78' 로 읽어 사실 오류로 오인하므로 숫자 대신 점으로 표시한다.
  assert.doesNotMatch(html, /\d+\s*\/\s*\d+/);
  assert.equal((html.match(/class="dot( on)?"/g) ?? []).length, 6);
  assert.equal((html.match(/class="dot on"/g) ?? []).length, 1);
});

test('제목은 줄 길이를 고르게 나눠 한 글자만 다음 줄로 넘어가지 않게 한다', async () => {
  const { sceneHtml } = await import('../make/video-html.mjs');
  assert.match(cardHtml(math, { kind: 'cover', headline: '제목', body: '' }, 0, 6), /h1\{[^}]*text-wrap:balance/);
  assert.match(sceneHtml(math, { heading: '제목' }, 'short'), /h1\{[^}]*text-wrap:balance/);
});

test('카드 v3: 브랜드 무늬, 보조색 바탕, 핵심 숫자 강조', () => {
  const body = cardHtml(math, { kind: 'body', headline: '수강료', body: '교재비 포함', key: '240,000원' }, 2, 7);
  assert.match(body, /class="motif grid"/);
  assert.match(body, new RegExp(`color-mix\\(in srgb, ${math.visual.secondary}`, 'i'));
  assert.match(body, /class="key"[^>]*>240,000원</);
  const cover = cardHtml(math, { kind: 'cover', headline: '제목', body: '' }, 0, 7);
  assert.match(cover, /class="motif grid"/);
  assert.doesNotMatch(cover, /class="key"/);
});

test('대본 검증: 핵심 숫자는 14자 이내', () => {
  const s = (key) => ({ slides: [{ kind: 'cover', headline: '표지', body: '' }, ...Array.from({ length: 4 }, () => ({ kind: 'body', headline: '제목', body: '본문', key })), { kind: 'cta', headline: '신청', body: math.cta }], caption: '캡션' });
  assert.deepEqual(validateCardCopy(s('240,000원'), math), []);
  assert.ok(validateCardCopy(s('아주아주아주아주긴핵심숫자표기'), math).includes('key:1'));
});
