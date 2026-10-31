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

test('batch response format failure keeps provider receipt and repeated request never invokes again', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const generate: PrepGenerator = async () => {
      calls++;
      return {
        text: 'PRIVATE_BAD_JSON',
        provider: 'fixture-provider',
        model: 'fixture-model',
        cost: 0.04,
      };
    };
    await assert.rejects(
      prepareBatch(f.s, f.u.id, f.c.id, 'bad-json', { generate }, false, {
        id: f.selected.id,
        version: 2,
      }),
      /AI_OUTPUT_FORMAT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0],
      v = executionHistory(f.s, f.u.id, f.c.id, { id: r.id }).runs[0];
    assert.equal(r.state, 'failed');
    assert.equal(v.cost, 0.04);
    assert.equal(v.provider, 'fixture-provider');
    assert.ok(v.responseReceiptAt);
    assert.equal(v.receiptAt, null);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_BAD_JSON/);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.callCount(f.u.id, f.c.id, Date.now()), 1);
    const again = await prepareBatch(f.s, f.u.id, f.c.id, 'bad-json', { generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    assert.equal(again.reused, true);
    assert.equal(again.run?.id, r.id);
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('proposal response rejected before save keeps zero cost as reported zero, not missing', async () => {
  const f = fixture();
  try {
    const before = campaignState(f.s, f.u.id, f.c.id);
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        { requestKey: 'bad-plan', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        async () => ({
          text: 'PRIVATE_PLAN_BAD_JSON',
          provider: 'fixture',
          model: 'fixture',
          cost: 0,
        })
      ),
      /AI_OUTPUT_FORMAT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0];
    assert.equal(r.state, 'failed');
    assert.equal(r.data.cost, 0);
    assert.ok(r.data.responseReceiptAt);
    assert.deepEqual(campaignState(f.s, f.u.id, f.c.id).entries, before.entries);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_PLAN_BAD_JSON/);
  } finally {
    f.s.close();
  }
});
test('failed partial revision records receipt without modifying content, approval or brand memory', async () => {
  const f = fixture();
  try {
    await prepareBatch(f.s, f.u.id, f.c.id, 'original', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const item = f.p.items(f.u.id, f.c.id)[0],
      before = f.s.get(f.u.id, item.projectId!)!,
      memory = f.p.memory(f.u.id, f.c.id);
    await assert.rejects(
      revisePrepared(
        f.s,
        f.u.id,
        f.c.id,
        {
          itemId: item.id,
          version: 1,
          target: 'caption',
          scope: 'brand',
          note: '검토한 문장만 수정',
          requestKey: 'bad-revision',
        },
        {
          generate: async () => ({
            text: 'PRIVATE_REVISION_BAD_JSON',
            provider: 'fixture',
            model: 'fixture',
            cost: 0.05,
          }),
        }
      ),
      /AI_OUTPUT_FORMAT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0];
    assert.equal(r.kind, 'revision');
    assert.equal(r.state, 'failed');
    assert.equal(r.data.cost, 0.05);
    assert.ok(r.data.responseReceiptAt);
    assert.deepEqual(f.s.get(f.u.id, item.projectId!), before);
    assert.deepEqual(f.p.memory(f.u.id, f.c.id), memory);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_REVISION_BAD_JSON/);
  } finally {
    f.s.close();
  }
});
test('valid response rejected by current settings records receipt while preserving existing brand and results', async () => {
  const f = fixture();
  try {
    await assert.rejects(
      prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'changed',
        {
          generate: async () => {
            const p = f.p.profile(f.u.id, f.c.id);
            f.p.saveProfile(f.u.id, f.c.id, { ...p.settings, count: 2 }, p.version, Date.now());
            return { ...(await f.generate()), cost: 0.06 };
          },
        },
        false,
        { id: f.selected.id, version: 2 }
      ),
      /STALE_CONTEXT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0];
    assert.equal(r.error, 'STALE_CONTEXT');
    assert.equal(r.data.cost, 0.06);
    assert.ok(r.data.responseReceiptAt);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.profile(f.u.id, f.c.id).settings.count, 2);
  } finally {
    f.s.close();
  }
});
test('expired request preserves original unknown state and finish time, keeps late receipt once and never applies response', async () => {
  const f = fixture();
  try {
    let resolve!: (v: Awaited<ReturnType<PrepGenerator>>) => void,
      clock = Date.now() - 20 * 60000;
    const pending = prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'expired',
        { now: () => clock, generate: () => new Promise(r => (resolve = r)) },
        false,
        { id: f.selected.id, version: 2 }
      ),
      failure = assert.rejects(pending, /RUN_EXPIRED/),
      run = f.p.runs(f.u.id, f.c.id)[0];
    clock = Date.now();
    f.p.expire(f.u.id, f.c.id, clock);
    const unknown = f.p.runById(f.u.id, f.c.id, run.id)!;
    resolve({ ...(await f.generate()), cost: 0.07 });
    await failure;
    const after = f.p.runById(f.u.id, f.c.id, run.id)!;
    assert.equal(after.state, 'unknown');
    assert.equal(after.error, unknown.error);
    assert.equal(after.finishedAt, unknown.finishedAt);
    assert.equal(after.data.cost, 0.07);
    assert.ok(after.data.responseReceiptAt);
    assert.equal(after.data.stoppedReceiptAt, undefined);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
    f.p.failWithReceipt(
      f.u.id,
      f.c.id,
      run.id,
      'overwrite',
      { provider: 'other', model: 'other', cost: 9 },
      clock + 1
    );
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, run.id), after);
    assert.equal(f.p.callCount(f.u.id, f.c.id, clock), 1);
  } finally {
    f.s.close();
  }
});
test('provider exception without returned receipt leaves charge unknown and never stores private error in visible history', async () => {
  const f = fixture();
  try {
    let calls = 0;
    await assert.rejects(
      prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'provider-error',
        {
          generate: async () => {
            calls++;
            throw new Error('PRIVATE_PROVIDER_ERROR');
          },
        },
        false,
        { id: f.selected.id, version: 2 }
      ),
      /PRIVATE_PROVIDER_ERROR/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0],
      v = executionHistory(f.s, f.u.id, f.c.id, { id: r.id }).runs[0];
    assert.equal(v.cost, null);
    assert.equal(v.responseReceiptAt, null);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_PROVIDER_ERROR/);
    assert.equal(calls, 1);
    assert.match(executionHistory(f.s, f.u.id, f.c.id).notice, /청구 확정/);
  } finally {
    f.s.close();
  }
});
test('receipt completion is scoped, bounded and ignores successful or previously failed records', () => {
  const f = fixture();
  try {
    const r = f.p.reserve(f.u.id, f.c.id, 'bounds', 'batch', {}, Date.now()),
      receipt = { provider: 'p'.repeat(100), model: 'm'.repeat(160), cost: Infinity },
      before = f.p.runById(f.u.id, f.c.id, r.id);
    f.p.failWithReceipt(f.u.id, f.c2.id, r.id, 'x', receipt, Date.now());
    f.p.failWithReceipt(f.other.id, f.c.id, r.id, 'x', receipt, Date.now());
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), before);
    f.s.withClientAccess(f.u.id, f.c.id, owner =>
      f.p.failWithReceipt(owner, f.c.id, r.id, 'AI_OUTPUT_FORMAT', receipt, Date.now())
    );
    const failed = f.p.runById(f.u.id, f.c.id, r.id)!;
    assert.equal((failed.data.provider as string).length, 80);
    assert.equal((failed.data.model as string).length, 120);
    assert.equal(failed.data.cost, null);
    f.p.failWithReceipt(
      f.u.id,
      f.c.id,
      r.id,
      'overwrite',
      { provider: 'other', model: 'other', cost: 9 },
      Date.now()
    );
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, r.id), failed);
    const success = f.p.reserve(f.u.id, f.c.id, 'success', 'batch', {}, Date.now());
    f.p.finish(f.u.id, success.id, 'succeeded', '', { cost: 0.1 }, Date.now());
    const done = f.p.runById(f.u.id, f.c.id, success.id);
    f.p.failWithReceipt(f.u.id, f.c.id, success.id, 'x', receipt, Date.now());
    assert.deepEqual(f.p.runById(f.u.id, f.c.id, success.id), done);
  } finally {
    f.s.close();
  }
});
test('failed receipt survives disk restart with no new call or customer data overwrite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-receipt-cold-')),
    database = join(dir, 'test.sqlite'),
    f = fixture(database);
  let closed = false;
  try {
    await assert.rejects(
      prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'persist',
        {
          generate: async () => ({
            text: 'PRIVATE_COLD_BAD_JSON',
            provider: 'fixture',
            model: 'fixture',
            cost: null,
          }),
        },
        false,
        { id: f.selected.id, version: 2 }
      ),
      /AI_OUTPUT_FORMAT/
    );
    const run = f.p.runs(f.u.id, f.c.id)[0];
    f.s.close();
    closed = true;
    const s = new CoraStore(database);
    try {
      const { p } = preparationModules(s),
        v = executionHistory(s, f.u.id, f.c.id, { id: run.id }).runs[0];
      assert.equal(v.cost, null);
      assert.ok(v.responseReceiptAt);
      assert.equal(v.state, 'failed');
      assert.equal(p.items(f.u.id, f.c.id).length, 0);
      assert.equal(p.callCount(f.u.id, f.c.id, Date.now()), 1);
      assert.doesNotMatch(JSON.stringify(v), /PRIVATE_COLD_BAD_JSON/);
    } finally {
      s.close();
    }
  } finally {
    if (!closed) f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
