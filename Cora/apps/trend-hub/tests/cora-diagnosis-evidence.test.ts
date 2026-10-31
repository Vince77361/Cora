import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import type { AccountSnapshot } from '../lib/cora/strategy-model';
import { CoraStore } from '../lib/cora/store';
import { strategyAction } from '../lib/cora/strategy';
import { emptyStrategy } from '../lib/cora/strategy-model';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
// Synthetic Korean accounts only. Handles, numbers and URLs are fixtures.
function snap(
  handle: string,
  likes: (number | null)[],
  followers: number | null = 1000,
  extra: Partial<AccountSnapshot> = {}
): AccountSnapshot {
  return {
    platform: 'instagram',
    handle,
    accountType: 'creator',
    source: 'public_observation',
    observedAt: '2026-10-08T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-09-30T23:59:59Z',
    timezone: 'Asia/Seoul',
    theme: '육아 교육',
    followers,
    posts: likes.map((l, i) => ({
      id: `${handle}-${i}`,
      url: `https://example.com/${encodeURIComponent(handle)}/${i}`,
      publishedAt: `2026-09-${String(10 + i).padStart(2, '0')}T00:00:00Z`,
      format: 'carousel',
      likes: l,
      comments: l === null ? null : 1,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    })),
    ...extra,
  };
}
const peers = ['가', '나', '다', '라', '마'].map((h, i) =>
  snap('비교' + h, [10 + i * 5, 12 + i * 5, 14 + i * 5])
);

test('target without its own measurable rate gets no ranked references, only the reason and next step', () => {
  for (const target of [
    snap('대상', [null, null, null]),
    snap('대상', [5, 6]),
    snap('대상', [5, 6, 7], null),
  ]) {
    const b = diagnosisBundle(target, peers);
    assert.deepEqual(b.references, []);
    assert.equal(b.referenceStatus, 'target_insufficient');
    assert.ok(b.assessment.next.some(x => x.includes('대상 계정')));
    assert.equal(b.comparison.percentile, null);
  }
});

test('enough target data shows references with an explicit raw-count post selection method', () => {
  const b = diagnosisBundle(snap('대상', [5, 6, 7]), peers);
  assert.equal(b.referenceStatus, 'shown');
  assert.equal(b.references.length, 3);
  for (const r of b.references) {
    assert.match(r.postSelectionMethod, /좋아요\+댓글 합계/);
    assert.match(r.postSelectionMethod, /보정/);
    assert.ok(r.postsConsidered >= r.posts.length);
    assert.doesNotMatch(r.reason + r.postSelectionMethod, /성공 사례입니다|추천합니다|따라 하세요/);
  }
  assert.equal(diagnosisBundle(snap('대상', [5, 6, 7]), []).referenceStatus, 'no_eligible');
});

test('conflicting duplicate peer observations use only the latest; a stale higher row never becomes a reference', () => {
  const old = { ...snap('비교가', [900, 900, 900]), observedAt: '2026-10-01T00:00:00Z' };
  const b = diagnosisBundle(snap('대상', [5, 6, 7]), [old, ...peers]);
  assert.ok(b.references.every(r => r.engagementRate! < 100));
  assert.ok(b.comparison.audit.some(a => a.reasons.includes('같은 계정의 이전 또는 중복 관측')));
});

test('report JSON and HTML carry the same reference status and selection method as the API bundle', () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('diag-evidence@synthetic.test', 'synthetic-password'),
      c = s.clients.save(u.id, { name: '합성 육아', accent: '#205b4a' });
    strategyAction(s, u.id, c.id, {
      action: 'save',
      version: 0,
      draft: { ...emptyStrategy(), snapshots: [snap('대상', [null, 5]), ...peers] },
    });
    const data = strategyExport(s, u.id, c.id, 'diagnosis').data as unknown as Record<
      string,
      unknown
    >;
    assert.equal(data.referenceStatus, 'target_insufficient');
    assert.deepEqual(data.references, []);
    const html = strategyReportHtml(s, u.id, c.id);
    assert.match(html, /대상 계정의 참여율 유효 게시물이 3개 미만/);
    strategyAction(s, u.id, c.id, {
      action: 'save',
      version: 1,
      draft: { ...emptyStrategy(), snapshots: [snap('대상', [5, 6, 7]), ...peers] },
    });
    const shown = strategyExport(s, u.id, c.id, 'diagnosis').data as unknown as {
      referenceStatus: string;
      references: { postSelectionMethod: string }[];
    };
    assert.equal(shown.referenceStatus, 'shown');
    assert.ok(strategyReportHtml(s, u.id, c.id).includes(shown.references[0].postSelectionMethod));
  } finally {
    s.close();
  }
});
