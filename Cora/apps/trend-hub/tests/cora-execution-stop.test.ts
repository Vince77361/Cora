import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { executionHistory, executionStatus } from '../lib/cora/executions';
import { stopExecution } from '../lib/cora/execution-stop';
import {
  preparationModules,
  prepareBatch,
  revisePrepared,
  type PrepGenerator,
} from '../lib/cora/preparation-service';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, proposeCampaign, campaignState } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { releaseDenial } from '../lib/cora/release';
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
const stop = (f: ReturnType<typeof fixture>, id: string) =>
  stopExecution(f.s, f.u.id, { action: 'stop', confirm: true, clientId: f.c.id, id });
function deferred() {
  let done!: (v: Awaited<ReturnType<PrepGenerator>>) => void;
  let fail!: (e: Error) => void;
  let calls = 0;
  const generate: PrepGenerator = () => {
    calls++;
    return new Promise((resolve, reject) => {
      done = resolve;
      fail = reject;
    });
  };
  return {
    generate,
    resolve: (text: string, cost: number | null = 0.03) =>
      done({ text, provider: 'contract-fixture', model: 'fixture', cost }),
    reject: () => fail(new Error('PRIVATE_PROVIDER_ERROR')),
    calls: () => calls,
  };
}

test('stop while batch awaits keeps reservations and existing state, pauses automatic and discards late valid result', async () => {
  const f = fixture();
  try {
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(f.u.id, f.c.id, { ...profile.settings, enabled: true }, 0, Date.now());
    const before = strategyState(f.s, f.u.id, f.c.id),
      rules = f.s.clients.get(f.u.id, f.c.id),
      d = deferred();
    const pending = prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'stop-batch',
        { generate: d.generate },
        false,
        { id: f.selected.id, version: 2 }
      ),
      rejected = assert.rejects(pending, /RUN_STOPPED/);
    const run = f.p.runs(f.u.id, f.c.id)[0],
      global = f.s.generationCount(f.u.id);
    assert.equal(stop(f, run.id).reused, false);
    assert.equal(f.p.activeCount(f.u.id, f.c.id), 0);
    assert.equal(f.p.callCount(f.u.id, f.c.id, Date.now()), 1);
    assert.equal(f.s.generationCount(f.u.id), global);
    assert.equal(f.p.profile(f.u.id, f.c.id).settings.enabled, false);
    d.resolve((await f.generate()).text);
    await rejected;
    assert.equal(d.calls(), 1);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    assert.deepEqual(strategyState(f.s, f.u.id, f.c.id), before);
    assert.deepEqual(f.s.clients.get(f.u.id, f.c.id), rules);
    const after = f.p.runById(f.u.id, f.c.id, run.id)!;
    assert.equal(after.state, 'unknown');
    assert.equal(after.error, 'USER_STOPPED');
    assert.equal(after.data.cost, 0.03);
    assert.ok(after.data.stoppedReceiptAt);
    assert.equal(after.data.itemIds, undefined);
    const reused = await prepareBatch(
      f.s,
      f.u.id,
      f.c.id,
      'stop-batch',
      { generate: d.generate },
      false,
      { id: f.selected.id, version: 2 }
    );
    assert.equal(reused.reused, true);
    assert.equal(d.calls(), 1);
  } finally {
    f.s.close();
  }
});

test('stop revision preserves content version, brand memory and original result after late response', async () => {
  const f = fixture();
  try {
    await prepareBatch(f.s, f.u.id, f.c.id, 'existing', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const item = f.p.items(f.u.id, f.c.id)[0],
      before = f.s.get(f.u.id, item.projectId!)!,
      memory = f.p.memory(f.u.id, f.c.id),
      d = deferred();
    const pending = revisePrepared(
        f.s,
        f.u.id,
        f.c.id,
        {
          itemId: item.id,
          version: 1,
          target: 'caption',
          scope: 'brand',
          note: '원문을 그대로 유지',
          requestKey: 'stop-revision',
        },
        { generate: d.generate }
      ),
      rejected = assert.rejects(pending, /RUN_STOPPED/);
    const run = f.p.runs(f.u.id, f.c.id)[0];
    stop(f, run.id);
    d.resolve('{"caption":"DO_NOT_APPLY_LATE_TEXT"}');
    await rejected;
    assert.deepEqual(f.s.get(f.u.id, item.projectId!), before);
    assert.deepEqual(f.p.memory(f.u.id, f.c.id), memory);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 1);
    assert.equal(f.p.runById(f.u.id, f.c.id, run.id)?.state, 'unknown');
    assert.doesNotMatch(
      JSON.stringify(f.p.runById(f.u.id, f.c.id, run.id)),
      /DO_NOT_APPLY_LATE_TEXT/
    );
    assert.equal(d.calls(), 1);
  } finally {
    f.s.close();
  }
});

