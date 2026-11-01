import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { railItems, railLink, railItemFor, railFocus } from '@/lib/navigation/navigation-model';

test('왼쪽 메뉴는 만들기·결과·자동 게시·성과 추적·브랜드 순서이고 설정·도움말은 아래 묶음이다', () => {
  assert.deepEqual(
    railItems.filter(i => i.group === 'main').map(i => i.label),
    ['만들기', '결과', '자동 게시', '성과 추적', '브랜드·계정']
  );
  assert.deepEqual(
    railItems.filter(i => i.group === 'support').map(i => i.label),
    ['설정', '도움말']
  );
});

test('메뉴 주소는 고른 브랜드만 넘기고 작업·계정 값은 버린다', () => {
  const id = randomUUID();
  const query = `?clientId=${randomUUID()}&projectId=${randomUUID()}&token=secret`;
  for (const item of railItems) {
    const u = new URL(railLink(item.id, query, id), 'http://localhost');
    assert.equal(u.searchParams.get('clientId'), id);
    assert.deepEqual(
      [...u.searchParams.keys()].filter(k => !['clientId', 'view'].includes(k)),
      []
    );
  }
  assert.equal(railLink('autopost', '', undefined), '/results/autopost');
  assert.equal(railLink('brand', '', undefined), '/studio?view=clients');
});

test('지금 위치: 자동 게시·성과 추적은 결과와 따로 표시한다', () => {
  assert.equal(railItemFor('/results/autopost', ''), 'autopost');
  assert.equal(railItemFor('/results/tracking', '?clientId=x'), 'tracking');
  assert.equal(railItemFor('/library', ''), 'results');
  assert.equal(railItemFor('/studio', '?view=clients'), 'brand');
  assert.equal(railItemFor('/studio', ''), 'content');
  assert.equal(railItemFor('/video', '?new=1'), 'content');
  assert.equal(railItemFor('/settings', ''), 'settings');
  assert.equal(railItemFor('/help', ''), 'help');
  for (const legal of ['/terms', '/privacy', '/data-deletion'])
    assert.equal(railItemFor(legal, ''), null, legal + '은 메뉴의 어느 곳도 아니다');
});

test('카드·영상 편집 화면에서는 메뉴를 아이콘 폭으로 접는다', () => {
  assert.equal(railFocus('/studio', ''), true);
  assert.equal(railFocus('/video', '?id=1'), true);
  assert.equal(railFocus('/video', '?new=1'), false);
  assert.equal(railFocus('/video', ''), false);
  assert.equal(railFocus('/studio', '?view=clients'), false);
  assert.equal(railFocus('/library', ''), false);
  assert.equal(railFocus('/prepare', ''), false);
});
