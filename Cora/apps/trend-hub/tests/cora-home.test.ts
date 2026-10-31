import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { homeSummary } from '../lib/cora/home-summary';
import { outline, ideasFor, sampleBrief } from '../lib/cora/model';
import { preparationModules } from '../lib/cora/preparation-service';
const rules = {
  name: '동일 이름',
  audience: '독자',
  goal: '저장',
  voice: '차분',
  visualRules: '여백',
  pillars: '책',
  avoid: '과장',
  accent: '#205b4a',
};
function fixture() {
  const s = new CoraStore(':memory:'),
    u = s.signup('owner@home.test', 'synthetic-password'),
    ed = s.signup('editor@home.test', 'synthetic-password'),
    other = s.signup('other@home.test', 'synthetic-password');
  const a = s.clients.save(u.id, rules),
    b = s.clients.save(u.id, rules),
    c = s.clients.save(other.id, rules),
    draft = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  return { s, u, ed, other, a, b, c, draft };
}
const snapshot = (s: CoraStore) =>
  s.module(
    'home-test-read',
    db => () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()) +
      '|' +
      JSON.stringify(db.prepare('SELECT * FROM projects ORDER BY id').all()) +
      '|' +
      (db.prepare("SELECT name FROM sqlite_master WHERE name='preparation_runs'").get()
        ? JSON.stringify(db.prepare('SELECT * FROM preparation_runs ORDER BY id').all())
        : '')
  )();
test('new workspace read has no optional DDL and does not create, expire, mutate or render', () => {
  const f = fixture();
  try {
    const before = snapshot(f.s),
      r = homeSummary(f.s, f.u.id, f.a.id, Date.UTC(2026, 9, 11));
    assert.deepEqual(r.projects, { draft: 0, review: 0, ready: 0, other: 0 });
    assert.equal(r.preparationInitialized, false);
    assert.equal(r.recent.length, 0);
    assert.equal(snapshot(f.s), before);
  } finally {
    f.s.close();
  }
});
test('full counts exceed bounded recent projects and 50 run history; future and stale running stay running', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 305; i++)
      f.s.save(f.u.id, {
        ...f.draft,
        clientId: f.a.id,
        idea: '콘텐츠 ' + i,
        workStatus: i % 3 === 0 ? 'draft' : i % 3 === 1 ? 'review' : 'ready',
      });
    const { p } = preparationModules(f.s);
    for (let i = 0; i < 56; i++) {
      const run = p.reserve(
        f.u.id,
        f.a.id,
        'home-' + i,
        'batch',
        { prompt: 'SECRET_PROMPT', cost: 79000 },
        Date.UTC(2020, 0, 1)
      );
      if (i % 2 === 0) p.finish(f.u.id, run.id, 'failed', 'SECRET_ERROR', run.data, Date.now());
    }
    const before = snapshot(f.s),
      r = homeSummary(f.s, f.u.id, f.a.id);
    assert.equal(
      Object.values(r.projects).reduce((a, b) => a + b, 0),
      305
    );
    assert.deepEqual(r.projects, { draft: 102, review: 102, ready: 101, other: 0 });
    assert.equal(r.recent.length, 3);
    assert.equal(r.runs.failed, 28);
    assert.equal(r.runs.running, 28);
    assert.equal(snapshot(f.s), before);
    assert.doesNotMatch(JSON.stringify(r), /SECRET|79000|prompt|cost/);
  } finally {
    f.s.close();
  }
});
test('client owner and accepted editor can read; foreign, reviewer, pending and revoked access are denied', () => {
  const f = fixture();
  try {
    f.s.save(f.u.id, { ...f.draft, clientId: f.a.id, idea: 'A' });
    f.s.save(f.u.id, { ...f.draft, clientId: f.b.id, idea: 'B' });
    f.s.save(f.other.id, { ...f.draft, clientId: f.c.id, idea: 'C' });
    assert.throws(() => homeSummary(f.s, f.other.id, f.a.id), /NOT_FOUND/);
    assert.throws(() => homeSummary(f.s, f.u.id, ''), /NOT_FOUND/);
    const inv = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.a.id]);
    assert.throws(() => homeSummary(f.s, f.ed.id, f.a.id), /NOT_FOUND/);
    f.s.team.respond(f.ed.id, inv.id, true, inv.version);
    const r = homeSummary(f.s, f.ed.id, f.a.id);
    assert.deepEqual(
      r.recent.map(x => x.title),
      ['A']
    );
    assert.throws(() => homeSummary(f.s, f.ed.id, f.b.id), /NOT_FOUND/);
    const reviewer = f.s.team.invite(f.u.id, f.other.email, 'reviewer', undefined, [f.a.id]);
    f.s.team.respond(f.other.id, reviewer.id, true, reviewer.version);
    assert.throws(() => homeSummary(f.s, f.other.id, f.a.id), /NOT_FOUND/);
    const member = f.s.team.overview(f.u.id).members.find(x => x.id === inv.id)!;
    f.s.team.remove(f.u.id, member.id, member.version);
    assert.throws(() => homeSummary(f.s, f.ed.id, f.a.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('candidate counts exclude deleted and moved projects while independent project status is current', () => {
  const f = fixture();
  try {
    const { p } = preparationModules(f.s),
      run = p.reserve(f.u.id, f.a.id, 'items', 'batch', {}, Date.now()),
      projects = [0, 1, 2, 3].map(i =>
        f.s.save(f.u.id, { ...f.draft, clientId: f.a.id, idea: '候補 ' + i })!
      );
    for (const project of projects)
      p.addItem(
        f.u.id,
        f.a.id,
        run.id,
        project.id,
        { title: '候補', reason: 'why', sourceIds: [] },
        Date.now()
      );
    const item = p.items(f.u.id, f.a.id).find(i => i.projectId === projects[0].id)!;
    p.decide(f.u.id, f.a.id, item.id, 1, 'selected');
    f.s.delete(f.u.id, projects[1].id, 1);
    f.s.save(f.u.id, { ...projects[2], clientId: f.b.id }, projects[2].id, 1);
    f.s.save(f.u.id, { ...projects[0], workStatus: 'review' }, projects[0].id, 1);
    const r = homeSummary(f.s, f.u.id, f.a.id);
    assert.deepEqual(r.candidates, { pending: 1, selected: 1, held: 0 });
    assert.deepEqual(r.projects, { draft: 1, review: 1, ready: 0, other: 0 });
  } finally {
    f.s.close();
  }
});
test('damaged project JSON fails visibly instead of reporting empty success', () => {
  const f = fixture();
  try {
    const p = f.s.save(f.u.id, { ...f.draft, clientId: f.a.id })!;
    f.s.module('home-corrupt', db =>
      db.prepare("UPDATE projects SET body='broken' WHERE id=?").run(p.id)
    );
    assert.throws(() => homeSummary(f.s, f.u.id, f.a.id));
  } finally {
    f.s.close();
  }
});
