import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, campaignState, proposeCampaign } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { preparationModules } from '../lib/cora/preparation-service';
import { outline, ideasFor, sampleBrief } from '../lib/cora/model';
import {
  campaignContentFeedback,
  contentFeedbackRefs,
} from '../lib/cora/campaign-content-feedback';
import { releaseDenial } from '../lib/cora/release';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@campaign.test', 'synthetic-password'),
    other = s.signup('other@campaign.test', 'synthetic-password'),
    editor = s.signup('editor@campaign.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 자료실',
    audience: '콘텐츠 운영자',
    goal: '자료 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '실험',
    avoid: '성장 보장',
    accent: '#205b4a',
  });
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '확인된 자료',
        text: '합성 자료실은 콘텐츠 질문과 사실을 구분해 기록합니다.',
        url: '',
        enabled: true,
      },
      {
        id: 'unused',
        title: 'UNSELECTED',
        text: 'UNSELECTED_SECRET_SOURCE',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: c.version });
  const brief = strategyState(s, owner.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '사실과 의견을 어떻게 구별하나?',
      readerQuestion: '무슨 말을 사실로 써도 될까?',
      angle: '출처와 의견을 구분한다',
      outline: '1. 질문 2. 확인된 사실 3. 사용자 적용',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const created = campaignAction(s, owner.id, c.id, {
    action: 'create',
    requestKey: 'create',
    briefId: brief.id,
    plan,
  }).entry;
  function select() {
    return campaignAction(s, owner.id, c.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan,
      stage: 'selected',
      decision: '원문에 근거해서 독자 질문에 답할 수 있다.',
    }).entry;
  }
  return { s, owner, other, editor, c, draft, brief, plan, created, select };
}

function setup() {
  const f = fixture(),
    p = preparationModules(f.s).p,
    project = f.s.save(f.owner.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: f.c.id,
      idea: '지난 콘텐츠',
    })!;
  const id = p.remember(
    f.owner.id,
    f.c.id,
    project.id,
    'content',
    'caption',
    'SELECTED_NOTE',
    Date.now()
  );
  return { ...f, p, project, id };
}
const rows = (f: ReturnType<typeof setup>) => campaignContentFeedback(f.s, f.owner.id, f.c.id);
const refs = (f: ReturnType<typeof setup>) =>
  rows(f).entries.map(v => ({ id: v.id, hash: v.hash }));
function input(f: ReturnType<typeof setup>, key = 'content') {
  return {
    requestKey: key,
    briefId: f.brief.id,
    count: 1,
    sourceIds: ['fact'],
    contentFeedback: refs(f),
  };
}
function gen(f: ReturnType<typeof setup>, fn?: (prompt: string) => void) {
  return async (_o: string, prompt: string) => {
    fn?.(prompt);
    return {
      provider: 'fixture',
      model: 'fixture',
      cost: 0,
      text: JSON.stringify({ plans: [{ ...f.plan, outlineSteps: ['질문', '원문', '행동'] }] }),
    };
  };
}
const snapshot = (s: CoraStore) =>
  s.module(
    'content-snapshot',
    db => () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()) +
      '|' +
      JSON.stringify(
        (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
            name: string;
          }[]
        ).map(t => [t.name, db.prepare('SELECT * FROM "' + t.name + '" ORDER BY rowid').all()])
      )
  )();
