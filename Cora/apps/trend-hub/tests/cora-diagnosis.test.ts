import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import { comparePeers, type AccountSnapshot } from '../lib/cora/strategy-model';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
function snapshot(handle = 'own', likes = 10): AccountSnapshot {
  return {
    platform: 'instagram',
    handle,
    accountType: 'creator',
    source: 'public_observation',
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
      likes,
      comments: 2,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    })),
  };
}
const mixed = (s: AccountSnapshot) => ({
  ...s,
  posts: [
    ...s.posts,
    ...s.posts.map(p => ({
      ...p,
      id: 'reel' + p.id,
      url: p.url + '-reel',
      format: 'reel',
      likes: 100,
    })),
  ],
});
test('mixed-format means cannot compare with carousel-only peers; explicit format aligns numerator and denominators', () => {
  const own = mixed(snapshot()),
    peer = snapshot('peer', 20),
    all = diagnosisBundle(own, [peer]);
  assert.equal(all.comparison.eligible.length, 0);
  assert.match(all.comparison.audit[0].reasons.join(), /형식/);
  assert.ok(all.assessment.next.some(x => x.includes('형식')));
  const single = diagnosisBundle(own, [peer], 'carousel');
  assert.equal(single.diagnosis.postCount, 3);
  assert.equal(single.diagnosis.engagementRate, 1.2);
  assert.equal(single.comparison.median, 2.2);
  assert.equal(single.scope.format, 'carousel');
  assert.equal(single.assessment.loadedPostCount, 6);
  assert.equal(single.assessment.scopedPostCount, 3);
  assert.equal(single.references[0].posts[0].format, 'carousel');
});
test('missing values remain missing, observed zeros count, and public restrictions are not interpreted as weak performance', () => {
  const s = snapshot();
  s.posts[0].likes = null;
  s.posts[1].likes = 0;
  const v = diagnosisBundle(s, []);
  assert.equal(v.diagnosis.measuredCount, 2);
  assert.equal(v.diagnosis.engagementRate, 0.7);
  assert.equal(v.assessment.status, 'limited');
  assert.equal(v.assessment.coverage.find(x => x.key === 'likes')!.available, 2);
  assert.equal(v.assessment.coverage.find(x => x.key === 'saves')!.restricted, true);
  assert.ok(v.assessment.next.some(x => x.includes('누락')));
  assert.equal(diagnosisBundle({ ...s, followers: 0 }, []).diagnosis.engagementRate, null);
  assert.equal(diagnosisBundle({ ...s, posts: [] }, []).assessment.status, 'no_posts');
});
test('latest observation selection is order-independent, case/@ self-identity cannot inflate peers, and older compatible rows are not cherry-picked', () => {
  const old = snapshot('Peer', 50),
    latest = { ...snapshot('@peer', 0), observedAt: '2026-10-08T12:00:00Z', theme: '다른 주제' };
  for (const list of [
    [old, latest],
    [latest, old],
  ]) {
    const v = comparePeers(snapshot(), list);
    assert.equal(v.eligible.length, 0);
    assert.ok(v.audit.some(x => x.reasons.includes('같은 계정의 이전 또는 중복 관측')));
  }
  assert.equal(comparePeers(snapshot('own'), [snapshot('@OWN')]).eligible.length, 0);
});
test('each mismatch is explained; same-format types do not imply matched format proportions or observation ages', () => {
  const own = mixed(snapshot()),
    p = {
      ...mixed(snapshot('peer')),
      platform: 'youtube' as const,
      theme: '음식',
      timezone: 'UTC',
      followers: 3000,
      periodStart: '2026-09-02T00:00:00Z',
    };
  const v = comparePeers(own, [p]);
  for (const word of ['플랫폼', '주제', '시간대', '규모', '기간'])
    assert.ok(v.audit[0].reasons.some(r => r.includes(word)));
  const eligible = { ...mixed(snapshot('ok')), observedAt: '2026-10-09T00:00:00Z' };
  const c = comparePeers(own, [eligible]);
  assert.equal(c.observationGapDays, 1);
  assert.ok(c.warnings.some(w => w.includes('비중')));
  assert.ok(c.warnings.some(w => w.includes('관측 시각')));
});
test('reference ordering is explicit sample engagement ordering, with valid post evidence only and no growth score', () => {
  const own = snapshot(),
    peers = [snapshot('low', 0), snapshot('high', 50), snapshot('middle', 20)];
  peers[1].posts.push({
    ...peers[1].posts[0],
    id: 'missing',
    url: 'https://example.com/missing',
    likes: null,
    comments: 999,
  });
  const r = diagnosisBundle(own, peers).references;
  assert.deepEqual(
    r.map(x => x.handle),
    ['high', 'middle', 'low']
  );
  assert.ok(r.every(x => x.posts.length === 2));
  assert.ok(!r[0].posts.some(p => p.id === 'missing'));
  assert.match(r[0].reason, /등록 표본/);
  assert.equal(Object.hasOwn(r[0], 'growthScore'), false);
});
test('rank is suppressed for tiny target or cohort; observed tie rule is declared and duplicate rows do not inflate n', () => {
  const peers = Array.from({ length: 5 }, (_, i) => snapshot('p' + i, i * 10));
  assert.equal(comparePeers(snapshot(), peers.slice(0, 4)).percentile, null);
  assert.equal(
    comparePeers({ ...snapshot(), posts: snapshot().posts.slice(0, 2) }, peers).percentile,
    null
  );
  assert.equal(comparePeers(snapshot(), [...peers, ...peers]).eligible.length, 5);
  assert.equal(comparePeers(snapshot(), peers).percentile, 40);
});
test('unknown format rejects instead of silently producing an all-format diagnosis; inputs remain immutable', () => {
  const own = mixed(snapshot()),
    peers = [mixed(snapshot('peer'))],
    before = JSON.stringify([own, peers]);
  assert.throws(() => diagnosisBundle(own, peers, 'missing'), /존재하는/);
  diagnosisBundle(own, peers, 'carousel');
  assert.equal(JSON.stringify([own, peers]), before);
});
test('format diagnosis and authenticated reports use saved profile, export exact scope/audit/references, escape content and never mutate briefs', () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('owner@s8.test', 'synthetic-password'),
      other = s.signup('other@s8.test', 'synthetic-password'),
      c = s.clients.save(u.id, {
        name: '합성',
        audience: '독자',
        goal: '설명',
        voice: '차분',
        visualRules: '여백',
        pillars: '교육',
        avoid: '성장 보장',
        accent: '#205b4a',
      });
    const own = mixed(snapshot()),
      peer = snapshot('<script>peer</script>', 20);
    strategyAction(s, u.id, c.id, {
      action: 'save',
      version: 0,
      draft: {
        ...emptyStrategy(),
        snapshots: [own, peer],
        answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 운영 방향'])),
        knowledge: [
          {
            id: 'fact',
            title: '합성 사실',
            text: '합성 계정 진단의 확인 자료입니다.',
            url: '',
            enabled: true,
          },
        ],
      },
    });
    strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const before = strategyState(s, u.id, c.id);
    assert.equal(before.briefs.length, 1);
    const v = strategyExport(s, u.id, c.id, 'diagnosis', undefined, 'carousel').data as ReturnType<
      typeof diagnosisBundle
    > & { profileVersion: number };
    assert.equal(v.diagnosis.engagementRate, 1.2);
    assert.equal(v.comparison.median, 2.2);
    assert.equal(v.profileVersion, 1);
    assert.equal(v.assessment.scopedPostCount, 3);
    const html = strategyReportHtml(s, u.id, c.id, 'carousel');
    assert.match(html, /조회 형식: carousel/);
    assert.match(html, /&lt;script&gt;peer/);
    assert.ok(!html.includes('<script>peer'));
    assert.match(html, /比较|比較|비교 후보/);
    assert.match(html, /참여율/);
    assert.deepEqual(strategyState(s, u.id, c.id), before);
    assert.throws(
      () => strategyExport(s, other.id, c.id, 'diagnosis', undefined, 'carousel'),
      /NOT_FOUND/
    );
    assert.throws(() => strategyReportHtml(s, u.id, c.id, 'fake'), /존재하는/);
  } finally {
    s.close();
  }
});
