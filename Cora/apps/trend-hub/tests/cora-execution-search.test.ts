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

function reserve(
  f: ReturnType<typeof fixture>,
  key: string,
  kind: 'batch' | 'revision' = 'batch',
  data: Record<string, unknown> = {},
  state = 'failed'
) {
  const run = f.p.reserve(f.u.id, f.c.id, key, kind, data, Date.now());
  f.p.finish(f.u.id, run.id, state, 'PRIVATE_ERROR', data, Date.now());
  return run;
}
test('execution search filters all scoped history before paging and keeps cursors stable with newer inserts', () => {
  const f = fixture();
  try {
    const expected = [];
    for (let i = 0; i < 151; i++) {
      const match = i % 5 === 0,
        r = reserve(
          f,
          'page' + i,
          'batch',
          match ? { campaignId: f.selected.id, campaignVersion: 2 } : {}
        );
      if (match) expected.unshift(r.id);
    }
    const input = { q: '출처', kind: 'batch', state: 'failed' },
      a = executionHistory(f.s, f.u.id, f.c.id, input);
    assert.equal(a.runs.length, 20);
    assert.ok(a.next);
    reserve(f, 'newer', 'batch', { campaignId: f.selected.id, campaignVersion: 2 });
    const b = executionHistory(f.s, f.u.id, f.c.id, { ...input, before: a.next! });
    assert.equal(b.next, null);
    assert.deepEqual(
      [...a.runs, ...b.runs].map(r => r.id),
      expected
    );
    assert.deepEqual(a.filters, input);
    assert.equal(a.operations.clientCalls.used, 151);
  } finally {
    f.s.close();
  }
});
test('proposal/batch/revision filters combine with states, including stopped unknown, without reapplying feedback', () => {
  const f = fixture();
  try {
    const a = reserve(f, 'proposal', 'batch', { campaignProposal: true }, 'succeeded'),
      b = reserve(f, 'batch'),
      c = reserve(f, 'revision', 'revision'),
      d = reserve(f, 'stopped', 'revision', {}, 'unknown');
    assert.deepEqual(
      executionHistory(f.s, f.u.id, f.c.id, { kind: 'proposal' }).runs.map(r => r.id),
      [a.id]
    );
    assert.deepEqual(
      executionHistory(f.s, f.u.id, f.c.id, { kind: 'batch', state: 'failed' }).runs.map(r => r.id),
      [b.id]
    );
    assert.deepEqual(
      executionHistory(f.s, f.u.id, f.c.id, { kind: 'revision' }).runs.map(r => r.id),
      [d.id, c.id]
    );
    assert.equal(
      executionHistory(f.s, f.u.id, f.c.id, { kind: 'proposal', state: 'failed' }).runs.length,
      0
    );
    assert.equal(f.p.runs(f.u.id, f.c.id).length, 4);
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('search uses historical campaign and original proposal titles rather than latest plan', async () => {
  const f = fixture();
  try {
    const r = reserve(f, 'historic', 'batch', { campaignId: f.selected.id, campaignVersion: 2 });
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, title: '최신 비공개 변경' },
      stage: 'held',
      decision: '검토',
    });
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '출처' }).runs[0].id, r.id);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '최신 비공개 변경' }).runs.length, 0);
    const out = await proposeCampaign(
      f.s,
      f.u.id,
      f.c.id,
      { requestKey: 'ideas', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
      async () => ({
        text: JSON.stringify({
          plans: [
            {
              ...f.plan,
              outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'],
              title: '캐러셀 Alpha%_',
            },
          ],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })
    );
    assert.ok('entries' in out);
    const candidate = out.entries[0];
    campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: candidate.id,
      version: 1,
      plan: { ...f.plan, title: '나중 후보 제목' },
      stage: 'held',
      decision: '보류',
    });
    assert.equal(
      executionHistory(f.s, f.u.id, f.c.id, { q: 'alpha%_', kind: 'proposal' }).runs[0].id,
      out.run!.id
    );
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '나중 후보 제목' }).runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('current content title matches literally and disappears when content moves outside current client', async () => {
  const f = fixture();
  try {
    const out = await prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'content',
        { generate: f.generate },
        false,
        { id: f.selected.id, version: 2 }
      ),
      r = out.run!;
    const old = executionHistory(f.s, f.u.id, f.c.id, { id: r.id }).runs[0].results[0],
      project = f.s.get(f.u.id, old.id)!;
    const { id, version, createdAt, updatedAt, ...draft } = project;
    f.s.save(f.u.id, { ...draft, idea: '현재 Alpha%_ 제목' }, id, version);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '  alpha%_  ' }).runs[0].id, r.id);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '출처 확인 기준' }).runs.length, 0);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '%' }).runs.length, 1);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '_%' }).runs.length, 0);
    const current = f.s.get(f.u.id, id)!;
    f.s.save(f.u.id, { ...draft, idea: current.idea, clientId: f.c2.id }, id, current.version);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: 'Alpha%_' }).runs.length, 0);
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'succeeded');
  } finally {
    f.s.close();
  }
});
test('hidden body/request/error and foreign references are not a search oracle; shared access is checked every read', () => {
  const f = fixture();
  try {
    const r = reserve(f, 'PRIVATE_KEY', 'batch', {
      prompt: 'PRIVATE_PROMPT',
      memory: 'PRIVATE_MEMORY',
      inputSnapshot: { version: 1, note: 'PRIVATE_NOTE' },
    });
    for (const q of [
      'PRIVATE_KEY',
      'PRIVATE_ERROR',
      'PRIVATE_PROMPT',
      'PRIVATE_MEMORY',
      'PRIVATE_NOTE',
    ])
      assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q }).runs.length, 0);
    reserve(f, 'foreign-plan', 'batch', { campaignId: f.selected.id, campaignVersion: 2 });
    const other = f.p.reserve(
      f.u.id,
      f.c2.id,
      'other-client',
      'batch',
      { campaignId: f.selected.id, campaignVersion: 2 },
      Date.now()
    );
    f.p.finish(f.u.id, other.id, 'failed', '', other.data, Date.now());
    assert.equal(executionHistory(f.s, f.u.id, f.c2.id, { q: '출처' }).runs.length, 0);
    assert.throws(() => executionHistory(f.s, f.other.id, f.c.id, { q: r.id }), /NOT_FOUND/);
    const m = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.equal(executionHistory(f.s, f.editor.id, f.c.id, { q: r.id }).runs[0].canStop, false);
    f.s.team.remove(f.u.id, m.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => executionHistory(f.s, f.editor.id, f.c.id, { q: r.id }), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('bounded query and direct lookup reject ambiguous filters without altering finished runs', () => {
  const f = fixture();
  try {
    const r = reserve(f, 'validate');
    for (const kind of ['', 'video', 'retry', "batch' OR 1=1"])
      assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, { kind }));
    assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, { q: 'x'.repeat(121) }));
    for (const input of [
      { id: r.id, q: 'abc' },
      { id: r.id, kind: 'batch' },
      { id: r.id, state: 'failed' },
      { id: r.id, before: '1' },
    ])
      assert.throws(() => executionHistory(f.s, f.u.id, f.c.id, input));
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: '   ' }).filters.q, '');
    assert.equal(executionHistory(f.s, f.u.id, f.c.id, { q: "' OR 1=1" }).runs.length, 0);
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.state, 'failed');
  } finally {
    f.s.close();
  }
});
