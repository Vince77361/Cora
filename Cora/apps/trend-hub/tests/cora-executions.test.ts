import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { executionHistory, executionStatus } from '../lib/cora/executions';
import { preparationModules, prepareBatch, revisePrepared } from '../lib/cora/preparation-service';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, proposeCampaign } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { releaseDenial } from '../lib/cora/release';
import { executionDetail, executionInput } from '../lib/cora/execution-detail';

test('execution detail freezes batch input and exact generated version while showing later current edits', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const r = await prepareBatch(
      f.s,
      f.u.id,
      f.c.id,
      'detail-batch',
      {
        generate: async () => {
          calls++;
          return f.generate();
        },
      },
      false,
      { id: f.selected.id, version: 2 }
    );
    const result = executionDetail(f.s, f.u.id, f.c.id, r.run!.id),
      project = f.s.get(f.u.id, result.outputs[0].id)!;
    assert.equal(result.input?.count, 1);
    assert.equal(result.input?.slideCount, 3);
    assert.deepEqual(result.input?.sources, [
      { id: 'strategy:' + f.brief.id + ':fact', title: '확인 자료' },
    ]);
    assert.equal(result.outputs[0].producedVersion, 1);
    const { id, version, createdAt, updatedAt, ...draft } = project;
    f.s.save(
      f.u.id,
      { ...draft, caption: '사람의 다음 수정', idea: '현재 바뀐 제목' },
      id,
      version
    );
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(
      f.u.id,
      f.c.id,
      { ...profile.settings, count: 3, slideCount: 8, material: '새로운 원문 자료' },
      profile.version,
      Date.now()
    );
    const after = executionDetail(f.s, f.u.id, f.c.id, r.run!.id);
    assert.deepEqual(after.input, result.input);
    assert.equal(after.outputs[0].produced?.content.caption, '원문을 확인하세요.');
    assert.equal(after.outputs[0].current.content.caption, '사람의 다음 수정');
    assert.equal(after.outputs[0].current.version, 2);
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('revision detail reads exact before/result/current and scoped note without applying feedback twice', async () => {
  const f = fixture();
  try {
    await prepareBatch(f.s, f.u.id, f.c.id, 'for-revision', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const item = f.p.items(f.u.id, f.c.id)[0];
    const r = await revisePrepared(
      f.s,
      f.u.id,
      f.c.id,
      {
        itemId: item.id,
        version: 1,
        target: 'caption',
        scope: 'content',
        note: '질문으로 끝내줘',
        requestKey: 'detail-rev',
      },
      {
        generate: async () => ({
          text: '{"caption":"어떤 출처를 확인할까요?"}',
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        }),
      }
    );
    assert.ok('project' in r);
    const project = r.project;
    const { id, version, createdAt, updatedAt, ...draft } = project;
    f.s.save(f.u.id, { ...draft, caption: '사람이 다시 고친 문장' }, id, version);
    const memory = f.p.memory(f.u.id, f.c.id),
      before = f.p.runById(f.u.id, f.c.id, r.run!.id);
    const detail = executionDetail(f.s, f.u.id, f.c.id, r.run!.id);
    assert.equal(detail.priorContent?.version, 1);
    assert.equal(detail.priorContent?.content.caption, '원문을 확인하세요.');
    assert.equal(detail.outputs[0].produced?.version, 2);
    assert.equal(detail.outputs[0].current.version, 3);
    assert.equal(detail.input?.note, '질문으로 끝내줘');
    assert.equal(detail.input?.scope, 'content');
    assert.deepEqual(f.p.memory(f.u.id, f.c.id), memory);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.run!.id), before);
  } finally {
    f.s.close();
  }
});
test('detail read leaves expired running/automatic settings untouched, failed summary survives and no retries', async () => {
  const f = fixture();
  try {
    const now = Date.now(),
      profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(f.u.id, f.c.id, { ...profile.settings, enabled: true }, profile.version, now);
    const old = f.p.reserve(
        f.u.id,
        f.c.id,
        'old-detail',
        'batch',
        {
          prompt: 'SECRET_PROMPT',
          inputSnapshot: {
            version: 1,
            count: 1,
            slideCount: 3,
            sources: [],
            target: null,
            scope: null,
            note: null,
          },
        },
        now - 11 * 60000
      ),
      before = f.p.profile(f.u.id, f.c.id);
    const read = executionDetail(f.s, f.u.id, f.c.id, old.id);
    assert.equal(read.run.state, 'running');
    assert.deepEqual(f.p.profile(f.u.id, f.c.id), before);
    assert.equal(f.p.runById(f.u.id, f.c.id, old.id)?.state, 'running');
    assert.doesNotMatch(JSON.stringify(read), /SECRET_PROMPT/);
    f.p.finish(f.u.id, old.id, 'failed', 'SECRET_TOKEN', old.data, now);
    const failed = executionDetail(f.s, f.u.id, f.c.id, old.id);
    assert.equal(failed.run.state, 'failed');
    assert.equal(failed.input?.count, 1);
    assert.equal(failed.outputs.length, 0);
    assert.doesNotMatch(JSON.stringify(failed), /SECRET_TOKEN/);
  } finally {
    f.s.close();
  }
});
test('detail respects current client access, revoked editor, moved/deleted content and historical client identity', async () => {
  const f = fixture();
  try {
    const r = await prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'access-detail',
        { generate: f.generate },
        false,
        { id: f.selected.id, version: 2 }
      ),
      run = r.run!;
    assert.throws(() => executionDetail(f.s, f.other.id, f.c.id, run.id), /NOT_FOUND/);
    assert.throws(() => executionDetail(f.s, f.u.id, f.c2.id, run.id), /NOT_FOUND/);
    assert.throws(() => executionDetail(f.s, f.u.id, f.c.id, '../private'));
    const member = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, member.id, true, member.version);
    assert.equal(executionDetail(f.s, f.editor.id, f.c.id, run.id).outputs.length, 1);
    const project = f.s.get(f.u.id, executionDetail(f.s, f.u.id, f.c.id, run.id).outputs[0].id)!;
    const { id, version, createdAt, updatedAt, ...draft } = project;
    f.s.save(f.u.id, { ...draft, clientId: f.c2.id }, id, version);
    assert.equal(executionDetail(f.s, f.editor.id, f.c.id, run.id).outputs.length, 0);
    const moved = f.s.get(f.u.id, id)!;
    const rev = f.p.reserve(
      f.u.id,
      f.c.id,
      'historical-other',
      'revision',
      { projectId: id, projectVersion: moved.version, resultVersion: moved.version },
      Date.now()
    );
    f.p.finish(f.u.id, rev.id, 'succeeded', '', rev.data, Date.now());
    f.s.save(f.u.id, draft, id, moved.version);
    const back = executionDetail(f.s, f.editor.id, f.c.id, rev.id);
    assert.equal(back.priorContent, null);
    assert.equal(back.outputs[0].produced, null);
    f.s.team.remove(f.u.id, member.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => executionDetail(f.s, f.editor.id, f.c.id, run.id), /NOT_FOUND/);
    f.s.delete(f.u.id, id, f.s.get(f.u.id, id)!.version);
    assert.equal(executionDetail(f.s, f.u.id, f.c.id, run.id).outputs.length, 0);
  } finally {
    f.s.close();
  }
});
test('legacy batch never invents original settings or produced version from current state', async () => {
  const f = fixture();
  try {
    const created = await prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'legacy-source',
        { generate: f.generate },
        false,
        { id: f.selected.id, version: 2 }
      ),
      id = executionDetail(f.s, f.u.id, f.c.id, created.run!.id).outputs[0].id;
    const old = f.p.reserve(
      f.u.id,
      f.c.id,
      'legacy',
      'batch',
      { prompt: 'DO_NOT_EXPORT', inputSnapshot: { version: 99, count: 3 } },
      Date.now()
    );
    f.p.addItem(
      f.u.id,
      f.c.id,
      old.id,
      id,
      { title: 'old', reason: 'fixture', sourceIds: [] },
      Date.now()
    );
    f.p.finish(f.u.id, old.id, 'succeeded', '', old.data, Date.now());
    const out = executionDetail(f.s, f.u.id, f.c.id, old.id);
    assert.equal(out.input, null);
    assert.equal(out.outputs[0].producedVersion, null);
    assert.equal(out.outputs[0].produced, null);
    assert.ok(out.outputs[0].current);
    assert.doesNotMatch(JSON.stringify(out), /DO_NOT_EXPORT/);
  } finally {
    f.s.close();
  }
});
test('input summary exports only declared bounded fields and handles invalid legacy records', () => {
  const out = executionInput({
    version: 1,
    count: 1,
    slideCount: 3,
    sources: [{ id: 'source', title: '자료', text: 'PRIVATE_RAW' }],
    target: 'caption',
    scope: 'content',
    note: '수정',
    prompt: 'PRIVATE_PROMPT',
    secret: 'PRIVATE_KEY',
  });
  assert.equal(out?.note, '수정');
  assert.doesNotMatch(JSON.stringify(out), /PRIVATE_/);
  assert.equal(executionInput({ version: 1, sources: [{ id: 'bad', title: 4 }] }), null);
  assert.equal(
    executionInput({ version: 1, sources: Array(101).fill({ id: 'a', title: 'b' }) }),
    null
  );
  assert.equal(executionInput(null), null);
  const bad = executionInput({
    version: 1,
    count: 999,
    slideCount: -1,
    sources: [],
    target: 'publish',
    scope: 'all',
    note: 'x'.repeat(1001),
  });
  assert.equal(bad?.count, null);
  assert.equal(bad?.slideCount, null);
  assert.equal(bad?.target, null);
  assert.equal(bad?.scope, null);
  assert.equal(bad?.note, null);
});
test('proposal reservation records input titles even on malformed response without fabricating content output', async () => {
  const f = fixture();
  try {
    let calls = 0;
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        { requestKey: 'detail-proposal', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        async () => {
          calls++;
          return { text: 'INVALID_JSON', provider: 'fixture', model: 'fixture', cost: null };
        }
      )
    );
    const run = f.p.runs(f.u.id, f.c.id)[0],
      out = executionDetail(f.s, f.u.id, f.c.id, run.id);
    assert.equal(out.run.kind, '기획 후보');
    assert.equal(out.run.state, 'failed');
    assert.equal(out.input?.count, 1);
    assert.deepEqual(out.input?.sources, [{ id: 'fact', title: '확인 자료' }]);
    assert.equal(out.outputs.length, 0);
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});

