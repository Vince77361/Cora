// D112 이번 달 조회 n / 한도 n · 다음 초기화 날짜, 한도에 닿으면 막고 사유를 적는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CoraStore } from '../lib/cora/store';
import { igQuotaModule, igQuotaMessage, nextReset, monthKey } from '../lib/cora/ig-quota';
import { GatedButton, firstGate } from '../components/cora/gated-button';

test('조회 한 번에 1씩 늘고, 한도에 닿으면 IG_QUOTA로 막는다', () => {
  const s = new CoraStore(':memory:');
  try {
    const q = igQuotaModule(s, 2),
      now = Date.parse('2026-10-20T03:00:00Z');
    assert.deepEqual(q.usage('u', now), { used: 0, limit: 2, resetsOn: '2026-11-01' });
    assert.equal(q.consume('u', now).used, 1);
    assert.equal(q.consume('u', now).used, 2);
    assert.throws(() => q.consume('u', now), /IG_QUOTA/);
    assert.equal(q.usage('other', now).used, 0);
    const full = q.usage('u', now),
      html = renderToStaticMarkup(
        React.createElement(GatedButton, {
          gate: firstGate([[full.used >= full.limit, { reason: igQuotaMessage(full) }]]),
          onClick: () => {},
          children: '계정 자료 읽고 미리보기',
        })
      );
    assert.match(html, /disabled/);
    assert.match(html, /이번 달 조회 한도\(2회\)에 닿았어요\. 11\/01에 다시/);
  } finally {
    s.close();
  }
});
test('한국 시간으로 달을 나눈다', () => {
  assert.equal(monthKey(Date.parse('2026-10-31T16:00:00Z')), '2026-11');
  assert.equal(nextReset(Date.parse('2026-12-10T00:00:00Z')), '2027-01-01');
});
