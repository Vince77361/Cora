import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '../lib/cora/store';
import {
  emptyStrategy,
  blankAnswers,
  validateStrategy,
  protectOfficialSnapshots,
  type AccountSnapshot,
} from '../lib/cora/strategy-model';
import {
  topicSnapshotKey,
  setPostTopicNote,
  applyPostTopicNotes,
  validatePostTopicNotes,
} from '../lib/cora/post-topic-notes';
import { strategyModule, strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
import { strategyRecovery } from '../lib/cora/strategy-recovery';
function snapshot(): AccountSnapshot {
  return {
    platform: 'instagram',
    handle: 'synthetic_official',
    accountType: 'professional',
    source: 'official_api',
    origin: {
      kind: 'instagram_api',
      accountId: '999',
      apiVersion: 'v23.0',
      pages: 1,
      examined: 3,
      partial: false,
      warnings: [],
    },
    observedAt: '2026-10-09T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-10-08T00:00:00Z',
    timezone: 'UTC',
    theme: '설명',
    followers: 100,
    posts: Array.from({ length: 3 }, (_, i) => ({
      id: String(i),
      url: 'https://example.com/post/' + i,
      publishedAt: '2026-09-10T00:00:00Z',
      format: i === 2 ? 'reel' : 'carousel',
      likes: i === 1 ? null : 0,
      comments: 0,
      shares: null,
      saves: null,
      views: i === 1 ? 100 : 0,
      reach: null,
    })),
  };
}
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@notes.test', 'synthetic-password'),
    editor = s.signup('editor@notes.test', 'synthetic-password'),
    other = s.signup('other@notes.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
      name: '합성 공식 자료',
      audience: '독자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '자료',
      avoid: '보장',
      accent: '#205b4a',
    }),
    snap = snapshot();
  const draft = {
    ...emptyStrategy(),
    snapshots: [snap],
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      { id: 'fact', title: '합성', text: '테스트 전용 합성 자료입니다.', url: '', enabled: true },
    ],
  };
  // Trusted seed models a prior official import without invoking an API or faking OAuth completion.
  strategyModule(s).save(owner.id, c.id, 0, draft);
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const m = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, m.id, true, m.version);
  return { s, owner, editor, other, c, snap, draft };
}
test('official notes validate exact observation/post scope, one-line bounds and duplicates; legacy input is unchanged', () => {
  const snap = snapshot(),
    n = setPostTopicNote([], snap, '0', '  설명  ');
  assert.equal(validatePostTopicNotes(n, [snap])[0].topic, '설명');
  assert.deepEqual(validateStrategy(emptyStrategy()), emptyStrategy());
  for (const note of [
    { ...n[0], postId: 'unknown' },
    { ...n[0], snapshotKey: 'wrong' },
    { ...n[0], topic: '' },
    { ...n[0], topic: 'a\nb' },
    { ...n[0], topic: 'a'.repeat(81) },
    { ...n[0], topic: 'a\u0000b' },
    { ...n[0], likes: 100 },
  ])
    assert.throws(() => validatePostTopicNotes([note], [snap]));
  assert.throws(() => validatePostTopicNotes([...n, ...n], [snap]), /중복/);
  assert.throws(() => validatePostTopicNotes(n, [{ ...snap, source: 'owner_export' }]));
  assert.throws(() => validatePostTopicNotes(Array(1001).fill(n[0]), [snap]), /1000/);
});
test('annotations group observations without mutating official raw bytes, missing metrics or older briefs', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.c.id),
      raw = JSON.stringify(before.profile.draft.snapshots);
    const draft = { ...f.draft, postTopicNotes: setPostTopicNote([], f.snap, '0', '설명') };
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 1, draft });
    const now = strategyState(f.s, f.owner.id, f.c.id);
    assert.equal(JSON.stringify(now.profile.draft.snapshots), raw);
    assert.deepEqual(now.briefs, before.briefs);
    assert.equal(now.assessment!.topics.find(t => t.topic === '설명')!.engagementRate, 0);
    assert.equal(now.assessment!.topics.find(t => t.topic === null)!.missingEngagementCount, 1);
    assert.deepEqual(now.diagnosis, before.diagnosis);
    assert.deepEqual(now.comparison, before.comparison);
  } finally {
    f.s.close();
  }
});
test('saved annotations obey owner, tenant and stale-version checks and cannot legitimize forged API measurements', () => {
  const f = setup();
  try {
    const draft = { ...f.draft, postTopicNotes: setPostTopicNote([], f.snap, '0', '설명') };
    assert.throws(
      () => strategyAction(f.s, f.editor.id, f.c.id, { action: 'save', version: 1, draft }),
      /소유자/
    );
    assert.throws(() => strategyState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.throws(
      () => strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft }),
      /CONFLICT/
    );
    const bad = { ...draft, snapshots: [{ ...f.snap, followers: 999 }] };
    assert.throws(
      () => strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 1, draft: bad }),
      /공식 수집 자료/
    );
    assert.throws(
      () =>
        protectOfficialSnapshots(f.draft, {
          ...draft,
          snapshots: [{ ...f.snap, posts: f.snap.posts.map(p => ({ ...p, topic: 'forged' })) }],
        }),
      /공식 수집 자료/
    );
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 1);
  } finally {
    f.s.close();
  }
});
test('reordering preserves note identity; other accounts and new observation times do not inherit labels; clearing restores unclassified', () => {
  const snap = snapshot(),
    n = setPostTopicNote([], snap, '0', '설명'),
    other = { ...snap, handle: 'other', origin: { ...snap.origin!, accountId: '777' } },
    later = { ...snap, observedAt: '2026-10-10T00:00:00Z' };
  assert.ok(topicSnapshotKey(snap) !== topicSnapshotKey(other));
  assert.equal(applyPostTopicNotes(other, n).posts[0].topic, undefined);
  assert.equal(applyPostTopicNotes(later, n).posts[0].topic, undefined);
  const d = validateStrategy({
    ...emptyStrategy(),
    snapshots: [later, other, snap],
    postTopicNotes: n,
  });
  assert.equal(applyPostTopicNotes(d.snapshots[2], d.postTopicNotes).posts[0].topic, '설명');
  assert.equal(setPostTopicNote(n, snap, '0', '').length, 0);
  assert.equal(
    applyPostTopicNotes(snap, setPostTopicNote(n, snap, '0', '')).posts[0].topic,
    undefined
  );
  assert.throws(() => validateStrategy({ ...d, snapshots: [later, other] }), /공식 관측 자료/);
});
test('recovery keeps notes separately without changing saved diagnosis or giving editors recovery access', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.c.id),
      r = {
        version: 1,
        draft: { ...f.draft, postTopicNotes: setPostTopicNote([], f.snap, '0', '미저장') },
        proposal: null,
        expectedProposal: null,
        material: { title: '', text: '', url: '' },
        snapshotText: 'invalid unfinished JSON',
        updatedAt: new Date().toISOString(),
      };
    strategyRecovery(f.s, f.owner.id, f.c.id, {
      operation: 'put',
      recoveryVersion: 0,
      recovery: r,
    });
    assert.equal(
      strategyRecovery(f.s, f.owner.id, f.c.id).payload!.draft.postTopicNotes![0].topic,
      '미저장'
    );
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
    assert.throws(() => strategyRecovery(f.s, f.editor.id, f.c.id), /소유자/);
  } finally {
    f.s.close();
  }
});
test('JSON and HTML carry saved annotations and scoped grouped counts, escape text and retain raw snapshot', () => {
  const f = setup();
  try {
    const notes = setPostTopicNote([], f.snap, '0', '<script>label</script>');
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, postTopicNotes: notes },
    });
    const out = strategyExport(f.s, f.editor.id, f.c.id, 'diagnosis', undefined, 'carousel')
      .data as any;
    assert.deepEqual(out.snapshot, f.snap);
    assert.deepEqual(out.postTopicNotes, notes);
    assert.equal(out.assessment.topics.find((t: any) => t.topic === null).postCount, 1);
    const html = strategyReportHtml(f.s, f.owner.id, f.c.id, 'carousel');
    assert.ok(html.includes('&lt;script&gt;label'));
    assert.ok(!html.includes('<script>label'));
    assert.match(html, /공식 API 원본과 분리한 사람 메모/);
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'confirm', version: 2, brandVersion: 1 });
    const b = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    assert.deepEqual(b.snapshot, f.snap);
    assert.deepEqual(b.postTopicNotes, notes);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).briefs[1].postTopicNotes, undefined);
  } finally {
    f.s.close();
  }
});
test('separate annotations and untouched raw observations survive reopening a disk store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-official-notes-')),
    file = join(dir, 'studio.sqlite'),
    f = setup(file);
  try {
    const notes = setPostTopicNote([], f.snap, '2', '영상');
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, postTopicNotes: notes },
    });
    f.s.close();
    const s = new CoraStore(file);
    try {
      const state = strategyState(s, f.owner.id, f.c.id);
      assert.deepEqual(state.profile.draft.snapshots, [f.snap]);
      assert.deepEqual(state.profile.draft.postTopicNotes, notes);
      assert.equal(state.assessment!.topics.find(t => t.topic === '영상')!.postCount, 1);
    } finally {
      s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