function fixture(database = ':memory:') {
  const s = new CoraStore(database),
    u = s.signup('owner@s9.test', 'synthetic-password'),
    other = s.signup('other@s9.test', 'synthetic-password'),
    editor = s.signup('editor@s9.test', 'synthetic-password');
  const input = {
      name: '합성 자료실',
      audience: '운영자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '교육',
      avoid: '성과 보장',
      accent: '#205b4a',
    },
    c = s.clients.save(u.id, input),
    c2 = s.clients.save(u.id, { ...input, name: '다른 합성 고객사' });
  strategyAction(s, u.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
      knowledge: [
        {
          id: 'fact',
          title: '확인 자료',
          text: '합성 자료실은 질문과 출처를 함께 기록합니다.',
          url: '',
          enabled: true,
        },
      ],
    },
  });
  strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, u.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '출처는 어디서 확인할까?',
      readerQuestion: '무슨 사실을 사용할까?',
      angle: '출처 확인',
      outline: '질문, 확인된 자료, 행동',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const v = campaignAction(s, u.id, c.id, {
    action: 'create',
    requestKey: 'create',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, u.id, c.id, {
    action: 'update',
    id: v.id,
    version: 1,
    stage: 'selected',
    decision: '자료로 답할 수 있다',
    plan,
  }).entry;
  const { p } = preparationModules(s);
  const generate = async () => ({
    text: JSON.stringify({
      candidates: [
        {
          title: '출처 확인 기준',
          reason: '독자 질문',
          sourceIds: ['strategy:' + brief.id + ':fact'],
          slides: [0, 1, 2].map(i => ({ headline: '기준 ' + i, body: '확인된 내용 ' + i })),
          caption: '원문을 확인하세요.',
        },
      ],
    }),
    provider: 'contract-fixture',
    model: 'fixture',
    cost: null,
  });
  return { s, u, other, editor, c, c2, p, brief, plan, selected, generate };
}
test('execution paging reaches older records beyond50 without duplicates and is stable under newer inserts', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 55; i++) {
      const r = f.p.reserve(f.u.id, f.c.id, 'key' + i, 'batch', {}, Date.now());
      f.p.finish(f.u.id, r.id, 'failed', 'error', {}, Date.now());
    }
    const a = executionHistory(f.s, f.u.id, f.c.id);
    assert.equal(a.runs.length, 20);
    assert.ok(a.next);
    f.p.reserve(f.u.id, f.c.id, 'new', 'batch', {}, Date.now());
    const b = executionHistory(f.s, f.u.id, f.c.id, { before: a.next! }),
      c = executionHistory(f.s, f.u.id, f.c.id, { before: b.next! });
    assert.equal(c.next, null);
    assert.equal(new Set([...a.runs, ...b.runs, ...c.runs].map(r => r.id)).size, 55);
    assert.equal(c.runs.length, 15);
  } finally {
    f.s.close();
  }
});
test('expiry scans all running rows, including oldest outside recent50, pauses once and does not retry', () => {
  const f = fixture();
  try {
    const now = Date.now();
    const old = f.p.reserve(f.u.id, f.c.id, 'old', 'batch', {}, now - 11 * 60000);
    for (let i = 0; i < 55; i++) {
      const r = f.p.reserve(f.u.id, f.c.id, 'later' + i, 'batch', {}, now);
      f.p.finish(f.u.id, r.id, 'succeeded', '', {}, now);
    }
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(f.u.id, f.c.id, { ...profile.settings, enabled: true }, 0, now);
    executionHistory(f.s, f.u.id, f.c.id, {}, now);
    assert.equal(f.p.runById(f.u.id, f.c.id, old.id)?.state, 'unknown');
    assert.equal(f.p.profile(f.u.id, f.c.id).settings.enabled, false);
    assert.equal(f.p.profile(f.u.id, f.c.id).version, 2);
    executionHistory(f.s, f.u.id, f.c.id, {}, now);
    assert.equal(f.p.profile(f.u.id, f.c.id).version, 2);
    assert.equal(f.p.history(f.u.id, f.c.id, undefined, 'running').runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('status filtering and bad cursors/filters/identifiers are checked without changing completed runs', () => {
  const f = fixture();
  try {
    const r = f.p.reserve(f.u.id, f.c.id, 'failed', 'batch', {}, Date.now());
    f.p.finish(f.u.id, r.id, 'failed', 'AI_OUTPUT_FORMAT', {}, Date.now());
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { state: 'succeeded' }).runs.length, 0);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { state: 'failed' }).runs.length, 1);
    for (const before of ['0', '-1', '1.5', 'NaN', '9007199254740992', '1 OR 1'])
      assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, { before }));
    assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, { state: 'published' }));
    assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, { id: '../file' }));
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'failed');
  } finally {
    f.s.close();
  }
});
test('foreign clients/run IDs and revoked shared users denied; permitted editor only reads and no raw secret errors/data leak', () => {
  const f = fixture();
  try {
    const r = f.p.reserve(
      f.u.id,
      f.c.id,
      'private-key',
      'batch',
      { memory: 'PRIVATE_SOURCE', prompt: 'PRIVATE_PROMPT' },
      Date.now()
    );
    f.p.finish(f.u.id, r.id, 'failed', 'APIKEY_SECRET_TOKEN', r.data, Date.now());
    assert.throws(() => executionHistory(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.throws(() => executionHistory(f.s, f.u.id, f.c2.id, { id: r.id }), /NOT_FOUND/);
    const member = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, member.id, true, member.version);
    const out = executionHistory(f.s, f.editor.id, f.c.id, { id: r.id });
    assert.equal(out.runs.length, 1);
    assert.doesNotMatch(
      JSON.stringify(out),
      /SECRET_TOKEN|PRIVATE_SOURCE|PRIVATE_PROMPT|private-key/
    );
    f.s.team.remove(f.u.id, member.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => executionHistory(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('successful selected production links exact executed plan version after further edits and current result only', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const r = await prepareBatch(
      f.s,
      f.u.id,
      f.c.id,
      'selected',
      {
        generate: async () => {
          calls++;
          return f.generate();
        },
      },
      false,
      { id: f.selected.id, version: 2 }
    );
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, title: '수정한 제목' },
      stage: 'held',
      decision: '다른 방향 확인',
    });
    const before = strategyState(f.s, f.u.id, f.c.id),
      out = executionHistory(f.s, f.u.id, f.c.id, { id: r.run!.id });
    assert.equal(out.runs[0].campaign?.version, 2);
    assert.equal(out.runs[0].campaign?.title, f.plan.title);
    assert.equal(out.runs[0].results.length, 1);
    assert.equal(out.runs[0].results[0].version, 1);
    assert.equal(out.runs[0].cost, null);
    assert.deepEqual(strategyState(f.s, f.u.id, f.c.id), before);
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('results from older batches are direct lookup beyond global300 list; moving content to another client hides it', async () => {
  const f = fixture();
  try {
    const out = await prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'old-result',
        { generate: f.generate },
        false,
        { id: f.selected.id, version: 2 }
      ),
      r = out.run!;
    const newer = f.p.reserve(f.u.id, f.c.id, 'newer-result', 'batch', {}, Date.now());
    for (let i = 0; i < 305; i++)
      f.p.addItem(
        f.u.id,
        f.c.id,
        newer.id,
        null as unknown as string,
        { title: 'empty', reason: 'fixture', sourceIds: [] },
        Date.now()
      );
    assert.equal(f.p.items(f.u.id, f.c.id).filter(i => i.runId === r.id).length, 0);
    const h = executionHistory(f.s, f.u.id, f.c.id, { id: r.id });
    assert.equal(h.runs[0].results.length, 1);
    const project = f.s.get(f.u.id, h.runs[0].results[0].id)!;
    const { id, version, createdAt, updatedAt, ...draft } = project;
    f.s.save(f.u.id, { ...draft, clientId: f.c2.id }, id, version);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { id: r.id }).runs[0].results.length, 0);
  } finally {
    f.s.close();
  }
});
test('failed same request remains visible without provider retry and failure guidance distinguishes uncertain response', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const deps = {
      generate: async () => {
        calls++;
        throw new Error('AI_OUTPUT_FORMAT');
      },
    };
    await assert.rejects(
      prepareBatch(f.s, f.u.id, f.c.id, 'bad', deps, false, { id: f.selected.id, version: 2 })
    );
    await prepareBatch(f.s, f.u.id, f.c.id, 'bad', deps, false, { id: f.selected.id, version: 2 });
    const r = executionHistory(f.s, f.u.id, f.c.id).runs[0];
    assert.equal(r.state, 'failed');
    assert.match(r.status.next, /형식/);
    assert.equal(calls, 1);
    assert.equal(r.results.length, 0);
    assert.match(executionStatus({ state: 'unknown', error: 'SECRET' }).next, /과금 여부/);
    assert.match(executionStatus({ state: 'failed', error: 'STALE_CONTEXT' }).next, /바뀌어/);
  } finally {
    f.s.close();
  }
});
test('execution route is read-only focused scope; export DTO never grants approval or resume', () => {
  assert.equal(releaseDenial('/api/cora/executions', 'GET'), null);
  assert.ok(releaseDenial('/api/cora/executions', 'POST', { action: 'retry' }));
  const f = fixture();
  try {
    const v = executionHistory(f.s, f.u.id, f.c.id);
    assert.match(v.notice, /공개 게시 승인/);
    assert.equal(v.runs.length, 0);
  } finally {
    f.s.close();
  }
});

