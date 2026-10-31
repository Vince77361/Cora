import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import {
  validateSnapshot,
  emptyStrategy,
  blankAnswers,
  protectOfficialSnapshots,
  type AccountSnapshot,
} from '../lib/cora/strategy-model';
import { diagnosisBundle } from '../lib/cora/diagnosis-model';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
import { strategyRecovery } from '../lib/cora/strategy-recovery';
import { collectInstagramSnapshot } from '../lib/cora/instagram-snapshot';
function snap(): AccountSnapshot {
  return {
    platform: 'instagram',
    handle: 'synthetic',
    accountType: 'creator',
    source: 'owner_export',
    observedAt: '2026-10-09T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-10-08T00:00:00Z',
    timezone: 'UTC',
    theme: '설명',
    followers: 1000,
    posts: Array.from({ length: 7 }, (_, i) => ({
      id: String(i),
      url: 'https://example.com/post/' + i,
      publishedAt: `2026-09-${String(i + 10).padStart(2, '0')}T00:00:00Z`,
      format: i === 1 ? 'reel' : 'carousel',
      ...(i < 4 ? { topic: '질문' } : i === 4 ? { topic: '소개' } : {}),
      likes: i === 0 ? 999 : i === 2 ? null : 0,
      comments: i === 3 ? null : 0,
      shares: null,
      saves: null,
      views: i === 0 ? null : i === 1 ? 0 : i === 2 ? 100 : null,
      reach: null,
    })),
  };
}
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@topics.test', 'synthetic-password'),
    editor = s.signup('editor@topics.test', 'synthetic-password'),
    other = s.signup('other@topics.test', 'synthetic-password'),
    c = s.clients.save(owner.id, {
      name: '합성 주제',
      audience: '독자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '자료',
      avoid: '보장',
      accent: '#205b4a',
    });
  const draft = {
    ...emptyStrategy(),
    snapshots: [snap()],
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '합성',
        text: '합성 자료로 질문을 설명하는 테스트입니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const m = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, m.id, true, m.version);
  return { s, owner, editor, other, c, draft };
}
test('optional topics preserve legacy posts, trim and clear labels, and reject invalid one-line input', () => {
  const s = snap();
  const legacy = { ...s, posts: s.posts.map(({ topic, ...p }) => p) };
  assert.deepEqual(validateSnapshot(legacy), legacy);
  const p = s.posts[0];
  assert.equal(
    validateSnapshot({ ...s, posts: [{ ...p, topic: '  질문  ' }] }).posts[0].topic,
    '질문'
  );
  assert.equal(
    Object.hasOwn(validateSnapshot({ ...s, posts: [{ ...p, topic: '   ' }] }).posts[0], 'topic'),
    false
  );
  for (const topic of [null, 4, 'x'.repeat(81), '질문\n소개', 'a\u0000b'])
    assert.throws(() => validateSnapshot({ ...s, posts: [{ ...p, topic }] }));
});
test('topic statistics retain observed zeros and independent missing denominators without turning them into ranks', () => {
  const a = diagnosisBundle(snap(), []).assessment;
  const q = a.topics.find(t => t.topic === '질문')!;
  assert.equal(q.postCount, 4);
  assert.equal(q.measuredCount, 2);
  assert.equal(q.missingEngagementCount, 2);
  assert.equal(q.engagementRate, 49.95);
  assert.equal(q.averageViews, 50);
  assert.equal(q.viewCount, 2);
  assert.equal(q.status, 'limited');
  assert.deepEqual(q.formats, ['carousel', 'reel']);
  assert.equal(a.topics.find(t => t.topic === '소개')!.engagementRate, 0);
  assert.equal(a.topics.find(t => t.topic === null)!.postCount, 2);
  assert.equal(Object.hasOwn(q, 'percentile'), false);
  assert.equal(
    diagnosisBundle({ ...snap(), followers: null }, []).assessment.topics[0].status,
    'unavailable'
  );
});
test('format scope and recent-source selection apply within each label; high engagement cannot win a recent slot', () => {
  const s = snap(),
    before = JSON.stringify(s),
    all = diagnosisBundle(s, []);
  assert.deepEqual(
    all.assessment.topics[0].posts.map(p => p.id),
    ['3', '2', '1']
  );
  assert.match(all.assessment.topics[0].selectionMethod, /최근/);
  const one = diagnosisBundle(s, [], 'carousel');
  assert.equal(one.assessment.topics[0].postCount, 3);
  assert.deepEqual(one.assessment.topics[0].formats, ['carousel']);
  assert.equal(one.assessment.topics[0].averageViews, 100);
  assert.equal(one.assessment.topics[0].viewCount, 1);
  assert.equal(JSON.stringify(s), before);
  const literal = { ...s, posts: [{ ...s.posts[5], topic: '미분류' }, s.posts[6]] };
  assert.deepEqual(
    diagnosisBundle(literal, []).assessment.topics.map(t => t.topic),
    ['미분류', null]
  );
});
test('topic save remains owner/CAS guarded and leaves metrics, other snapshots and confirmed brief untouched', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.c.id);
    const peer = {
      ...snap(),
      handle: 'peer',
      posts: snap().posts.map(p => ({ ...p, url: p.url + '/peer' })),
    };
    const d = {
      ...f.draft,
      snapshots: [{ ...snap(), posts: snap().posts.map(p => ({ ...p, topic: '수정' })) }, peer],
    };
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 1, draft: d });
    const after = strategyState(f.s, f.owner.id, f.c.id);
    assert.deepEqual(after.briefs, before.briefs);
    assert.deepEqual(after.profile.draft.snapshots[1], peer);
    assert.equal(after.profile.draft.snapshots[0].posts[0].likes, 999);
    assert.throws(
      () => strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 1, draft: d }),
      /CONFLICT/
    );
    assert.throws(
      () => strategyAction(f.s, f.editor.id, f.c.id, { action: 'save', version: 2, draft: d }),
      /소유자/
    );
    assert.throws(() => strategyState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.equal(strategyState(f.s, f.editor.id, f.c.id).assessment!.topics[0].topic, '수정');
  } finally {
    f.s.close();
  }
});
test('recovery labels remain a separate owner-only draft and exports use saved scope with escaped labels', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.c.id),
      draft = {
        ...f.draft,
        snapshots: [
          {
            ...snap(),
            posts: snap().posts.map(p => ({ ...p, topic: '<script>unsaved</script>' })),
          },
        ],
      };
    const recovery = {
      version: 1,
      draft,
      proposal: null,
      expectedProposal: null,
      material: { title: '', text: '', url: '' },
      snapshotText: 'invalid raw JSON preserved',
      updatedAt: new Date().toISOString(),
    };
    strategyRecovery(f.s, f.owner.id, f.c.id, { operation: 'put', recoveryVersion: 0, recovery });
    assert.equal(
      strategyRecovery(f.s, f.owner.id, f.c.id).payload!.draft.snapshots[0].posts[0].topic,
      '<script>unsaved</script>'
    );
    assert.throws(() => strategyRecovery(f.s, f.editor.id, f.c.id), /소유자/);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
    assert.doesNotMatch(strategyReportHtml(f.s, f.owner.id, f.c.id), /unsaved/);
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 1, draft });
    const state = strategyState(f.s, f.owner.id, f.c.id),
      v = strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis', undefined, 'carousel').data as {
        analysisVersion: string;
        assessment: ReturnType<typeof diagnosisBundle>['assessment'];
      };
    assert.equal(v.analysisVersion, 'format-cohort-topics-v3');
    assert.equal(v.assessment.topics[0].postCount, 6);
    const html = strategyReportHtml(f.s, f.owner.id, f.c.id, 'carousel');
    assert.match(html, /&lt;script&gt;unsaved/);
    assert.ok(!html.includes('<script>unsaved'));
    assert.match(html, /주제별 관측과 원문/);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), state);
  } finally {
    f.s.close();
  }
});
test('topic addition cannot rewrite an official API collection; provider mocks stay inside this test', async () => {
  const snap = await collectInstagramSnapshot(
    '999',
    'synthetic-token',
    {
      periodStart: '2026-09-01T00:00:00Z',
      periodEnd: '2026-10-01T00:00:00Z',
      timezone: 'UTC',
      theme: '설명',
      limit: 20,
    },
    (async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes('/media?')
            ? {
                data: [
                  {
                    id: '1',
                    media_type: 'IMAGE',
                    permalink: 'https://www.instagram.com/p/synthetic/',
                    timestamp: '2026-09-10T00:00:00Z',
                    like_count: 0,
                    comments_count: 0,
                  },
                ],
              }
            : { user_id: '999', username: 'synthetic', followers_count: 100 }
        )
      )) as typeof fetch,
    Date.parse('2026-10-09T00:00:00Z')
  );
  const before = { ...emptyStrategy(), snapshots: [snap] };
  assert.doesNotThrow(() => protectOfficialSnapshots(before, before));
  assert.throws(
    () =>
      protectOfficialSnapshots(before, {
        ...before,
        snapshots: [{ ...snap, posts: snap.posts.map(p => ({ ...p, topic: '사람 태그' })) }],
      }),
    /공식 수집 자료/
  );
});
