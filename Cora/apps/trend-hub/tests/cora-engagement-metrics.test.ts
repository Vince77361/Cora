import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reachEngagement, engagementDefinitions } from '../lib/cora/engagement-metrics';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import {
  comparePeers,
  diagnose,
  emptyStrategy,
  blankAnswers,
  type AccountSnapshot,
} from '../lib/cora/strategy-model';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
const snap = (): AccountSnapshot => ({
  platform: 'instagram',
  handle: 'synthetic',
  accountType: 'creator',
  source: 'owner_export',
  observedAt: '2026-10-09T00:00:00Z',
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-09-30T23:59:59Z',
  timezone: 'UTC',
  theme: '정보',
  followers: 1000,
  posts: [100, 10].map((reach, i) => ({
    id: String(i),
    url: 'https://example.com/' + i,
    publishedAt: '2026-09-10T00:00:00Z',
    format: 'carousel',
    likes: 10,
    comments: 0,
    shares: 999,
    saves: 999,
    views: null,
    reach,
  })),
});
test('reach uses arithmetic mean of post ratios, distinct from ratio of totals and followers; does not clamp rates', () => {
  const s = snap(),
    before = JSON.stringify(s),
    r = reachEngagement(s);
  assert.equal(r.value, 55);
  assert.notEqual(r.value, (100 * 20) / 110);
  assert.equal(diagnose(s).engagementRate, 1);
  assert.equal(r.measuredCount, 2);
  assert.equal(r.status, 'limited');
  assert.deepEqual(
    r.posts.map(p => p.value),
    [10, 100]
  );
  assert.equal(JSON.stringify(s), before);
  s.posts[1].likes = 20;
  assert.equal(reachEngagement(s).posts[1].value, 200);
  assert.equal(r.definition, engagementDefinitions.reach);
  assert.deepEqual(r.definition.numerator, ['likes', 'comments']);
});
test('observed zero remains valid; missing numerator, missing reach, and zero denominator are distinct disjoint exclusions', () => {
  const s = snap(),
    base = s.posts[0];
  s.posts = [
    { ...base, likes: 0, reach: 50 },
    { ...base, id: 'missing', likes: null, reach: null },
    { ...base, id: 'noReach', reach: null },
    { ...base, id: 'zeroReach', reach: 0 },
    { ...base, id: 'noComments', comments: null, reach: 20 },
  ];
  const r = reachEngagement(s);
  assert.equal(r.value, 0);
  assert.equal(r.measuredCount, 1);
  assert.deepEqual(r.excluded, {
    restricted: 0,
    numeratorMissing: 2,
    reachMissing: 1,
    reachZero: 1,
  });
  assert.equal(
    Object.values(r.excluded).reduce((n, v) => n + v, 0) + r.measuredCount,
    r.totalCount
  );
  assert.equal(r.posts[0].value, 0);
  assert.deepEqual(
    r.posts.map(p => p.excludedReason),
    [null, 'numeratorMissing', 'reachMissing', 'reachZero', 'numeratorMissing']
  );
});
test('public observations cannot calculate private reach even from a malformed legacy value; official null and empty owner stay unavailable', () => {
  const s = snap();
  const publicResult = reachEngagement({ ...s, source: 'public_observation' });
  assert.equal(publicResult.value, null);
  assert.equal(publicResult.status, 'restricted');
  assert.equal(publicResult.excluded.restricted, 2);
  assert.ok(publicResult.posts.every(p => p.denominator === null && p.value === null));
  const official = reachEngagement({
    ...s,
    source: 'official_api',
    posts: s.posts.map(p => ({ ...p, reach: null })),
  });
  assert.equal(official.value, null);
  assert.equal(official.status, 'unavailable');
  assert.equal(official.excluded.reachMissing, 2);
  assert.equal(reachEngagement({ ...s, posts: [] }).totalCount, 0);
  assert.equal(reachEngagement({ ...s, posts: [] }).value, null);
});
test('format scope changes reach evidence only within saved scope and cannot change follower cohort or references', () => {
  const s = snap();
  s.posts.push({
    ...s.posts[0],
    id: 'reel',
    url: 'https://example.com/reel',
    format: 'reel',
    likes: 100,
    reach: 10,
  });
  const peer = { ...s, handle: 'peer', posts: s.posts.map(p => ({ ...p, likes: 20 })) },
    before = JSON.stringify([s, peer]);
  const a = diagnosisBundle(s, [peer], 'carousel'),
    b = diagnosisBundle(s, [peer]);
  assert.equal(a.assessment.reachEngagement.value, 55);
  assert.equal(a.assessment.reachEngagement.totalCount, 2);
  assert.equal(b.assessment.reachEngagement.totalCount, 3);
  assert.equal(b.assessment.reachEngagement.status, 'descriptive');
  assert.deepEqual(a.comparison, comparePeers(s, [peer], 'carousel'));
  assert.deepEqual(a.diagnosis, diagnose({ ...s, posts: s.posts.slice(0, 2) }));
  assert.equal(JSON.stringify([s, peer]), before);
  assert.equal(a.assessment.metricDefinitions.version, 1);
  assert.equal(a.assessment.reachEngagement.scope.source, 'owner_export');
});
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@rates.test', 'synthetic-password'),
    other = s.signup('other@rates.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
      name: '합성 지표 검수',
      audience: '담당자',
      goal: '근거 확인',
      voice: '차분',
      visualRules: '여백',
      pillars: '정보',
      avoid: '보장',
      accent: '#205b4a',
    }),
    snapshot = snap();
  snapshot.posts[0].id = '<script>post</script>';
  const draft = {
    ...emptyStrategy(),
    snapshots: [snapshot],
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '합성자료',
        text: '사실과 편집 의견을 구분합니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, client.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, client.id, { action: 'confirm', version: 1, brandVersion: 1 });
  return { s, owner, other, client };
}
test('authenticated JSON and escaped HTML share definitions and post evidence; no write or prior brief mutation and no foreign reads', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.client.id),
      json = strategyExport(f.s, f.owner.id, f.client.id, 'diagnosis').data as {
        assessment: ReturnType<typeof diagnosisBundle>['assessment'];
      };
    assert.equal(json.assessment.reachEngagement.value, 55);
    assert.equal(json.assessment.metricDefinitions.followers.denominator, 'observed_followers');
    const html = strategyReportHtml(f.s, f.owner.id, f.client.id);
    assert.match(html, /도달 기준 좋아요·댓글률/);
    assert.match(html, /55/);
    assert.match(html, /&lt;script&gt;post/);
    assert.doesNotMatch(html, /<script>post/);
    assert.match(html, /분자 합계/);
    assert.match(html, /도달0/);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.client.id), before);
    assert.throws(() => strategyExport(f.s, f.other.id, f.client.id, 'diagnosis'), /NOT_FOUND/);
    assert.throws(() => strategyReportHtml(f.s, f.other.id, f.client.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('saving current reach evidence preserves old confirmed snapshot and follower diagnosis, with version conflicts still enforced', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.client.id),
      draft = structuredClone(before.profile.draft);
    draft.snapshots[0].posts[0].reach = 200;
    strategyAction(f.s, f.owner.id, f.client.id, { action: 'save', version: 1, draft });
    const after = strategyState(f.s, f.owner.id, f.client.id);
    assert.equal(after.assessment!.reachEngagement.value, 52.5);
    assert.equal(after.diagnosis!.engagementRate, before.diagnosis!.engagementRate);
    assert.deepEqual(after.briefs, before.briefs);
    assert.equal(after.briefs[0].snapshot!.posts[0].reach, 100);
    assert.throws(
      () => strategyAction(f.s, f.owner.id, f.client.id, { action: 'save', version: 1, draft }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
