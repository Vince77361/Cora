import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CoraStore } from '../lib/cora/store';
import { strategyModule, proposeStrategy } from '../lib/cora/strategy';
import { emptyStrategy } from '../lib/cora/strategy-model';
import { workflowHistory } from '../lib/cora/workflow-history';
import { workflowReceiptModule } from '../lib/cora/workflow-receipt';
import { GenerationResponseError } from '../lib/cora/generation-receipt';

const proposal = {
  summary: '확인된 자료로 설명한다.',
  series: [
    {
      title: '근거를 어떻게 확인할까?',
      format: 'carousel',
      reason: '관찰 방법을 설명한다.',
      sourceIds: ['facts'],
      observe: '질문과 저장',
    },
  ],
  questions: [],
};
const response = {
  provider: 'synthetic-adapter',
  model: 'synthetic-model',
  cost: 0,
  text: JSON.stringify(proposal),
};
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('direction@synthetic.test', 'synthetic-password'),
    e = s.signup('editor@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성', accent: '#205b4a' }),
    c2 = s.clients.save(u.id, { name: '다른 합성', accent: '#205b4a' }),
    m = strategyModule(s);
  m.save(u.id, c.id, 0, {
    ...emptyStrategy(),
    knowledge: [
      {
        id: 'facts',
        title: 'PRIVATE_TITLE',
        text: '확인된 관찰 자료를 설명합니다.',
        url: '',
        enabled: true,
      },
    ],
  });
  return { s, u, e, c, c2, m };
}
function row(f: ReturnType<typeof fixture>) {
  return workflowHistory(f.s, f.u.id, f.c.id, { kind: 'strategy' }).runs[0];
}
test('account direction success preserves zero receipt and replay cannot call or overwrite it', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const generate = async () => {
      calls++;
      return response;
    };
    await proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'success' }, generate);
    const before = row(f);
    assert.equal(before.cost, 0);
    assert.equal(before.provider, response.provider);
    assert.ok(before.responseReceiptAt);
    assert.equal(before.finishedAt, null);
    assert.equal(before.state, 'succeeded');
    assert.doesNotMatch(JSON.stringify(before), /PRIVATE_/);
    await assert.rejects(
      proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'success' }, generate),
      /이미 실행/
    );
    assert.equal(calls, 1);
    assert.deepEqual(row(f), before);
    assert.equal(f.s.generationCount(f.u.id), 1);
  } finally {
    f.s.close();
  }
});
test('JSON and source-validation failures preserve cost without saving direction proposals', async () => {
  for (const text of [
    'PRIVATE_BAD_JSON',
    JSON.stringify({ ...proposal, series: [{ ...proposal.series[0], sourceIds: ['invented'] }] }),
  ]) {
    const f = fixture();
    try {
      await assert.rejects(
        proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'invalid' }, async () => ({
          ...response,
          cost: 0.03,
          text,
        }))
      );
      assert.equal(row(f).cost, 0.03);
      assert.equal(row(f).state, 'failed');
      assert.equal(f.m.proposal(f.u.id, f.c.id, 1), null);
      assert.doesNotMatch(JSON.stringify(row(f)), /PRIVATE_|invented/);
    } finally {
      f.s.close();
    }
  }
});
test('bridge response errors retain bounded metadata; plain errors leave receipt unknown', async () => {
  for (const bridge of [true, false]) {
    const f = fixture();
    try {
      await assert.rejects(
        proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'provider' }, async () => {
          throw bridge
            ? new GenerationResponseError({
                provider: 'p'.repeat(100),
                model: 'm'.repeat(160),
                cost: Infinity,
              })
            : new Error('PRIVATE_PROVIDER_PAYLOAD');
        })
      );
      const r = row(f);
      assert.equal(r.state, 'failed');
      assert.equal(r.cost, null);
      assert.equal(r.responseReceiptAt !== null, bridge);
      assert.equal(r.provider?.length, bridge ? 80 : undefined);
      assert.equal(r.model?.length, bridge ? 120 : undefined);
      assert.doesNotMatch(JSON.stringify(r), /PRIVATE_/);
    } finally {
      f.s.close();
    }
  }
});
test('late result after profile change cannot overwrite existing proposal but retains response metadata', async () => {
  const f = fixture();
  try {
    await proposeStrategy(
      f.s,
      f.u.id,
      f.c.id,
      { version: 1, requestKey: 'first' },
      async () => response
    );
    const old = f.m.proposal(f.u.id, f.c.id, 1);
    await assert.rejects(
      proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'late' }, async () => {
        f.m.save(f.u.id, f.c.id, 1, f.m.profile(f.u.id, f.c.id).draft);
        return { ...response, cost: 0.07 };
      }),
      /STALE_CONTEXT/
    );
    assert.deepEqual(f.m.proposal(f.u.id, f.c.id, 1), old);
    assert.equal(f.m.proposal(f.u.id, f.c.id, 2), null);
    const r = workflowHistory(f.s, f.u.id, f.c.id, { kind: 'strategy', state: 'failed' }).runs[0];
    assert.equal(r.cost, 0.07);
    assert.ok(r.responseReceiptAt);
    assert.equal(f.s.generationCount(f.u.id), 2);
  } finally {
    f.s.close();
  }
});
test('receipt scope excludes unbacked reservations and private directions remain hidden from editors', async () => {
  const f = fixture();
  try {
    await proposeStrategy(
      f.s,
      f.u.id,
      f.c.id,
      { version: 1, requestKey: 'real' },
      async () => response
    );
    const r = row(f),
      receipt = workflowReceiptModule(f.s);
    receipt.record(f.u.id, f.c2.id, 'strategy', r.id!, { ...response, cost: 9 });
    receipt.record(f.e.id, f.c.id, 'strategy', r.id!, { ...response, cost: 9 });
    receipt.record(f.u.id, f.c.id, 'strategy', 'strategy-01', response);
    f.m.reserve(f.u.id, f.c.id, 'unbacked');
    receipt.record(f.u.id, f.c.id, 'strategy', f.m.callId(f.u.id, f.c.id, 'unbacked'), response);
    receipt.record(f.u.id, f.c.id, 'strategy', r.id!, { ...response, cost: 9 });
    assert.equal(row(f).cost, 0);
    f.s.module('fixture-db', db => {
      assert.equal(
        (db.prepare('SELECT count(*) n FROM workflow_response_receipts').get() as { n: number }).n,
        1
      );
      return {};
    });
    const invitation = f.s.team.invite(f.u.id, f.e.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.e.id, invitation.id, true, invitation.version);
    assert.equal(workflowHistory(f.s, f.e.id, f.c.id).runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('direction receipt survives cold reopen and history reads do not migrate old databases', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-direction-receipt-')),
    file = join(dir, 'studio.sqlite'),
    f = fixture(file);
  let reopened: CoraStore | undefined;
  try {
    const db = f.s.module('fixture-db', d => d),
      schema = db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
      changes = (db.prepare('SELECT total_changes() n').get() as { n: number }).n;
    workflowHistory(f.s, f.u.id, f.c.id);
    assert.deepEqual(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(), schema);
    assert.equal((db.prepare('SELECT total_changes() n').get() as { n: number }).n, changes);
    await proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'saved' }, async () => ({
      ...response,
      cost: null,
    }));
    const before = row(f);
    f.s.close();
    reopened = new CoraStore(file);
    assert.deepEqual(
      workflowHistory(reopened, f.u.id, f.c.id, { kind: 'strategy' }).runs[0],
      before
    );
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