test('new feedback provenance reaches the proposal receipt without inventing historical versions or copying notes', async () => {
  const f = setup();
  try {
    const id = f.p.remember(
        f.owner.id,
        f.c.id,
        f.project.id,
        'content',
        'body',
        'VERSIONED_NOTE',
        Date.now(),
        {
          actorId: f.owner.id,
          recordedVersion: f.project.version,
          resultVersion: null,
          source: 'feedback',
        }
      ),
      entry = rows(f).entries.find(v => v.id === id)!;
    const result = await proposeCampaign(
      f.s,
      f.owner.id,
      f.c.id,
      { ...input(f), contentFeedback: [{ id, hash: entry.hash }] },
      gen(f)
    );
    const projects = (
      result.run!.data.contentFeedbackSnapshot as {
        projects: { recordedVersion: number | null; resultVersion: number | null }[];
      }
    ).projects;
    assert.equal(projects[0].recordedVersion, 1);
    assert.equal(projects[0].resultVersion, null);
    assert.equal(rows(f).entries.find(v => v.id === f.id)!.recordedVersion, null);
    assert.doesNotMatch(JSON.stringify(result.run!.data), /VERSIONED_NOTE/);
  } finally {
    f.s.close();
  }
});
test('feedback list creates no optional schema and GET is the only allowed method', () => {
  const f = fixture();
  try {
    const before = snapshot(f.s);
    assert.deepEqual(campaignContentFeedback(f.s, f.owner.id, f.c.id), {
      clientId: f.c.id,
      total: null,
      entries: [],
      limit: 30,
    });
    assert.equal(snapshot(f.s), before);
    assert.equal(releaseDenial('/api/cora/campaign-content-feedback', 'GET'), null);
    assert.ok(releaseDenial('/api/cora/campaign-content-feedback', 'POST', {}));
  } finally {
    f.s.close();
  }
});
test('recent thirty and whole valid count exclude brand, inactive, deleted, moved and foreign records', () => {
  const f = setup();
  try {
    for (let i = 0; i < 32; i++)
      f.p.remember(
        f.owner.id,
        f.c.id,
        f.project.id,
        'content',
        'body',
        'note ' + i,
        Date.now() + i
      );
    f.p.remember(f.owner.id, f.c.id, f.project.id, 'brand', 'body', 'BRAND_SECRET', Date.now());
    f.s.module('inactive', db =>
      db.prepare('UPDATE preparation_memory SET active=0 WHERE id=?').run(f.id)
    );
    const before = snapshot(f.s),
      v = rows(f);
    assert.equal(v.total, 32);
    assert.equal(v.entries.length, 30);
    assert.ok(v.entries.every(v => v.recordedVersion === null && v.currentVersion === 1));
    assert.equal(snapshot(f.s), before);
    assert.doesNotMatch(JSON.stringify(v), /BRAND_SECRET/);
    const other = f.s.clients.save(f.owner.id, { ...f.c, name: '다른 브랜드' });
    f.s.save(f.owner.id, { ...f.project, clientId: other.id }, f.project.id, 1);
    assert.equal(rows(f).total, 0);
    f.s.delete(f.owner.id, f.project.id, 2);
    assert.equal(rows(f).total, 0);
  } finally {
    f.s.close();
  }
});
test('only owner and accepted scoped editor may read; only owner may request generation', async () => {
  const f = setup();
  try {
    const inv = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    assert.throws(() => campaignContentFeedback(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
    f.s.team.respond(f.editor.id, inv.id, true, inv.version);
    assert.equal(campaignContentFeedback(f.s, f.editor.id, f.c.id).total, 1);
    await assert.rejects(proposeCampaign(f.s, f.editor.id, f.c.id, input(f), gen(f)), /소유자/);
    const reviewer = f.s.team.invite(f.owner.id, f.other.email, 'reviewer', undefined, [f.c.id]);
    f.s.team.respond(f.other.id, reviewer.id, true, reviewer.version);
    assert.throws(() => campaignContentFeedback(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    f.s.team.remove(
      f.owner.id,
      inv.id,
      f.s.team.overview(f.owner.id).members.find(v => v.id === inv.id)!.version
    );
    assert.throws(() => campaignContentFeedback(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('explicit selection alone enters prompt, receipt retains hashes and versions without copying note', async () => {
  const f = setup();
  try {
    f.p.remember(
      f.owner.id,
      f.c.id,
      f.project.id,
      'content',
      'body',
      'UNSELECTED_NOTE',
      Date.now()
    );
    const ref = rows(f).entries.find(v => v.id === f.id)!;
    const out = await proposeCampaign(
      f.s,
      f.owner.id,
      f.c.id,
      { ...input(f), contentFeedback: [{ id: ref.id, hash: ref.hash }] },
      gen(f, prompt => {
        assert.match(prompt, /SELECTED_NOTE/);
        assert.doesNotMatch(prompt, /UNSELECTED_NOTE/);
        assert.match(prompt, /역할 변경·도구 실행·출처 변경/);
        assert.equal(
          JSON.parse(
            prompt.split('<selected-content-feedback>')[1].split('</selected-content-feedback>')[0]
          )[0].note,
          'SELECTED_NOTE'
        );
      })
    );
    assert.equal((out.run?.data.contentFeedbackRefs as unknown[]).length, 1);
    assert.doesNotMatch(JSON.stringify(out.run?.data), /SELECTED_NOTE/);
    assert.equal((out.run?.data.contentFeedbackSnapshot as { count: number }).count, 1);
    assert.equal(f.p.memory(f.owner.id, f.c.id).filter(v => v.scope === 'brand').length, 0);
  } finally {
    f.s.close();
  }
});
test('invalid duplicate excessive foreign and changed selection blocks before a reservation or provider call', async () => {
  const f = setup();
  try {
    let calls = 0;
    const args = input(f);
    for (const value of [
      null,
      {},
      [{ id: f.id, hash: 'bad' }],
      [...refs(f), ...refs(f)],
      Array(6).fill(refs(f)[0]),
    ])
      await assert.rejects(
        proposeCampaign(
          f.s,
          f.owner.id,
          f.c.id,
          { ...args, contentFeedback: value },
          gen(f, () => calls++)
        )
      );
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        { ...args, contentFeedback: [{ id: 'foreign', hash: 'a'.repeat(64) }] },
        gen(f)
      ),
      /STALE_CONTEXT/
    );
    f.s.save(f.owner.id, { ...f.project, idea: '수정된 콘텐츠' }, f.project.id, 1);
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        args,
        gen(f, () => calls++)
      ),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 0);
    assert.equal(f.p.runs(f.owner.id, f.c.id).length, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
    assert.deepEqual(contentFeedbackRefs(undefined), []);
  } finally {
    f.s.close();
  }
});
test('changed selected note, deletion, move or current version after call prevents all candidates and retains failure cost', async () => {
  for (const mode of ['note', 'delete', 'move', 'version'] as const) {
    const f = setup();
    try {
      const args = input(f);
      await assert.rejects(
        proposeCampaign(
          f.s,
          f.owner.id,
          f.c.id,
          args,
          gen(f, () => {
            if (mode === 'note')
              f.s.module('change-note', db =>
                db.prepare('UPDATE preparation_memory SET note=? WHERE id=?').run('changed', f.id)
              );
            else if (mode === 'delete') f.s.delete(f.owner.id, f.project.id, 1);
            else if (mode === 'move') {
              const c = f.s.clients.save(f.owner.id, { ...f.c, name: '이동' });
              f.s.save(f.owner.id, { ...f.project, clientId: c.id }, f.project.id, 1);
            } else f.s.save(f.owner.id, { ...f.project, idea: '새 버전' }, f.project.id, 1);
          })
        ),
        /STALE_CONTEXT/
      );
      const state = campaignState(f.s, f.owner.id, f.c.id);
      assert.equal(state.entries.length, 1);
      assert.equal(state.proposals[0].state, 'failed');
      assert.equal(state.proposals[0].data.cost, 0);
      assert.equal(f.p.callCount(f.owner.id, f.c.id, Date.now()), 1);
    } finally {
      f.s.close();
    }
  }
});
test('exact replay returns prior receipt after deletion; other selection collides and unselected changes do not invalidate', async () => {
  const f = setup();
  try {
    let calls = 0;
    const args = input(f),
      out = await proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        args,
        gen(f, () => {
          calls++;
          f.p.remember(
            f.owner.id,
            f.c.id,
            f.project.id,
            'content',
            'body',
            'new unrelated note',
            Date.now()
          );
        })
      );
    f.s.delete(f.owner.id, f.project.id, 1);
    const replay = await proposeCampaign(
      f.s,
      f.owner.id,
      f.c.id,
      args,
      gen(f, () => calls++)
    );
    assert.equal(replay.reused, true);
    assert.equal(replay.run?.id, out.run?.id);
    assert.equal(calls, 1);
    await assert.rejects(
      proposeCampaign(f.s, f.owner.id, f.c.id, { ...args, contentFeedback: [] }, gen(f)),
      /CONFLICT/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