test('stop campaign proposal prevents late plans and remembers metadata even for malformed response', async () => {
  const f = fixture();
  try {
    const before = campaignState(f.s, f.u.id, f.c.id),
      d = deferred();
    const pending = proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        { requestKey: 'stop-plan', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        d.generate
      ),
      rejected = assert.rejects(pending, /RUN_STOPPED/);
    const r = f.p.runs(f.u.id, f.c.id)[0];
    stop(f, r.id);
    d.resolve(
      JSON.stringify({
        plans: [{ ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] }],
      })
    );
    await rejected;
    assert.deepEqual(campaignState(f.s, f.u.id, f.c.id).entries, before.entries);
    assert.deepEqual(campaignState(f.s, f.u.id, f.c.id).brief, before.brief);
    assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.data.cost, 0.03);
    const d2 = deferred(),
      pending2 = proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        { requestKey: 'stop-bad-plan', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        d2.generate
      ),
      bad = assert.rejects(pending2, /RUN_STOPPED/);
    const r2 = f.p.runs(f.u.id, f.c.id)[0];
    stop(f, r2.id);
    d2.resolve('PRIVATE_INVALID_RESPONSE', null);
    await bad;
    const after = f.p.runById(f.u.id, f.c.id, r2.id)!;
    assert.equal(after.state, 'unknown');
    assert.equal(after.data.cost, null);
    assert.ok(after.data.stoppedReceiptAt);
    assert.doesNotMatch(JSON.stringify(after), /PRIVATE_INVALID_RESPONSE/);
    assert.equal(d.calls() + d2.calls(), 2);
  } finally {
    f.s.close();
  }
});

test('stop requires current owner, own client/run and explicit confirmation with no side effects on denial', () => {
  const f = fixture();
  try {
    const r = f.p.reserve(f.u.id, f.c.id, 'private', 'batch', {}, Date.now()),
      before = f.p.runById(f.u.id, f.c.id, r.id),
      input = { action: 'stop', confirm: true, clientId: f.c.id, id: r.id };
    assert.throws(() => stopExecution(f.s, f.other.id, input), /NOT_FOUND/);
    assert.throws(() => stopExecution(f.s, f.u.id, { ...input, clientId: f.c2.id }), /NOT_FOUND/);
    const m = f.s.team.invite(f.u.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.equal(executionHistory(f.s, f.editor.id, f.c.id).runs[0].canStop, false);
    assert.throws(() => stopExecution(f.s, f.editor.id, input), /OWNER_REQUIRED/);
    f.s.team.remove(f.u.id, m.id, f.s.team.overview(f.u.id).members[0].version);
    assert.throws(() => stopExecution(f.s, f.editor.id, input), /NOT_FOUND/);
    for (const b of [
      null,
      [],
      { ...input, confirm: false },
      { ...input, confirm: 'true' },
      { ...input, action: 'retry' },
      { ...input, id: '../run' },
    ])
      assert.throws(() => stopExecution(f.s, f.u.id, b), /INVALID_STOP/);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), before);
    assert.equal(executionHistory(f.s, f.u.id, f.c.id).runs[0].canStop, true);
  } finally {
    f.s.close();
  }
});

