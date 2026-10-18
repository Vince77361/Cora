import test from 'node:test';
import assert from 'node:assert/strict';
import { normalize, similarity, extractValues, allowedValues, unexpectedValues } from '../lib/text.mjs';
import { loadBriefs } from '../lib/brief.mjs';
const v = s => [...extractValues(s)].sort();

test('정규화는 부호·공백·줄바꿈을 무시한다', () => {
  assert.equal(normalize('12월 26일 시작 · 수강료\n120,000원'), normalize('12월26일시작•수강료 120000원'));
});

test('일치율은 기대 글자 기준, 순서대로 찾은 비율', () => {
  assert.equal(similarity('겨울방학 연산 특강', '겨울방학  연산 특강!'), 1);
  assert.ok(similarity('겨울방학 연산 특강', '겨울 연산') < 0.7);
  assert.ok(similarity('수강료 240,000원', '로고 수강료 240,000원 기타') === 1);
});

test('금액 표기가 달라도 같은 값', () => {
  assert.deepEqual(v('240,000원'), ['money:240000']);
  assert.deepEqual(v('24만 원'), ['money:240000']);
  assert.deepEqual(v('1만 2천원'), ['money:12000']);
});

test('날짜·시간·단위', () => {
  assert.deepEqual(v('12월 29일 오후 2시 50분 수업'), ['date:12-29', 'time:14:50']);
  assert.deepEqual(v('14:00'), ['time:14:00']);
  assert.deepEqual(v('2시간 동안'), ['num:2시간']);
  assert.deepEqual(v('40℃ 이하'), ['num:40도']);
  assert.deepEqual(v('40°C 이하'), ['num:40도']);
  assert.deepEqual(v('40 ° C 이하'), ['num:40도']);
  assert.deepEqual(v('500mL와 1L'), ['num:1l', 'num:500ml']);
});

test('쪽 번호는 값이 아니다', () => {
  assert.deepEqual(v('3/7'), []);
  assert.deepEqual(v('3 / 7 수강료 240,000원'), ['money:240000']);
});

test('브리프 사실의 다른 표기와 단계 번호는 허용된다', async () => {
  const { math, cafe } = await loadBriefs();
  assert.deepEqual(unexpectedValues('수강료 24만 원 · 01 · 오후 2시 · 12월 29일~1월 23일', math), []);
  assert.deepEqual(unexpectedValues('10월 18일·25일 3시', cafe), []);
});

test('브리프에 없는 값은 잡힌다', async () => {
  const { math } = await loadBriefs();
  assert.deepEqual(unexpectedValues('수강료 250,000원, 12월 30일 시작, 정원 10명', math).sort(), ['date:12-30', 'money:250000', 'num:10명']);
});

test('허용 값에 사실의 값이 들어 있다', async () => {
  const { damum } = await loadBriefs();
  const a = allowedValues(damum);
  for (const x of ['num:40도', 'num:30분', 'money:12900', 'money:16900', 'num:500ml', 'num:1l', 'num:2분']) assert.ok(a.has(x), x);
});

test('띄어 쓴 숫자 뒤에 낱말이 이어지면 단위로 보지 않는다(카드 번호 뒤 본문)', () => {
  assert.deepEqual(v('• 2 원두는 200g'), ['num:2', 'num:200g']);
  assert.deepEqual(v('• 7 매장은 매일'), ['num:7']);
  assert.deepEqual(v('4 기름 냄새'), ['num:4']);
  assert.deepEqual(v('35,000원이며 50분입니다'), ['money:35000', 'num:50분']);
  assert.deepEqual(v('18,000 원'), ['money:18000']);
  assert.deepEqual(v('24만 원이며'), ['money:240000']);
});

test('한글 단위는 숫자에 붙어 있을 때만 단위로 본다', () => {
  assert.deepEqual(v('• 5 매 수업 처음'), ['num:5']);
  assert.deepEqual(v('500 mL'), ['num:500ml']);
});

test('줄바꿈으로 단위와 떨어진 사실 숫자는 허용된다', async () => {
  const { math } = await loadBriefs();
  assert.deepEqual(unexpectedValues('하루 연산 루틴 20 문제로 시작합니다', math), []);
});


test('허용된 시각과 허용된 분이 이어 읽혀 생긴 시각은 허용한다(오후 2시 / 50분 수업)', async () => {
  const { math } = await loadBriefs();
  assert.deepEqual(unexpectedValues('오후 2시 50분 수업', math, { ocr: true }), []);
  assert.deepEqual(unexpectedValues('오후 2시 30분', math, { ocr: true }), ['time:14:30']);
});