test('proposal history opens initial candidates despite later decision changes; revision records exact input/result and no feedback replay', async () => {
  const f = fixture();
  try {
    const proposal = await proposeCampaign(
      f.s,
      f.u.id,
      f.c.id,
      { requestKey: 'ideas', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
      async () => ({
        text: JSON.stringify({
          plans: [{ ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] }],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: 0,
      })
    );
    assert.ok('entries' in proposal);
    const candidate = proposal.entries[0];
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: candidate.id,
      version: 1,
      plan: { ...f.plan, title: '바뀐 제목' },
      stage: 'held',
      decision: '검토 보류',
    });
    const pv = executionHistory(f.s, f.u.id, f.c.id, { id: proposal.run!.id }).runs[0];
    assert.equal(pv.kind, '기획 후보');
    assert.equal(pv.proposals[0].version, 1);
    assert.equal(pv.proposals[0].title, f.plan.title);
    assert.equal(pv.cost, 0);
    await prepareBatch(f.s, f.u.id, f.c.id, 'batch-revision', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const item = f.p.items(f.u.id, f.c.id)[0];
    const rev = await revisePrepared(
      f.s,
      f.u.id,
      f.c.id,
      {
        itemId: item.id,
        version: 1,
        target: 'caption',
        scope: 'content',
        note: '행동 질문을 더 명확하게',
        requestKey: 'rev',
      },
      {
        generate: async () => ({
          text: '{"caption":"어떤 출처를 확인할까요?"}',
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        }),
      }
    );
    const memory = f.p.memory(f.u.id, f.c.id),
      v = executionHistory(f.s, f.u.id, f.c.id, { id: rev.run!.id }).runs[0];
    assert.equal(v.kind, '부분 수정');
    assert.equal(v.inputProjectVersion, 1);
    assert.equal(v.resultVersion, 2);
    assert.equal(v.results[0].version, 2);
    assert.deepEqual(f.p.memory(f.u.id, f.c.id), memory);
  } finally {
    f.s.close();
  }
});

test('next work guidance compares current settings and plan without replay or writes', () => {
  const f = fixture();
  try {
    const now = Date.now(),
      r = f.p.reserve(
        f.u.id,
        f.c.id,
        'next-failed',
        'batch',
        {
          campaignId: f.selected.id,
          campaignVersion: 2,
          strategyBriefId: f.brief.id,
          brandVersion: 1,
          profileVersion: 0,
        },
        now
      );
    f.p.finish(f.u.id, r.id, 'failed', 'AI_OUTPUT_FORMAT', r.data, now);
    f.p.saveProfile(f.u.id, f.c.id, { ...f.p.profile(f.u.id, f.c.id).settings, count: 1 }, 0, now);
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: f.plan,
      stage: 'held',
      decision: '먼저 자료를 확인한다',
    });
    const before = f.p.runById(f.u.id, f.c.id, r.id),
      profile = f.p.profile(f.u.id, f.c.id),
      next = executionDetail(f.s, f.u.id, f.c.id, r.id, now).next;
    assert.equal(next.changes.find(x => x.label === '제작 설정')?.changed, true);
    assert.equal(next.changes.find(x => x.label === '기획 버전')?.current, 'v3');
    assert.ok(next.blockers.some(b => b.code === 'PLAN_SELECTION'));
    const url = new URL(
      next.links.find(l => l.label === '현재 기획 검토')!.href,
      'https://local.test'
    );
    assert.equal(url.searchParams.get('planId'), f.selected.id);
    assert.equal(url.searchParams.get('planVersion'), '3');
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), before);
    assert.deepEqual(f.p.profile(f.u.id, f.c.id), profile);
    assert.equal(f.p.runs(f.u.id, f.c.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('unknown guidance separates supplier uncertainty, existing result links and changed current brief', () => {
  const f = fixture();
  try {
    const now = Date.now(),
      r = f.p.reserve(
        f.u.id,
        f.c.id,
        'unknown-next',
        'batch',
        { campaignId: f.selected.id, campaignVersion: 2, briefId: f.brief.id },
        now
      );
    f.p.finish(f.u.id, r.id, 'unknown', 'PRIVATE_PROVIDER_KEY', r.data, now);
    const state = strategyState(f.s, f.u.id, f.c.id);
    strategyAction(f.s, f.u.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: {
        ...state.profile.draft,
        answers: { ...state.profile.draft.answers, promise: '다음 운영 방향' },
      },
    });
    strategyAction(f.s, f.u.id, f.c.id, { action: 'confirm', version: 2, brandVersion: 1 });
    const next = executionDetail(f.s, f.u.id, f.c.id, r.id, now).next;
    assert.ok(next.blockers.some(b => b.code === 'UNCONFIRMED'));
    assert.ok(next.blockers.some(b => b.code === 'PLAN_BRIEF_CHANGED'));
    assert.equal(next.changes.find(x => x.label === '확정 방향')?.changed, true);
    assert.doesNotMatch(JSON.stringify(next), /PRIVATE_PROVIDER_KEY/);
    assert.ok(next.links.some(l => l.label === '기존 결과 확인'));
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'unknown');
  } finally {
    f.s.close();
  }
});
test('guidance reads all running and rolling quotas including requests outside recent50, no expiry', () => {
  const f = fixture();
  try {
    const now = Date.now(),
      r = f.p.reserve(f.u.id, f.c.id, 'old-next', 'batch', {}, now - 11 * 60000);
    for (let i = 0; i < 55; i++) {
      const x = f.p.reserve(f.u.id, f.c.id, 'next-' + i, 'batch', {}, now);
      f.s.addScopedItem(f.u.id, f.c.id, 'run', '계약 호출 예약', { preparationRun: x.id });
      f.p.finish(f.u.id, x.id, 'failed', 'format', {}, now);
    }
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(f.u.id, f.c.id, { ...profile.settings, enabled: true }, 0, now);
    const next = executionDetail(f.s, f.u.id, f.c.id, r.id, now).next;
    assert.ok(next.blockers.some(b => b.code === 'RUNNING'));
    assert.ok(next.blockers.some(b => b.code === 'CLIENT_LIMIT'));
    assert.ok(next.blockers.some(b => b.code === 'ACCOUNT_LIMIT'));
    assert.equal(next.quotas.client.used, 56);
    assert.ok(next.quotas.client.nextSlotAt);
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'running');
    assert.equal(f.p.profile(f.u.id, f.c.id).settings.enabled, true);
  } finally {
    f.s.close();
  }
});
test('shared editor guidance hides owner new-request links and read checks revoked access', () => {
  const f = fixture();
  try {
    const now = Date.now(),
      r = f.p.reserve(f.u.id, f.c.id, 'editor-next', 'batch', {}, now);
    f.p.finish(f.u.id, r.id, 'failed', 'format', {}, now);
    const m = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    const next = executionDetail(f.s, f.editor.id, f.c.id, r.id, now).next;
    assert.ok(next.blockers.some(b => b.code === 'OWNER_REQUIRED'));
    assert.equal(
      next.links.some(l => l.label === '새 제작 설정 검토'),
      false
    );
    assert.ok(
      next.links.every(
        l => new URL(l.href, 'https://local.test').searchParams.get('clientId') === f.c.id
      )
    );
    f.s.team.remove(f.u.id, m.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => executionDetail(f.s, f.editor.id, f.c.id, r.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('missing foreign campaign and revision targets never link to another client or invent prior values', () => {
  const f = fixture();
  try {
    const now = Date.now(),
      r = f.p.reserve(
        f.u.id,
        f.c2.id,
        'foreign-plan-next',
        'batch',
        { campaignId: f.selected.id, campaignVersion: 2 },
        now
      );
    f.p.finish(f.u.id, r.id, 'failed', 'format', r.data, now);
    const next = executionDetail(f.s, f.u.id, f.c2.id, r.id, now).next;
    assert.ok(next.blockers.some(b => b.code === 'PLAN_MISSING'));
    assert.equal(
      next.links.some(l => l.label === '현재 기획 검토'),
      false
    );
    assert.equal(next.changes.find(x => x.label === '브랜드 규칙')?.changed, null);
    const rev = f.p.reserve(
      f.u.id,
      f.c.id,
      'missing-rev-next',
      'revision',
      { projectId: 'deleted', projectVersion: 3 },
      now
    );
    f.p.finish(f.u.id, rev.id, 'failed', 'format', rev.data, now);
    const n = executionDetail(f.s, f.u.id, f.c.id, rev.id, now).next;
    assert.ok(n.blockers.some(b => b.code === 'PROJECT_MISSING'));
    assert.equal(
      n.links.some(l => l.label === '현재 콘텐츠 직접 편집'),
      false
    );
  } finally {
    f.s.close();
  }
});
test('next batch inventory uses current selected-plan count, not generic profile count', async () => {
  const f = fixture();
  try {
    await prepareBatch(f.s, f.u.id, f.c.id, 'inventory-next', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const now = Date.now(),
      profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(
      f.u.id,
      f.c.id,
      { ...profile.settings, count: 3, maxBacklog: 2, dailyCallLimit: 10 },
      profile.version,
      now
    );
    const r = f.p.reserve(
      f.u.id,
      f.c.id,
      'failed-inventory-next',
      'batch',
      { campaignId: f.selected.id, campaignVersion: 2 },
      now
    );
    f.p.finish(f.u.id, r.id, 'failed', 'format', r.data, now);
    assert.equal(
      executionDetail(f.s, f.u.id, f.c.id, r.id, now).next.blockers.some(
        b => b.code === 'BACKLOG_LIMIT'
      ),
      false
    );
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, count: 2 },
      stage: 'selected',
      decision: '두 후보를 비교한다',
    });
    assert.equal(
      executionDetail(f.s, f.u.id, f.c.id, r.id, now).next.blockers.some(
        b => b.code === 'BACKLOG_LIMIT'
      ),
      true
    );
  } finally {
    f.s.close();
  }
});

// The server starts with an empty module cache even when persisted tables exist.
test('cold restart detail initializes campaign schema before scoped read transaction', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-next-cold-')),
    database = join(dir, 'test.sqlite');
  const f = fixture(database),
    now = Date.now();
  const r = f.p.reserve(
    f.u.id,
    f.c.id,
    'cold-next',
    'batch',
    { campaignId: f.selected.id, campaignVersion: 2, briefId: f.brief.id },
    now
  );
  f.p.finish(f.u.id, r.id, 'failed', 'format', r.data, now);
  f.s.close();
  const cold = new CoraStore(database);
  try {
    const result = executionDetail(cold, f.u.id, f.c.id, r.id, now);
    assert.ok(result.next.links.some(l => l.label === '현재 기획 검토'));
    assert.equal(result.run.state, 'failed');
  } finally {
    cold.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
