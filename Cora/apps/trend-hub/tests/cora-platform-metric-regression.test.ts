import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import {
  validateSnapshot,
  diagnose,
  emptyStrategy,
  blankAnswers,
  type AccountSnapshot,
  type Platform,
} from '../lib/cora/strategy-model';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import { reachEngagement } from '../lib/cora/engagement-metrics';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';

function snapshot(platform: Platform): AccountSnapshot {
  return {
    platform,
    handle: 'synthetic-' + platform,
    accountType: 'creator',
    source: 'owner_export',
    observedAt: '2026-10-09T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-09-30T23:59:59Z',
    timezone: 'UTC',
    theme: '정보',
    followers: 1000,
    posts: [1000, 0, null].map((views, i) => ({
      id: 'post-' + i,
      url: 'https://example.com/' + platform + '/' + i,
      publishedAt: '2026-09-10T00:00:00Z',
      format: 'video',
      likes: i === 2 ? null : 10,
      comments: i === 1 ? null : 0,
      shares: null,
      saves: null,
      views,
      reach: null,
    })),
  };
}
for (const platform of ['youtube', 'tiktok'] as const) {
  test(
    platform +
      ' imported unavailable fields remain null, and views never substitute for reach or missing reactions',
    () => {
      const input = snapshot(platform),
        before = JSON.stringify(input),
        s = validateSnapshot(input),
        r = diagnosisBundle(s, []);
      assert.deepEqual(s, input);
      assert.equal(r.diagnosis.averageViews, 500);
      assert.equal(r.diagnosis.viewCount, 2); // The observed zero counts, the missing third view does not.
      assert.equal(r.diagnosis.measuredCount, 1);
      assert.equal(r.diagnosis.engagementRate, 1); // Only the first post has both reaction counts.
      assert.equal(r.assessment.reachEngagement.value, null);
      assert.equal(r.assessment.reachEngagement.measuredCount, 0);
      assert.deepEqual(r.assessment.reachEngagement.excluded, {
        restricted: 0,
        numeratorMissing: 2,
        reachMissing: 1,
        reachZero: 0,
      });
      assert.deepEqual(
        r.assessment.reachEngagement.posts.map(p => [p.denominator, p.value, p.excludedReason]),
        [
          [null, null, 'reachMissing'],
          [null, null, 'numeratorMissing'],
          [null, null, 'numeratorMissing'],
        ]
      );
      for (const key of ['saves', 'shares', 'reach'])
        assert.deepEqual(
          r.assessment.coverage.find(c => c.key === key),
          { key, available: 0, total: 3, restricted: false }
        );
      assert.equal(r.referenceStatus, 'target_insufficient');
      assert.deepEqual(r.references, []);
      const missingFollowers = { ...s, followers: null };
      assert.equal(diagnose(missingFollowers).engagementRate, null);
      assert.equal(diagnose(missingFollowers).averageViews, 500);
      assert.equal(JSON.stringify(input), before);
    }
  );
}
test('all three public-observation platforms reject private values; Instagram API provenance cannot authorize other platforms', () => {
  for (const platform of ['instagram', 'youtube', 'tiktok'] as const) {
    const s = { ...snapshot(platform), source: 'public_observation' as const };
    assert.deepEqual(validateSnapshot(s), s);
    for (const field of ['saves', 'reach'] as const) {
      const forged = { ...s, posts: s.posts.map(p => ({ ...p, [field]: 0 })) };
      assert.throws(() => validateSnapshot(forged), /공개 관찰/);
    }
    // A legacy reach value still cannot turn a public observation into measurable private reach.
    const legacy = { ...s, posts: s.posts.map(p => ({ ...p, reach: 100 })) },
      before = JSON.stringify(legacy),
      r = reachEngagement(legacy);
    assert.equal(r.status, 'restricted');
    assert.equal(r.value, null);
    assert.equal(r.excluded.restricted, 3);
    assert.ok(r.posts.every(p => p.denominator === null && p.value === null));
    assert.equal(JSON.stringify(legacy), before);
    const official = {
      ...snapshot(platform),
      source: 'official_api' as const,
      origin: {
        kind: 'instagram_api' as const,
        accountId: '123',
        apiVersion: 'v23.0',
        pages: 1,
        examined: 3,
        partial: false,
        warnings: [],
      },
    };
    if (platform === 'instagram') assert.deepEqual(validateSnapshot(official), official);
    else assert.throws(() => validateSnapshot(official), /공식 API 수집 기록/);
  }
});
function databaseState(s: CoraStore) {
  return s.module(
    's143-readonly-inspector',
    db => () =>
      JSON.stringify(
        (
          db
            .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
            .all() as { type: string; name: string }[]
        ).map(row => ({
          schema: row,
          rows:
            row.type === 'table'
              ? db.prepare('SELECT * FROM "' + row.name + '" ORDER BY rowid').all()
              : [],
        }))
      )
  )();
}
test('saved YouTube and TikTok diagnosis reads preserve full old brief and all initialized schema rows across explicit revisions', () => {
  for (const platform of ['youtube', 'tiktok'] as const) {
    const s = new CoraStore(':memory:');
    try {
      const owner = s.signup('owner-' + platform + '@s143.test', 'synthetic-password'),
        other = s.signup('other-' + platform + '@s143.test', 'synthetic-password');
      const client = s.clients.save(owner.id, {
        name: '합성 ' + platform,
        audience: '담당자',
        goal: '자료 검수',
        voice: '차분',
        visualRules: '여백',
        pillars: '정보',
        avoid: '보장',
        accent: '#205b4a',
      });
      const input = {
        ...emptyStrategy(),
        answers: Object.fromEntries(
          Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
        ) as typeof blankAnswers,
        knowledge: [
          {
            id: 'fact',
            title: '합성 자료',
            text: '자료가 없는 지표를 추정하지 않습니다.',
            url: '',
            enabled: true,
          },
        ],
        snapshots: [snapshot(platform)],
      };
      strategyAction(s, owner.id, client.id, { action: 'save', version: 0, draft: input });
      strategyAction(s, owner.id, client.id, { action: 'confirm', version: 1, brandVersion: 1 });
      const original = strategyState(s, owner.id, client.id),
        oldBrief = JSON.stringify(original.briefs[0]);
      const oldRow = s.module(
        's143-old-brief-row',
        db => (id: string) => db.prepare('SELECT * FROM strategy_briefs WHERE id=?').get(id)
      )(original.briefs[0].id);
      const revised = JSON.parse(JSON.stringify(input)) as typeof input;
      revised.snapshots[0].posts[0].views = 2000;
      strategyAction(s, owner.id, client.id, { action: 'save', version: 1, draft: revised });
      const before = databaseState(s);
      const state = strategyState(s, owner.id, client.id);
      const exported = strategyExport(s, owner.id, client.id, 'diagnosis').data as {
        snapshot: AccountSnapshot;
        diagnosis: ReturnType<typeof diagnose>;
        assessment: ReturnType<typeof diagnosisBundle>['assessment'];
      };
      assert.deepEqual(exported.snapshot, revised.snapshots[0]);
      assert.equal(exported.diagnosis.averageViews, 1000);
      assert.equal(exported.diagnosis.engagementRate, 1);
      assert.equal(exported.assessment.reachEngagement.value, null);
      assert.equal(exported.assessment.reachEngagement.measuredCount, 0);
      const html = strategyReportHtml(s, owner.id, client.id);
      assert.ok(html.includes(platform));
      assert.match(html, /도달 누락 1/);
      assert.match(html, /분자 누락 2/);
      assert.equal(JSON.stringify(state.briefs[0]), oldBrief);
      assert.deepEqual(
        s.module(
          's143-old-brief-row',
          db => (id: string) => db.prepare('SELECT * FROM strategy_briefs WHERE id=?').get(id)
        )(state.briefs[0].id),
        oldRow
      );
      assert.throws(() => strategyExport(s, other.id, client.id, 'diagnosis'), /NOT_FOUND/);
      assert.throws(() => strategyReportHtml(s, other.id, client.id), /NOT_FOUND/);
      assert.equal(databaseState(s), before);
    } finally {
      s.close();
    }
  }
});
