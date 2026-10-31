import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  comparePeers,
  emptyStrategy,
  blankAnswers,
  validateSnapshot,
  type AccountSnapshot,
} from '../lib/cora/strategy-model';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import { CoraStore } from '../lib/cora/store';
import { strategyModule, strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
function snap(
  handle: string,
  accountType: AccountSnapshot['accountType'] = 'creator',
  likes = 10
): AccountSnapshot {
  return {
    platform: 'instagram',
    handle,
    accountType,
    source: accountType === 'professional' ? 'official_api' : 'owner_export',
    ...(accountType === 'professional'
      ? {
          origin: {
            kind: 'instagram_api' as const,
            accountId: '123',
            apiVersion: 'v23.0',
            pages: 1,
            examined: 3,
            partial: false,
            warnings: [],
          },
        }
      : {}),
    observedAt: '2026-10-08T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-09-30T23:59:59Z',
    timezone: 'Asia/Seoul',
    theme: '교육',
    followers: 1000,
    posts: Array.from({ length: 3 }, (_, i) => ({
      id: String(i),
      url: `https://example.com/${encodeURIComponent(handle)}/${i}`,
      publishedAt: '2026-09-10T00:00:00Z',
      format: 'carousel',
      topic: '합성 질문',
      likes,
      comments: 2,
      shares: null,
      saves: null,
      views: 0,
      reach: null,
    })),
  };
}
test('classified account types match exactly; a high performing different type cannot enter median or references', () => {
  for (const ownType of ['business', 'creator', 'personal'] as const) {
    const own = snap('own', ownType),
      peers = ['business', 'creator', 'personal'].map((t, i) =>
        snap('peer-' + t, t as AccountSnapshot['accountType'], i === 0 ? 999 : 20)
      ),
      before = JSON.stringify([own, peers]);
    const b = diagnosisBundle(own, peers);
    assert.deepEqual(
      b.comparison.eligible.map(p => p.accountType),
      [ownType]
    );
    assert.deepEqual(
      b.references.map(p => p.accountType),
      [ownType]
    );
    assert.equal(b.comparison.methodVersion, 'account-type-cohort-v1');
    assert.equal(b.comparison.targetAccountType, ownType);
    assert.equal(b.comparison.targetAccountTypeClassified, true);
    for (const row of b.comparison.audit)
      assert.equal(row.reasons.includes('계정 유형 불일치'), row.accountType !== ownType);
    assert.equal(JSON.stringify([own, peers]), before);
  }
});
test('unclassified official professional target retains its descriptive metrics while suppressing cohort and references', () => {
  const own = validateSnapshot(snap('own', 'professional')),
    peers = Array.from({ length: 6 }, (_, i) =>
      snap('p' + i, i === 0 ? 'creator' : 'professional', 20)
    );
  const b = diagnosisBundle(own, peers);
  assert.equal(b.diagnosis.engagementRate, 1.2);
  assert.equal(b.assessment.topics[0].postCount, 3);
  assert.equal(b.comparison.targetAccountTypeClassified, false);
  assert.equal(b.comparison.eligible.length, 0);
  assert.equal(b.comparison.median, null);
  assert.equal(b.comparison.percentile, null);
  assert.deepEqual(b.references, []);
  assert.ok(
    b.comparison.audit.every(p =>
      p.reasons.includes('비즈니스·크리에이터 등 세부 계정 유형 미확인')
    )
  );
  assert.ok(b.assessment.next.some(p => p.includes('별도 자료')));
  assert.equal(own.accountType, 'professional');
});
test('unclassified peer cannot inflate five-account percentile or produce a review reference', () => {
  const own = snap('own'),
    peers = Array.from({ length: 4 }, (_, i) => snap('p' + i, 'creator', i * 10));
  const b = diagnosisBundle(own, [...peers, snap('unclassified', 'professional', 999)]);
  assert.equal(b.comparison.eligible.length, 4);
  assert.equal(b.comparison.percentile, null);
  assert.ok(b.references.every(p => p.handle !== 'unclassified'));
  assert.equal(b.comparison.audit.find(p => p.handle === 'unclassified')!.source, 'official_api');
  const c = comparePeers(own, [...peers, snap('fifth', 'creator', 40)]);
  assert.equal(c.eligible.length, 5);
  assert.equal(c.percentile, 40);
});
test('latest incompatible account type excludes the whole peer identity without selecting an older compatible observation', () => {
  const own = snap('own'),
    old = snap('Peer'),
    latest = { ...snap('@peer', 'business', 999), observedAt: '2026-10-09T00:00:00Z' };
  for (const list of [
    [old, latest],
    [latest, old],
  ]) {
    const c = comparePeers(own, list);
    assert.equal(c.eligible.length, 0);
    assert.equal(c.median, null);
    assert.ok(c.audit[0].reasons.includes('계정 유형 불일치'));
    assert.ok(c.audit[1].reasons.includes('같은 계정의 이전 또는 중복 관측'));
  }
});
test('type matching preserves format scope, zero engagement, missing metrics and other exclusion reasons', () => {
  const own = snap('own'),
    mixed = {
      ...snap('same', 'creator', 0),
      source: 'public_observation' as const,
      posts: [
        ...snap('same', 'creator', 0).posts,
        {
          ...own.posts[0],
          id: 'reel',
          url: 'https://example.com/reel',
          format: 'reel',
          likes: 999,
        },
      ],
    };
  assert.equal(comparePeers(own, [mixed]).eligible.length, 0);
  const b = diagnosisBundle(own, [mixed], 'carousel');
  assert.equal(b.comparison.eligible.length, 1);
  assert.equal(b.comparison.median, 0.2);
  assert.equal(b.references[0].source, 'public_observation');
  assert.ok(b.references[0].posts.every(p => p.format === 'carousel'));
  const bad = {
    ...snap('bad', 'business'),
    followers: null,
    theme: '다른 주제',
    posts: snap('bad').posts.map(p => ({ ...p, likes: null })),
  };
  const c = comparePeers(own, [bad]);
  for (const reason of [
    '계정 유형 불일치',
    '주제 태그 불일치',
    '팔로워 분모 없음',
    '참여율 유효 게시물 3개 미만 또는 분모 없음',
  ])
    assert.ok(c.audit[0].reasons.includes(reason));
});
test('authenticated JSON and HTML retain type/source audit, escape labels, and never alter official originals or confirmed briefs', () => {
  const s = new CoraStore(':memory:');
  try {
    const owner = s.signup('owner@s56.test', 'synthetic-password'),
      other = s.signup('other@s56.test', 'synthetic-password'),
      c = s.clients.save(owner.id, {
        name: '합성',
        audience: '독자',
        goal: '설명',
        voice: '차분',
        visualRules: '여백',
        pillars: '교육',
        avoid: '성장 보장',
        accent: '#205b4a',
      });
    const draft = {
      ...emptyStrategy(),
      snapshots: [snap('own', 'professional'), snap('<script>peer</script>', 'professional')],
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 방향'])),
      knowledge: [
        {
          id: 'fact',
          title: '합성 사실',
          text: '이 자료는 테스트용 합성 자료입니다.',
          url: '',
          enabled: true,
        },
      ],
    };
    strategyModule(s).save(owner.id, c.id, 0, draft);
    strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const before = strategyState(s, owner.id, c.id);
    const data = strategyExport(s, owner.id, c.id, 'diagnosis').data as ReturnType<
      typeof diagnosisBundle
    >;
    assert.equal(data.comparison.median, null);
    assert.equal(data.comparison.audit[0].accountType, 'professional');
    assert.equal(data.comparison.audit[0].source, 'official_api');
    assert.equal(data.diagnosis.engagementRate, 1.2);
    const html = strategyReportHtml(s, owner.id, c.id);
    assert.match(html, /계정 유형: 프로페셔널 · 세부 유형 미확인/);
    assert.match(html, /&lt;script&gt;peer/);
    assert.ok(!html.includes('<script>peer'));
    assert.match(html, /공식 Instagram API 수집 기록/);
    assert.match(html, /세부 계정 유형 미확인/);
    assert.throws(() => strategyExport(s, other.id, c.id, 'diagnosis'), /NOT_FOUND/);
    assert.throws(() => strategyReportHtml(s, other.id, c.id), /NOT_FOUND/);
    assert.deepEqual(strategyState(s, owner.id, c.id), before);
    assert.deepEqual(before.briefs[0].snapshot, draft.snapshots[0]);
  } finally {
    s.close();
  }
});
