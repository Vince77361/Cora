// 영상 문서 편집 함수와 사실 확인 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  countWord,
  replaceWord,
  textLimit,
  swapPhoto,
  usedPhotos,
  setTextStyle,
  chartToText,
  chartFromText,
} from '../utils/editing';
import { checkFacts } from '../services/fact-check';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';

const img = (c: string) => 'data:image/png;base64,' + Buffer.from(c).toString('base64');
const doc = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '샘플카페 하루',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'fade',
  scenes: [
    {
      id: 'a',
      headline: '평일 점심',
      body: '',
      captions: [
        { start: 0, end: 2, text: '오븐 안에 받아 가요.' },
        { start: 2, end: 3, text: '오븐 픽업이에요.' },
      ],
      narration: '오븐 안에 받아 가요. 오븐 픽업이에요.',
      motion: 'zoom',
      seconds: 3,
    },
    {
      id: 'b',
      headline: '라떼',
      body: '',
      captions: [{ start: 0, end: 2, text: '오븐에서 구운 빵도 있어요.' }],
      narration: '',
      motion: 'fade',
      seconds: 2,
    },
  ],
});

test('잘못 들린 단어를 모든 자막에서 세고 한 번 또는 전체에서 고칠 수 있다 (D122)', () => {
  assert.equal(countWord(doc(), '오븐'), 3);
  const one = replaceWord(doc(), '오븐', '5분', { scene: 0, caption: 0 });
  assert.equal(one.scenes[0].captions[0].text, '5분 안에 받아 가요.');
  assert.equal(one.scenes[0].captions[1].text, '오븐 픽업이에요.');
  assert.equal(
    one.scenes[0].narration,
    '5분 안에 받아 가요. 오븐 픽업이에요.',
    'the voice says the corrected sentence too'
  );
  const all = replaceWord(doc(), '오븐', '5분', { all: true });
  assert.equal(countWord(all, '오븐'), 0);
  assert.equal(all.scenes[1].captions[0].text, '5분에서 구운 빵도 있어요.');
  assert.deepEqual(validateVideoDoc(all), all);
  assert.equal(countWord(doc(), '오븐'), 3, 'the original document is not changed');
  assert.throws(() => replaceWord(doc(), '', 'x', { all: true }), /바꿀 단어/);
});

test('글자 수 제한은 바이트가 아니라 글자로 세고, 경고만 하고 막지 않는다 (D119)', () => {
  assert.deepEqual(textLimit('샘플카페 하루 특가', 14), { count: 10, max: 14, over: false });
  assert.deepEqual(textLimit('샘플카페 하루 평일 점심 특가 세트', 14), {
    count: 19,
    max: 14,
    over: true,
  });
  assert.deepEqual(textLimit('4,500원', undefined), { count: 6, max: null, over: false });
});

test('장면과 사진을 고르면 그 장면만 바뀌고 사진은 사용한 것으로 표시된다 (D121)', () => {
  const d = swapPhoto(doc(), 1, img('p1'));
  assert.equal(d.scenes[1].image, img('p1'));
  assert.equal(d.scenes[0].image, undefined);
  assert.deepEqual([...usedPhotos(d)], [img('p1')]);
  assert.throws(() => swapPhoto(doc(), 5, img('p1')), /장면/);
});

test('글꼴과 글자색은 한 장면 또는 영상 전체에 적용된다 (D120)', () => {
  const one = setTextStyle(doc(), { font: 'noto-sans-kr', color: '#ffd84d' }, { scene: 1 });
  assert.equal(one.scenes[1].font, 'noto-sans-kr');
  assert.equal(one.scenes[1].textColor, '#ffd84d');
  assert.equal(one.scenes[0].font, undefined);
  const all = setTextStyle(one, { font: 'noto-sans-kr', color: '#ffffff' }, { all: true });
  assert.equal(all.font, 'noto-sans-kr');
  assert.equal(all.textColor, '#ffffff');
  assert(
    all.scenes.every(s => s.font === undefined && s.textColor === undefined),
    'whole-video style clears per-scene overrides'
  );
  assert.throws(() => setTextStyle(doc(), { font: 'arial' as never }, { all: true }), /글꼴/);
  assert.deepEqual(validateVideoDoc(one), one);
});

test('브랜드 자료와 다른 가격·시간·날짜는 장면과 함께 표시된다 (작업 13-3)', () => {
  const facts =
    '샘플카페 하루 평일 점심 세트. 라떼 4,500원, 햄치즈 샌드위치 6,500원. 영업 11:30~14:00. 주문 후 5분 안에 픽업. 12월 19일까지 예약.';
  const d = doc();
  d.scenes[0].captions = [{ start: 0, end: 2, text: '라떼 5,000원, 5분 안에 받아 가요.' }];
  d.scenes[0].narration = '';
  d.scenes[1].headline = '영업 11:30~15:00';
  d.scenes[1].captions = [{ start: 0, end: 2, text: '12월 19일까지 예약하세요.' }];
  const found = checkFacts(d, facts);
  assert(
    found.some(
      f =>
        f.scene === 0 && f.value === '5,000원' && /라떼/.test(f.message) && f.expected === '4,500원'
    ),
    'menu price mismatch'
  );
  assert(
    found.some(f => f.scene === 1 && f.value === '15:00'),
    'time not in the material'
  );
  assert(
    !found.some(f => f.value === '5분' || f.value === '12월 19일' || f.value === '11:30'),
    'values in the material pass'
  );
});

test('브랜드 자료에 숫자가 있을 때, 사실처럼 들리지만 자료에 없는 말이 표시된다 (오븐 vs 5분)', () => {
  const found = checkFacts(doc(), '주문 후 5분 안에 픽업. 라떼 4,500원.');
  assert(
    found.some(f => f.value === '오븐' && f.expected === '5분'),
    '오븐 is suspected as a mishearing of 5분'
  );
});

test('메뉴 이름 뒤에 조사가 붙어도 자료의 가격과 맞는다', () => {
  const d = doc();
  d.scenes[1].captions = [];
  d.scenes[1].narration = '라떼는 5,000원이에요.';
  const found = checkFacts(d, '라떼 4,500원.');
  assert(
    found.some(
      f =>
        f.scene === 1 &&
        f.value === '5,000원' &&
        f.expected === '4,500원' &&
        /라떼 가격/.test(f.message)
    )
  );
});

test('차트 행은 "이름: 숫자" 줄로 입력하고 다시 바꿔도 같다 (F055)', () => {
  const c = chartFromText('라떼: 1,200\n 아메리카노：860 \n\n', ' 잔 ');
  assert.deepEqual(c, {
    unit: '잔',
    items: [
      { label: '라떼', value: 1200 },
      { label: '아메리카노', value: 860 },
    ],
  });
  assert.equal(chartToText(c), '라떼: 1200\n아메리카노: 860');
  assert.equal(chartFromText('  ', ''), undefined);
  assert.throws(() => chartFromText('라떼 많이', ''), /1번째 줄/);
});
