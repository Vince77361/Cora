import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CoraStore } from '../lib/cora/store';
import { strategyModule } from '../lib/cora/strategy';
import { converseStrategy, strategyChatModule } from '../lib/cora/strategy-chat';
import { proposeBrandReview, brandReviewModule, brandReviewState } from '../lib/cora/brand-review';
import { workflowHistory } from '../lib/cora/workflow-history';
import { workflowReceiptModule } from '../lib/cora/workflow-receipt';
import { GenerationResponseError } from '../lib/cora/generation-receipt';
import { stopWorkflow } from '../lib/cora/workflow-stop';
import type { PrepGenerator } from '../lib/cora/preparation-service';

function setup(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('receipt@synthetic.test', 'synthetic-password'),
    e = s.signup('editor@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, { name: '합성', accent: '#205b4a' }),
    c2 = s.clients.save(u.id, { name: '다른 합성', accent: '#205b4a' }),
    strategy = strategyModule(s),
    chat = strategyChatModule(s),
    brand = brandReviewModule(s);
  strategy.save(u.id, c.id, 0, {
    answers: { audience: '', promise: '', goal: '', kpi: '', capacity: '', boundaries: '' },
    knowledge: [
      {
        id: 'facts',
        title: '합성 자료',
        text: '공개 자료를 확인하고 근거를 설명합니다.',
        url: '',
        enabled: true,
      },
    ],
    snapshots: [],
  });
  const seed = chat.start(
    u.id,
    c.id,
    'seed',
    '공개 자료를 확인하고 근거를 설명합니다.',
    1,
    c.version,
    0
  );
  chat.finish(
    u.id,
    c.id,
    seed.id,
    'succeeded',
    { reply: '확인했습니다.', questions: [], changes: [] },
    null
  );
  return { s, u, e, c, c2, chat, brand };
}
const response = {
  provider: 'fixture-provider',
  model: 'fixture-model',
  cost: 0,
  text: JSON.stringify({ reply: '다음 방향을 검토하세요.', questions: [], changes: [] }),
};
function begin(
  f: ReturnType<typeof setup>,
  kind: 'chat' | 'profile' | 'memory',
  key: string,
  generate: PrepGenerator
) {
  return kind === 'chat'
    ? converseStrategy(
        f.s,
        f.u.id,
        f.c.id,
        {
          message: 'PRIVATE_MESSAGE',
          requestKey: key,
          version: 1,
          conversationVersion: f.chat.version(f.u.id, f.c.id),
        },
        generate
      )
    : proposeBrandReview(
        f.s,
        f.u.id,
        f.c.id,
        {
          kind,
          requestKey: key,
          version: 1,
          brandVersion: f.c.version,
          sourceIds: [
            kind === 'profile' ? 'facts' : 'chat:' + f.chat.state(f.u.id, f.c.id).turns[0].id,
          ],
        },
        generate
      );
}
function deferred() {
  let resolve!: (v: typeof response) => void;
  const generate: PrepGenerator = () =>
    new Promise(r => {
      resolve = r;
    });
  return { generate, resolve: (v: typeof response) => resolve(v) };
}
function latest(f: ReturnType<typeof setup>, kind: 'chat' | 'profile' | 'memory') {
  return kind === 'chat'
    ? f.chat.state(f.u.id, f.c.id).turns.at(-1)!
    : f.brand.list(f.u.id, f.c.id)[0];
}
const row = (f: ReturnType<typeof setup>, id: string) =>
  workflowHistory(f.s, f.u.id, f.c.id).runs.find(r => r.id === id)!;

test('successful chat records zero cost; malformed response records cost and replay sends no new call', async () => {
  const f = setup();
  try {
    let calls = 0;
    await begin(f, 'chat', 'ok', async () => {
      calls++;
      return response;
    });
    let r = row(f, latest(f, 'chat').id);
    assert.equal(r.cost, 0);
    assert.equal(r.model, 'fixture-model');
    assert.ok(r.responseReceiptAt);
    assert.equal(r.finishedAt, null);
    await assert.rejects(
      begin(f, 'chat', 'bad', async () => {
        calls++;
        return { ...response, cost: 0.04, text: 'PRIVATE_BAD_JSON' };
      }),
      /대화 형식/
    );
    r = row(f, latest(f, 'chat').id);
    assert.equal(r.state, 'failed');
    assert.equal(r.cost, 0.04);
    assert.ok(r.responseReceiptAt);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_/);
    const before = workflowHistory(f.s, f.u.id, f.c.id);
    await begin(f, 'chat', 'bad', async () => {
      calls++;
      return response;
    });
    assert.equal(calls, 2);
    assert.deepEqual(workflowHistory(f.s, f.u.id, f.c.id), before);
  } finally {
    f.s.close();
  }
});
test('brand profile and memory failures retain adapter receipts, including JSON bridge errors', async () => {
  for (const kind of ['profile', 'memory'] as const) {
    const f = setup();
    try {
      await assert.rejects(
        begin(f, kind, kind, async () => {
          throw new GenerationResponseError({ ...response, cost: 0.02 });
        }),
        /브랜드 제안 형식/
      );
      const r = row(f, latest(f, kind).id);
      assert.equal(r.cost, 0.02);
      assert.equal(r.provider, 'fixture-provider');
      assert.ok(r.responseReceiptAt);
      assert.equal(r.state, 'failed');
      assert.equal(f.s.clients.get(f.u.id, f.c.id)?.version, f.c.version);
    } finally {
      f.s.close();
    }
  }
});
test('late chat response keeps explicit stop and conversation unchanged while recording bounded metadata once', async () => {
  const f = setup();
  try {
    const d = deferred(),
      pending = begin(f, 'chat', 'stop', d.generate),
      failed = assert.rejects(pending, /RUN_STOPPED/),
      t = latest(f, 'chat');
    stopWorkflow(f.s, f.u.id, {
      action: 'stop',
      confirm: true,
      clientId: f.c.id,
      kind: 'chat',
      id: t.id,
    });
    const before = f.chat.state(f.u.id, f.c.id);
    d.resolve({ ...response, provider: 'p'.repeat(100), model: 'm'.repeat(160), cost: Infinity });
    await failed;
    assert.deepEqual(f.chat.state(f.u.id, f.c.id), before);
    const r = row(f, t.id);
    assert.equal(r.state, 'unknown');
    assert.equal(r.stopped, true);
    assert.equal(r.provider?.length, 80);
    assert.equal(r.model?.length, 120);
    assert.equal(r.cost, null);
    const receipts = workflowReceiptModule(f.s);
    f.s.withClientAccess(f.u.id, f.c.id, owner =>
      receipts.record(owner, f.c.id, 'chat', t.id, {
        provider: 'overwrite',
        model: 'overwrite',
        cost: 9,
      })
    );
    assert.deepEqual(row(f, t.id), r);
    assert.equal(f.s.generationCount(f.u.id), 1);
  } finally {
    f.s.close();
  }
});
test('late malformed brand response adds receipt without replacing stopped result, revision or decision', async () => {
  const f = setup();
  try {
    const d = deferred(),
      pending = begin(f, 'profile', 'stop', d.generate),
      failed = assert.rejects(pending, /RUN_STOPPED/),
      t = latest(f, 'profile');
    stopWorkflow(f.s, f.u.id, {
      action: 'stop',
      confirm: true,
      clientId: f.c.id,
      kind: 'brand_profile',
      id: t.id,
    });
    const before = f.brand.get(f.u.id, f.c.id, t.id);
    d.resolve({ ...response, cost: 0.05, text: 'PRIVATE_RAW_RESPONSE' });
    await failed;
    assert.deepEqual(f.brand.get(f.u.id, f.c.id, t.id), before);
    const r = row(f, t.id);
    assert.equal(r.state, 'unknown');
    assert.equal(r.cost, 0.05);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_/);
  } finally {
    f.s.close();
  }
});
test('late expired responses keep interrupted status and no proposal application', async () => {
  for (const kind of ['chat', 'profile'] as const) {
    const f = setup();
    try {
      const d = deferred(),
        pending = begin(f, kind, 'expire', d.generate),
        failed = assert.rejects(pending),
        t = latest(f, kind);
      f.s.module('fixture-db', db => {
        db.prepare(
          'UPDATE ' +
            (kind === 'chat' ? 'strategy_chat_turns' : 'brand_reviews') +
            ' SET created=? WHERE id=?'
        ).run(new Date(Date.now() - 180001).toISOString(), t.id);
        return {};
      });
      if (kind === 'chat') f.chat.expire(f.u.id, f.c.id);
      else brandReviewState(f.s, f.u.id, f.c.id);
      const before =
        kind === 'chat' ? f.chat.state(f.u.id, f.c.id) : f.brand.get(f.u.id, f.c.id, t.id);
      d.resolve({
        ...response,
        text:
          kind === 'chat'
            ? response.text
            : JSON.stringify({ summary: '確認', questions: [], changes: [] }),
      });
      await failed;
      assert.deepEqual(
        kind === 'chat' ? f.chat.state(f.u.id, f.c.id) : f.brand.get(f.u.id, f.c.id, t.id),
        before
      );
      const r = row(f, t.id);
      assert.equal(r.state, 'unknown');
      assert.equal(r.cost, 0);
      assert.ok(r.responseReceiptAt);
    } finally {
      f.s.close();
    }
  }
});
test('plain provider errors leave metadata and charge unknown without leaking raw errors', async () => {
  const f = setup();
  try {
    await assert.rejects(
      begin(f, 'chat', 'provider-error', async () => {
        throw new Error('PRIVATE_TOKEN_ERROR');
      })
    );
    const r = row(f, latest(f, 'chat').id);
    assert.equal(r.cost, null);
    assert.equal(r.provider, null);
    assert.equal(r.responseReceiptAt, null);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_/);
  } finally {
    f.s.close();
  }
});
test('receipts cannot attach to another client or direct human memory and shared editor cannot read private costs', async () => {
  const f = setup();
  try {
    await begin(f, 'chat', 'ok', async () => response);
    const t = latest(f, 'chat'),
      receipts = workflowReceiptModule(f.s),
      manual = f.brand.start(f.u.id, f.c.id, {
        requestKey: 'manual',
        kind: 'memory',
        method: 'human',
        profileVersion: 1,
        brandVersion: 1,
        sources: [],
      });
    receipts.record(f.u.id, f.c2.id, 'chat', t.id, { ...response, cost: 1 });
    receipts.record(f.e.id, f.c.id, 'chat', t.id, { ...response, cost: 1 });
    receipts.record(f.u.id, f.c.id, 'brand_memory', manual.id, response);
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
test('receipt survives cold reopen; legacy history reads never create receipt tables or write records', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-workflow-receipt-')),
    file = join(dir, 'db.sqlite'),
    f = setup(file);
  let reopened: CoraStore | undefined;
  try {
    const db = f.s.module('fixture-db', d => d),
      tables = db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(),
      writes = (db.prepare('SELECT total_changes() n').get() as { n: number }).n;
    workflowHistory(f.s, f.u.id, f.c.id);
    assert.deepEqual(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all(), tables);
    assert.equal((db.prepare('SELECT total_changes() n').get() as { n: number }).n, writes);
    await begin(f, 'chat', 'saved', async () => response);
    const before = workflowHistory(f.s, f.u.id, f.c.id);
    f.s.close();
    reopened = new CoraStore(file);
    assert.deepEqual(workflowHistory(reopened, f.u.id, f.c.id), before);
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
