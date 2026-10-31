import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { campaignResults } from '../lib/cora/campaign-results';
import { campaignAction } from '../lib/cora/campaign';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { planSeed } from '../lib/cora/campaign-model';
import { preparationModules } from '../lib/cora/preparation-service';
import { outline, ideasFor, sampleBrief } from '../lib/cora/model';
import { releaseDenial } from '../lib/cora/release';
const rules = {
  name: '합성 기획 연결',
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
    u = s.signup('owner@plan-results.test', 'synthetic-password'),
    ed = s.signup('editor@plan-results.test', 'synthetic-password'),
    other = s.signup('other@plan-results.test', 'synthetic-password'),
    a = s.clients.save(u.id, rules),
    b = s.clients.save(u.id, rules);
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '확인 자료',
        text: '자료와 의견을 구별해 기록합니다.',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, u.id, a.id, { action: 'save', version: 0, draft });
  strategyAction(s, u.id, a.id, { action: 'confirm', version: 1, brandVersion: a.version });
  const brief = strategyState(s, u.id, a.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '자료와 의견 구별',
      readerQuestion: '무엇을 사실로 쓸까?',
      angle: '출처 구분',
      outline: '질문, 자료, 적용',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const created = campaignAction(s, u.id, a.id, {
      action: 'create',
      requestKey: 'create',
      briefId: brief.id,
      plan,
    }).entry,
    selected = campaignAction(s, u.id, a.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan,
      stage: 'selected',
      decision: '자료에 근거함',
    }).entry;
  const { p } = preparationModules(s),
    content = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  const project = s.save(u.id, { ...content, clientId: a.id, idea: '저장 카드' })!;
  function run(
    key: string,
    version = 2,
    refs: unknown = [{ id: project.id, version: 1 }],
    state = 'succeeded'
  ) {
    const data = {
      campaignId: selected.id,
      campaignVersion: version,
      ...(refs === undefined ? {} : { resultRefs: refs }),
      prompt: 'SECRET_PROMPT',
      cost: 79000,
    };
    const r = p.reserve(u.id, a.id, key, 'batch', data, Date.UTC(2020, 0, 1));
    if (state !== 'running')
      p.finish(u.id, r.id, state, 'SECRET_ERROR', data, Date.UTC(2020, 0, 2));
    return r;
  }
  return { s, u, ed, other, a, b, plan, selected, project, p, run };
}
const snapshot = (s: CoraStore) =>
  s.module(
    'plan-results-snapshot',
    db => () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()) +
      '|' +
      JSON.stringify(
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
            name: string;
          }[]
        ).map(t => [
          t.name,
          db.prepare('SELECT * FROM "' + t.name.replaceAll('"', '""') + '" ORDER BY rowid').all(),
        ])
      )
  )();
