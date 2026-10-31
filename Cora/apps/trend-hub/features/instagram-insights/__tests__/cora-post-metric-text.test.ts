// 게시물 지표 문장과 진단 화면의 지표 표시를 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { postMetricText } from '../index';
import { AccountDiagnosis } from '@/components/cora/account-diagnosis';
import { validateSnapshot } from '@/lib/cora/strategy-model';
(globalThis as { React?: typeof React }).React = React;

const post = (
  m: Partial<Record<'likes' | 'comments' | 'shares' | 'saves' | 'views' | 'reach', number | null>>
) => ({ likes: null, comments: null, shares: null, saves: null, views: null, reach: null, ...m });

test('좋아요와 댓글은 항상 보여 주고 없는 값은 자료 없음으로 쓴다', () => {
  assert.equal(postMetricText(post({ likes: 12, comments: null })), '좋아요 12 / 댓글 자료 없음');
});

test('관측된 인사이트 지표는 도달, 저장, 공유, 조회 순서로 뒤따른다', () => {
  assert.equal(
    postMetricText(post({ likes: 3, comments: 1, reach: 1200, saves: 0, shares: 4, views: 3400 })),
    '좋아요 3 / 댓글 1 / 도달 1,200 / 저장 0 / 공유 4 / 조회 3,400'
  );
});

test('관측되지 않은 인사이트 지표는 자료 없음을 되풀이하지 않고 뺀다', () => {
  assert.equal(
    postMetricText(post({ likes: 0, comments: 2, views: 90 })),
    '좋아요 0 / 댓글 2 / 조회 90'
  );
});

test('진단 화면은 공식 게시물마다 인사이트 숫자를 함께 보여 준다', () => {
  const snap = validateSnapshot({
    platform: 'instagram',
    handle: 'synthetic_account',
    accountType: 'professional',
    source: 'official_api',
    observedAt: '2026-10-09T12:00:00.000Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-10-01T00:00:00Z',
    timezone: 'UTC',
    theme: '교육',
    followers: 100,
    posts: [
      {
        id: '101',
        url: 'https://www.instagram.com/p/test101/',
        publishedAt: '2026-09-15T00:00:00.000Z',
        format: 'image',
        likes: 3,
        comments: 1,
        shares: 4,
        saves: 0,
        views: 3400,
        reach: 1200,
      },
    ],
    origin: {
      kind: 'instagram_api',
      accountId: '999',
      apiVersion: 'v23.0',
      pages: 1,
      examined: 1,
      partial: false,
      warnings: [],
    },
  });
  const html = renderToStaticMarkup(
    createElement(AccountDiagnosis, { snapshots: [snap], reportLink: () => '#' })
  );
  assert(
    html.includes('좋아요 3 / 댓글 1 / 도달 1,200 / 저장 0 / 공유 4 / 조회 3,400'),
    'post row lists the insight numbers'
  );
});
