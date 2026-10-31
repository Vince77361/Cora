// D57 판 이동·비교 시험: 두 판의 카드 글을 같은 순서로 맞추고 바뀐 줄을 표시한다, 머리 표시는 'v2 / 3'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { compareDrafts, VersionNav } from '@/features/card-editor/components/version-nav';

const d = (slides: [string, string][], caption: string) => ({
  slides: slides.map(([headline, body], i) => ({ id: 's' + i, headline, body })),
  caption,
});

test('이전 판과 비교: 같은 장끼리 나란히, 바뀐 장과 캡션만 표시, 장수가 다르면 빈 칸', () => {
  const rows = compareDrafts(
    d(
      [
        ['제목', '본문'],
        ['둘', '본문2'],
      ],
      '캡션'
    ),
    d(
      [
        ['제목', '본문'],
        ['둘!', '본문2'],
        ['셋', '새 장'],
      ],
      '새 캡션'
    )
  );
  assert.deepEqual(
    rows.map(r => [r.index, r.changed]),
    [
      [0, false],
      [1, true],
      [2, true],
      [-1, true],
    ]
  );
  assert.equal(rows[2].prev, null);
  assert.equal(rows[3].cur!.body, '새 캡션');
});

test('머리 표시: 최신 판이면 v3 / 3, 이전 판을 보는 중이면 표시하고 첫 판에서는 ‹가 꺼진다', () => {
  const base = {
    projectId: 'p',
    currentVersion: 3,
    draft: { ...d([['a', 'b']], 'c') } as never,
    onOpen: () => {},
  };
  assert.match(
    renderToStaticMarkup(createElement(VersionNav, { ...base, viewing: null })),
    /v3 \/ 3/
  );
  const old = renderToStaticMarkup(createElement(VersionNav, { ...base, viewing: 1 }));
  assert.match(old, /v1 \/ 3 보는 중/);
  assert.match(old, /aria-label="이전 판" disabled=""/);
});