test('missing plan read leaves optional schemas absent and GET never enables a write', () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('fresh@plan-results.test', 'synthetic-password'),
      a = s.clients.save(u.id, rules),
      before = snapshot(s);
    assert.throws(() => campaignResults(s, u.id, a.id, 'absent', 1), /NOT_FOUND/);
    assert.equal(snapshot(s), before);
    assert.equal(releaseDenial('/api/cora/campaign-results', 'GET'), null);
    assert.ok(releaseDenial('/api/cora/campaign-results', 'POST', {}));
  } finally {
    s.close();
  }
});
test('exact immutable plan version separates full history from recent twenty and current editing', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 25; i++) f.run('run-' + i, 2, undefined, i % 2 ? 'failed' : 'running');
    f.run('v1', 1);
    f.run('saved');
    f.s.save(
      f.u.id,
      { ...f.project, idea: '현재 수정 카드', workStatus: 'review' },
      f.project.id,
      1
    );
    f.p.remember(f.u.id, f.a.id, f.project.id, 'content', 'caption', 'SECRET_NOTE', Date.now());
    f.p.remember(f.u.id, f.a.id, f.project.id, 'brand', 'caption', 'SECRET_BRAND', Date.now());
    campaignAction(f.s, f.u.id, f.a.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, title: '새 기획' },
      stage: 'held',
      decision: '재검토',
    });
    const before = snapshot(f.s),
      r = campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2);
    assert.equal(r.title, f.plan.title);
    assert.equal(r.runCount, 26);
    assert.equal(r.runs.length, 20);
    assert.equal(r.states.running, 13);
    assert.equal(campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 1).runCount, 1);
    assert.equal(campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 3).runCount, 0);
    const saved = r.runs.find(x => x.projects.length)!.projects[0];
    assert.equal(saved.savedVersion, 1);
    assert.equal(saved.currentVersion, 2);
    assert.equal(saved.title, '현재 수정 카드');
    assert.equal(saved.feedbackCount, 1);
    assert.equal(snapshot(f.s), before);
    assert.doesNotMatch(JSON.stringify(r), /SECRET|79000|prompt|cost/);
  } finally {
    f.s.close();
  }
});
test('legacy receipt has no inferred first version; deleted and moved content is never exposed or recreated', () => {
  const f = fixture();
  try {
    const r = f.run('legacy', 2, undefined);
    f.p.addItem(
      f.u.id,
      f.a.id,
      r.id,
      f.project.id,
      { title: 'legacy', reason: 'why', sourceIds: [] },
      Date.now()
    );
    // Explicitly remove receipt rather than relying on a helper default argument.
    f.s.module('remove-test-receipt', db =>
      db
        .prepare("UPDATE preparation_runs SET body=json_remove(body,'$.resultRefs') WHERE id=?")
        .run(r.id)
    );
    assert.equal(
      campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2).runs[0].projects[0].savedVersion,
      null
    );
    f.run('receipt');
    f.s.save(
      f.u.id,
      { ...f.project, clientId: f.b.id, idea: 'OTHER_BRAND_SECRET' },
      f.project.id,
      1
    );
    let out = campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2);
    assert.ok(
      out.runs.every(r =>
        r.projects.every(p => !p.available && p.title === null && p.feedbackCount === null)
      )
    );
    assert.doesNotMatch(JSON.stringify(out), /OTHER_BRAND_SECRET/);
    f.s.delete(f.u.id, f.project.id, 2);
    const before = snapshot(f.s);
    out = campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2);
    assert.ok(out.runs.every(r => r.projects.every(p => !p.available)));
    assert.equal(snapshot(f.s), before);
  } finally {
    f.s.close();
  }
});
test('current owner and accepted scoped editor only; pending, reviewer, revoked and wrong version denied', () => {
  const f = fixture();
  try {
    const inv = f.s.team.invite(f.u.id, f.ed.email, 'editor', undefined, [f.a.id]);
    assert.throws(() => campaignResults(f.s, f.ed.id, f.a.id, f.selected.id, 2), /NOT_FOUND/);
    f.s.team.respond(f.ed.id, inv.id, true, inv.version);
    assert.equal(campaignResults(f.s, f.ed.id, f.a.id, f.selected.id, 2).version, 2);
    assert.throws(() => campaignResults(f.s, f.ed.id, f.b.id, f.selected.id, 2), /NOT_FOUND/);
    const reviewer = f.s.team.invite(f.u.id, f.other.email, 'reviewer', undefined, [f.a.id]);
    f.s.team.respond(f.other.id, reviewer.id, true, reviewer.version);
    assert.throws(() => campaignResults(f.s, f.other.id, f.a.id, f.selected.id, 2), /NOT_FOUND/);
    f.s.team.remove(
      f.u.id,
      inv.id,
      f.s.team.overview(f.u.id).members.find(m => m.id === inv.id)!.version
    );
    assert.throws(() => campaignResults(f.s, f.ed.id, f.a.id, f.selected.id, 2), /NOT_FOUND/);
    for (const v of [0, 1.5, 99])
      assert.throws(() => campaignResults(f.s, f.u.id, f.a.id, f.selected.id, v), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('duplicate or damaged receipts fail visibly and unknown state cannot undercount history', () => {
  const f = fixture();
  try {
    f.run('unknown', 2, [], '__proto__');
    assert.equal(campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2).runCount, 1);
    f.run('duplicate', 2, [
      { id: f.project.id, version: 1 },
      { id: f.project.id, version: 1 },
    ]);
    assert.throws(() => campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2), /READ_INVALID/);
  } finally {
    f.s.close();
  }
});

import { productionRequestAction } from '../lib/cora/production-requests';
import { productionClaimAction } from '../lib/cora/production-claims';
import { submitProductionCards } from '../lib/cora/production-result-service';
test('submitted handoff receipt survives cancellation and points to current draft with first version preserved', () => {
  const f = fixture();
  try {
    const now = Date.UTC(2026, 9, 11),
      r = productionRequestAction(f.s, f.u.id, f.a.id, {
        action: 'enqueue',
        confirm: true,
        campaignId: f.selected.id,
        campaignVersion: 2,
      }).request;
    const l = productionClaimAction(
      f.s,
      f.u.id,
      f.a.id,
      { action: 'claim', requestId: r.id, requestVersion: r.version, version: 0, confirm: true },
      now
    ).lease;
    const out = submitProductionCards(
      f.s,
      f.u.id,
      f.a.id,
      {
        action: 'submit-card',
        requestId: r.id,
        requestVersion: r.version,
        leaseId: l.id,
        version: l.version,
        confirm: true,
        result: {
          format: 'cora-editor-cards-v1',
          cards: [
            {
              slides: [0, 1, 2].map(i => ({
                id: 'slide-' + i,
                headline: '합성 제목 ' + i,
                body: '합성 본문 ' + i,
              })),
              caption: '합성 캡션',
            },
          ],
        },
      },
      now
    );
    const p = f.s.get(f.u.id, out.result.projects[0].id)!;
    f.s.save(f.u.id, { ...p, idea: '현재 인계 수정' }, p.id, 1);
    productionRequestAction(f.s, f.u.id, f.a.id, {
      action: 'cancel',
      id: r.id,
      version: 1,
      confirm: true,
    });
    const before = snapshot(f.s),
      a = campaignResults(f.s, f.u.id, f.a.id, f.selected.id, 2);
    assert.equal(a.handoff?.status, 'cancelled');
    assert.equal(a.handoff?.resultId, out.result.id);
    assert.equal(a.handoff?.projects[0].savedVersion, 1);
    assert.equal(a.handoff?.projects[0].currentVersion, 2);
    assert.equal(a.handoff?.projects[0].title, '현재 인계 수정');
    assert.equal(snapshot(f.s), before);
    assert.doesNotMatch(JSON.stringify(a), /caption|합성 본문|material|publishing|SECRET/);
  } finally {
    f.s.close();
  }
});
