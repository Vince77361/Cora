// D26·D27 질문 카드 시험: 고르기 전 계속 단추 꺼짐, 추천·확인 안 된 점 표시, 쪽 번호, 답을 한 말풍선으로
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuestionCard, answerBubble, type QuestionPage } from '../components/cora/question-card';

const pages: QuestionPage[] = [
  {
    question: '이 후보를 어떻게 할까요?',
    options: [
      { value: 'selected', label: '이 기획 선택', recommended: true },
      { value: 'held', label: '보류', unverified: ['원문 인용 없음'] },
    ],
    freeText: { label: '이유' },
  },
  {
    question: '자료가 맞나요?',
    options: [
      { value: 'ok', label: '맞아요' },
      { value: 'change', label: '다시 고르기' },
    ],
  },
];

test('고르기 전에는 계속 단추가 꺼져 있고 추천·확인 안 된 점·쪽 번호가 보인다', () => {
  const html = renderToStaticMarkup(
    createElement(QuestionCard, { pages, submitLabel: '정하기', onSubmit: () => {} })
  );
  assert.match(html, /<button type="button" class="primary" disabled="">다음<\/button>/);
  assert.match(html, /추천/);
  assert.match(html, /확인 안 됨: 원문 인용 없음/);
  assert.match(html, /1\/2/);
  assert.match(html, /이유/);
  const one = renderToStaticMarkup(
    createElement(QuestionCard, {
      pages: [pages[0]],
      submitLabel: '정하기',
      onSubmit: () => {},
      onSkip: () => {},
    })
  );
  assert.match(one, /disabled="">정하기/);
  assert.match(one, /나중에 정하기/);
  assert.doesNotMatch(one, /1\/1/);
});

test('선택지와 자유 입력을 함께 보내면 한 말풍선에 두 내용이 남고, 여러 쪽은 한 번에 합친다', () => {
  assert.equal(
    answerBubble([pages[0]], [{ value: 'selected', text: ' 독자 질문이 구체적 ' }]),
    '이 기획 선택 · 독자 질문이 구체적'
  );
  assert.equal(
    answerBubble(pages, [
      { value: 'held', text: '' },
      { value: 'ok', text: '' },
    ]),
    '보류\n맞아요'
  );
});

// D80·D131 검토함: 승인 무효 표시와 받은·보낸 탭·상태 3단계·브랜드 필터
import { reviewStatusText, filterReviews, REVIEW_FILTERS } from '../lib/cora/review-status';
test('D80 승인 뒤 원본이 바뀌면 승인 v2 · 현재 v3(승인 무효)', () => {
  assert.equal(
    reviewStatusText({
      status: 'approved',
      effectiveStatus: 'stale',
      version: 2,
      current_version: 3,
    }),
    '승인 v2 · 현재 v3(승인 무효)'
  );
  assert.equal(
    reviewStatusText({
      status: 'pending',
      effectiveStatus: 'pending',
      version: 2,
      current_version: 2,
    }),
    '검토 대기'
  );
});
test('D131 내가 검토할 것·내가 보낸 것 탭과 상태 3단계·브랜드 필터', () => {
  const items = [
    { id: '1', owner_id: 'a', reviewer_id: 'b', effectiveStatus: 'pending', brand: '카페' },
    { id: '2', owner_id: 'b', reviewer_id: 'a', effectiveStatus: 'approved', brand: '책방' },
    {
      id: '3',
      owner_id: 'a',
      reviewer_id: 'c',
      effectiveStatus: 'changes_requested',
      brand: '책방',
    },
  ];
  assert.deepEqual(
    filterReviews(items, 'a', 'received', 'all', '').map(r => r.id),
    ['2']
  );
  assert.deepEqual(
    filterReviews(items, 'a', 'sent', 'all', '').map(r => r.id),
    ['1', '3']
  );
  assert.deepEqual(
    filterReviews(items, 'a', 'sent', 'changes_requested', '책방').map(r => r.id),
    ['3']
  );
  assert.deepEqual(
    REVIEW_FILTERS.map(f => f[1]),
    ['전체', '검토 대기', '반려', '승인']
  );
});

test('D27 여섯 질문은 카드 한 장 6쪽, 한 번 저장으로 여섯 답, 기록은 말풍선 하나', async () => {
  const { conceptPages, conceptInitial, applyConceptAnswers } =
    await import('../lib/cora/concept-questions');
  const { emptyStrategy } = await import('../lib/cora/strategy-model');
  const { undecidedKpiAnswer } = await import('../lib/cora/kpi-answer');
  const { answerBubble } = await import('../components/cora/question-card');
  const pages = conceptPages();
  assert.equal(pages.length, 6);
  assert.equal(pages[3].options.length, 2);
  const d = emptyStrategy(),
    answers = conceptInitial(d).map((a, i) =>
      i === 3 ? { value: 'undecided', text: '' } : { ...a, text: '답 ' + (i + 1) }
    );
  const next = applyConceptAnswers(d, answers);
  assert.deepEqual(Object.values(next.answers), [
    '답 1',
    '답 2',
    '답 3',
    undecidedKpiAnswer,
    '답 5',
    '답 6',
  ]);
  const bubble = answerBubble(pages, answers);
  assert.equal(bubble.split('\n').length, 6);
  assert.match(bubble, /아직 정하지 않기/);
  assert.equal(conceptInitial(next)[3].value, 'undecided');
  assert.equal(conceptInitial(next)[0].text, '답 1');
});
