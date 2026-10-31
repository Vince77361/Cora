import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTaskEnvelope } from '../lib/cora/platform/rita-contract';
// Synthetic envelopes only; no Rita runtime, no network.
const ok = () =>
  ({
    schemaVersion: 'cora.agent-task/1',
    taskId: 'task-0001-abcd',
    agent: 'card',
    status: 'succeeded',
    createdAt: '2026-09-30T01:00:00Z',
    updatedAt: '2026-09-30T01:00:05Z',
    input: {
      brand: '합성 책방',
      instruction: '카드뉴스 만들기',
      refs: [{ kind: 'note', ref: 'k1' }],
    },
    output: { kind: 'project', ref: 'p-1', summary: '8장' },
    cost: { credits: 10, feature: 'card_ai', ledgerEntryId: 'l-1', provider: 'llmgw', model: null },
    provenance: {
      origin: 'llmgw',
      sources: [{ kind: 'url', ref: 'https://example.com/a', fetchedAt: '2026-09-30T00:59:00Z' }],
      humanEdited: false,
    },
    approval: { required: false, state: 'not_required' },
  }) as Record<string, any>;
const errors = (mut: (o: Record<string, any>) => void) => {
  const o = ok();
  mut(o);
  const r = validateTaskEnvelope(o);
  return r.ok ? '' : r.errors.join('\n');
};

test('existing valid envelopes still pass', () => {
  assert.equal(validateTaskEnvelope(ok()).ok, true);
  assert.equal(
    validateTaskEnvelope({
      ...ok(),
      agent: 'publish-sim',
      status: 'needs_approval',
      output: null,
      provenance: { origin: 'simulated', sources: [], humanEdited: true },
      approval: { required: true, state: 'pending' },
    }).ok,
    true
  );
  assert.equal(
    validateTaskEnvelope({
      ...ok(),
      status: 'failed',
      output: null,
      error: { code: 'AI_OUTPUT_FORMAT', message: '형식 오류' },
    }).ok,
    true
  );
  assert.equal(
    validateTaskEnvelope({
      ...ok(),
      status: 'cancelled',
      output: null,
      error: { code: 'USER_STOPPED', message: '사용자 중지' },
    }).ok,
    true
  );
});

test('cancelled, failed, queued or running tasks cannot carry an output to apply', () => {
  for (const status of ['cancelled', 'queued', 'running'])
    assert.match(
      errors(o => {
        o.status = status;
      }),
      /\$\.output/
    );
  assert.match(
    errors(o => {
      o.status = 'failed';
      o.error = { code: 'X', message: 'y' };
    }),
    /\$\.output/
  );
});

test('an error cannot ride on a successful or pending task', () => {
  assert.match(
    errors(o => {
      o.error = { code: 'AI_OUTPUT_FORMAT', message: '형식 오류' };
    }),
    /\$\.error/
  );
  assert.match(
    errors(o => {
      o.status = 'queued';
      o.output = null;
      o.error = { code: 'X', message: 'y' };
    }),
    /\$\.error/
  );
});

test('needs_approval requires a pending required approval', () => {
  assert.match(
    errors(o => {
      o.status = 'needs_approval';
    }),
    /\$\.approval/
  );
  assert.match(
    errors(o => {
      o.status = 'needs_approval';
      o.approval = {
        required: true,
        state: 'approved',
        approver: 'owner',
        decidedAt: '2026-09-30T01:00:03Z',
      };
    }),
    /\$\.approval/
  );
});

test('a simulated result is never presented as a real agent result', () => {
  for (const agent of ['card', 'blog', 'script', 'video', 'diagnose'])
    assert.match(
      errors(o => {
        o.agent = agent;
        o.provenance.origin = 'simulated';
      }),
      /simulated/
    );
});

test('a successful diagnosis needs at least one recorded source', () => {
  assert.match(
    errors(o => {
      o.agent = 'diagnose';
      o.provenance.sources = [];
    }),
    /\$\.provenance\.sources/
  );
  assert.equal(validateTaskEnvelope({ ...ok(), agent: 'diagnose' }).ok, true);
});

test('decision and fetch times stay inside the task timeline; duplicate sources are rejected', () => {
  assert.match(
    errors(o => {
      o.status = 'succeeded';
      o.approval = {
        required: true,
        state: 'approved',
        approver: 'owner',
        decidedAt: '2026-09-30T00:00:00Z',
      };
    }),
    /decidedAt/
  );
  assert.match(
    errors(o => {
      o.approval = {
        required: true,
        state: 'approved',
        approver: 'owner',
        decidedAt: '2026-09-30T02:00:00Z',
      };
    }),
    /decidedAt/
  );
  assert.match(
    errors(o => {
      o.provenance.sources[0].fetchedAt = '2026-09-30T03:00:00Z';
    }),
    /fetchedAt/
  );
  assert.match(
    errors(o => {
      o.provenance.sources.push({ ...o.provenance.sources[0] });
    }),
    /중복/
  );
});

test('run adapter: unknown credits refuse the envelope; stopped/expired/failed runs never hand over output or raw errors', async () => {
  const { taskEnvelopeFromRun } = await import('../lib/cora/platform/rita-adapter');
  const base = {
    taskId: 'run-0001-abcd',
    agent: 'card' as const,
    method: 'ai' as const,
    state: 'succeeded' as const,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:09Z',
    brand: '합성 책방',
    instruction: '카드 4장',
    refs: [{ kind: 'note', ref: 'k1' }],
    output: { kind: 'project', ref: 'p-1', summary: '4장' },
    credits: 3,
    feature: 'card_ai',
    ledgerEntryId: 'l-1',
    provider: 'deepseek',
    model: 'deepseek-flash',
    sources: [{ kind: 'note' as const, ref: 'k1' }],
    humanEdited: false,
    approval: { required: false, state: 'not_required' as const },
  };
  const ok = taskEnvelopeFromRun(base);
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.envelope.status, 'succeeded');
    assert.equal(ok.envelope.provenance.origin, 'llmgw');
  }
  assert.deepEqual(taskEnvelopeFromRun({ ...base, credits: null }), {
    ok: false,
    reason: 'CREDITS_UNKNOWN',
  });
  for (const [state, status, code] of [
    ['stopped', 'cancelled', 'USER_STOPPED'],
    ['expired', 'failed', 'RUN_EXPIRED'],
    ['failed', 'failed', 'AI_FAILED'],
  ] as const) {
    const r = taskEnvelopeFromRun({
      ...base,
      state,
      errorCode: 'PRIVATE_PROVIDER_ERROR synthetic-secret',
    });
    assert.ok(r.ok, JSON.stringify(r));
    if (r.ok) {
      assert.equal(r.envelope.status, status);
      assert.equal(r.envelope.output, null);
      assert.equal(r.envelope.error?.code, code);
      assert.ok(!JSON.stringify(r.envelope).includes('synthetic-secret'));
    }
  }
  const human = taskEnvelopeFromRun({ ...base, method: 'human' });
  assert.ok(human.ok && human.envelope.provenance.origin === 'human');
  const diag = taskEnvelopeFromRun({ ...base, agent: 'diagnose', sources: [] });
  assert.equal(diag.ok, false);
  if (!diag.ok) assert.equal(diag.reason, 'CONTRACT_INVALID');
  const pending = taskEnvelopeFromRun({
    ...base,
    state: 'needs_approval',
    approval: { required: true, state: 'pending' },
  });
  assert.ok(pending.ok);
});
