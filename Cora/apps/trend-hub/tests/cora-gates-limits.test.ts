// D133 비활성 사유와 다음 행동, D44 상한 도달 안내 문장.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GatedButton, firstGate } from '../components/cora/gated-button';
import { limitNoticeFor, backlogNotice } from '../lib/cora/limit-notice';

test('비활성 버튼 옆에 사유와 다음 행동이 항상 함께 그려진다', () => {
  const gate = firstGate([
    [false, { reason: '안 보임' }],
    [true, { reason: '연결된 계정 없음', next: { label: '계정 연결', href: '/connect' } }],
  ]);
  const html = renderToStaticMarkup(
    React.createElement(GatedButton, { gate, onClick: () => {}, children: '조회' })
  );
  assert.match(html, /<button[^>]*disabled=""[^>]*>조회<\/button>/);
  assert.match(html, /연결된 계정 없음/);
  assert.match(html, /href="\/connect"[^>]*>계정 연결/);
  const open = renderToStaticMarkup(
    React.createElement(GatedButton, {
      gate: firstGate([[false, { reason: 'x' }]]),
      onClick: () => {},
      children: '조회',
    })
  );
  assert.doesNotMatch(open, /disabled/);
  assert.doesNotMatch(open, /gated-reason/);
});
test('대기 상한: 몇 개를 정리하면 되는지 문장과 결과함 링크', () => {
  const n = limitNoticeFor('BACKLOG_LIMIT:10:10:3')!;
  assert.equal(
    n.error,
    '대기 초안 10개가 차 있어(한도 10개) 새 초안 3개를 만들 수 없습니다. 결과함에서 3개를 정리하면 다시 만들 수 있습니다.'
  );
  assert.deepEqual(n.next, { label: '결과함 열기', href: '/prepare' });
  assert.match(backlogNotice(9, 10, 3).error, /2개를 정리하면/);
  assert.match(limitNoticeFor('CALL_LIMIT')!.error, /내일 0시/);
  assert.equal(limitNoticeFor('OTHER'), null);
});