test('completion winning race cannot be stopped; duplicate stop never pauses a newly enabled profile or changes timestamps', () => {
  const f = fixture();
  try {
    const done = f.p.reserve(f.u.id, f.c.id, 'completed', 'batch', {}, Date.now());
    f.p.finish(f.u.id, done.id, 'succeeded', '', { cost: 0 }, Date.now());
    const before = f.p.runById(f.u.id, f.c.id, done.id);
    assert.throws(() => stop(f, done.id), /CONFLICT/);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, done.id), before);
    const r = f.p.reserve(f.u.id, f.c.id, 'repeat', 'batch', {}, Date.now());
    stop(f, r.id);
    const stopped = f.p.runById(f.u.id, f.c.id, r.id);
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(
      f.u.id,
      f.c.id,
      { ...profile.settings, enabled: true },
      profile.version,
      Date.now()
    );
    const enabled = f.p.profile(f.u.id, f.c.id);
    assert.equal(stop(f, r.id).reused, true);
    assert.deepEqual(f.p.profile(f.u.id, f.c.id), enabled);
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), stopped);
  } finally {
    f.s.close();
  }
});

test('provider failure after stop stays uncertain without raw error or invented cost and no retry', async () => {
  const f = fixture();
  try {
    const d = deferred(),
      pending = prepareBatch(f.s, f.u.id, f.c.id, 'stop-failure', { generate: d.generate }, false, {
        id: f.selected.id,
        version: 2,
      }),
      rejected = assert.rejects(pending, /RUN_STOPPED/),
      r = f.p.runs(f.u.id, f.c.id)[0];
    stop(f, r.id);
    d.reject();
    await rejected;
    const out = executionHistory(f.s, f.u.id, f.c.id).runs[0];
    assert.equal(out.state, 'unknown');
    assert.equal(out.stopped, true);
    assert.equal(out.receiptAt, null);
    assert.equal(out.cost, null);
    assert.doesNotMatch(JSON.stringify(out), /PRIVATE_PROVIDER_ERROR/);
    assert.match(out.status.next, /취소·환불/);
    assert.equal(d.calls(), 1);
  } finally {
    f.s.close();
  }
});

test('stopped state survives restart and ignores receipt for wrong scope or completed run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-stop-cold-')),
    database = join(dir, 'test.sqlite'),
    f = fixture(database);
  const r = f.p.reserve(f.u.id, f.c.id, 'restart', 'batch', {}, Date.now());
  stop(f, r.id);
  f.s.close();
  const s = new CoraStore(database);
  try {
    const { p } = preparationModules(s);
    assert.equal(executionHistory(s, f.u.id, f.c.id).runs[0].stopped, true);
    p.stoppedReceipt(
      f.u.id,
      f.c2.id,
      r.id,
      { provider: 'wrong', model: 'wrong', cost: 0 },
      Date.now()
    );
    assert.equal(p.runById(f.u.id, f.c.id, r.id)?.data.cost, undefined);
    p.stoppedReceipt(
      f.u.id,
      f.c.id,
      r.id,
      { provider: 'fixture', model: 'fixture', cost: NaN },
      Date.now()
    );
    const before = p.runById(f.u.id, f.c.id, r.id);
    assert.equal(before?.data.cost, null);
    p.stoppedReceipt(
      f.u.id,
      f.c.id,
      r.id,
      { provider: 'overwrite', model: 'overwrite', cost: 9 },
      Date.now()
    );
    assert.deepEqual(p.runById(f.u.id, f.c.id, r.id), before);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('focused mode permits explicit stop action, never generic retry/cancel/publish and status separates local stop from provider cancellation', () => {
  assert.equal(releaseDenial('/api/cora/executions', 'POST', { action: 'stop' }), null);
  for (const action of ['retry', 'cancel', 'publish', 'delete'])
    assert.ok(releaseDenial('/api/cora/executions', 'POST', { action }));
  assert.match(executionStatus({ state: 'unknown', error: 'USER_STOPPED' }).label, /반영 중지/);
  assert.match(
    executionStatus({ state: 'unknown', error: 'USER_STOPPED' }).next,
    /호출 예약은 유지/
  );
  assert.match(executionStatus({ state: 'unknown', error: 'anything' }).next, /응답 여부/);
});
