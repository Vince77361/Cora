import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CoraStore } from '../lib/cora/store';
import { strategyModule } from '../lib/cora/strategy';
import {
  converseStrategy,
  strategyChatModule,
  strategyChatAction,
} from '../lib/cora/strategy-chat';
import { proposeBrandReview, brandReviewModule, brandReviewAction } from '../lib/cora/brand-review';
import { workflowHistory } from '../lib/cora/workflow-history';
import type { PrepGenerator } from '../lib/cora/preparation-service';
import { stopWorkflow } from '../lib/cora/workflow-stop';

function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('stop@synthetic.test', 'synthetic-password'),
    editor = s.signup('editor@synthetic.test', 'synthetic-password'),
    other = s.signup('other@synthetic.test', 'synthetic-password'),
    c = s.clients.save(owner.id, { name: '합성 브랜드', voice: '기존 말투', accent: '#205b4a' }),
    c2 = s.clients.save(owner.id, { name: '다른 합성 브랜드', accent: '#205b4a' });
  const strategy = strategyModule(s),
    chat = strategyChatModule(s),
    brand = brandReviewModule(s);
  strategy.save(owner.id, c.id, 0, {
    answers: { audience: '', promise: '', goal: '', kpi: '', capacity: '', boundaries: '' },
    knowledge: [
      {
        id: 'facts',
        title: '확인 자료',
        text: '공개 자료를 확인하고 근거를 설명합니다.',
        url: '',
        enabled: true,
      },
    ],
    snapshots: [],
  });
  const seed = chat.start(
    owner.id,
    c.id,
    'seed',
    '사용자의 기존 규칙을 그대로 유지합니다.',
    1,
    c.version,
    0
  );
  chat.finish(
    owner.id,
    c.id,
    seed.id,
    'succeeded',
    { reply: '기존 저장 답변', questions: [], changes: [] },
    null
  );
  return { s, owner, editor, other, c, c2, strategy, chat, brand };
}
type Kind = 'chat' | 'brand_profile' | 'brand_memory';
function begin(f: ReturnType<typeof setup>, kind: Kind, key: string, generate: PrepGenerator) {
  return kind === 'chat'
    ? converseStrategy(
        f.s,
        f.owner.id,
        f.c.id,
        {
          requestKey: key,
          message: '새 제안을 검토하고 싶습니다.',
          version: 1,
          conversationVersion: f.chat.version(f.owner.id, f.c.id),
        },
        generate
      )
    : proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        {
          requestKey: key,
          kind: kind === 'brand_profile' ? 'profile' : 'memory',
          version: 1,
          brandVersion: f.c.version,
        },
        generate
      );
}
function latest(f: ReturnType<typeof setup>, kind: Kind) {
  return kind === 'chat'
    ? f.chat.state(f.owner.id, f.c.id).turns.at(-1)!
    : f.brand.list(f.owner.id, f.c.id)[0];
}
function stop(f: ReturnType<typeof setup>, kind: Kind, id: string) {
  return stopWorkflow(f.s, f.owner.id, {
    action: 'stop',
    confirm: true,
    clientId: f.c.id,
    id,
    kind,
  });
}
function delayed() {
  let resolve!: (v: Awaited<ReturnType<PrepGenerator>>) => void, reject!: (v: unknown) => void;
  let calls = 0;
  const p = new Promise<Awaited<ReturnType<PrepGenerator>>>((a, b) => {
    resolve = a;
    reject = b;
  });
  return {
    generate: async () => {
      calls++;
      return await p;
    },
    resolve,
    reject,
    calls: () => calls,
  };
}
const response = {
  text: JSON.stringify({ reply: '늦은 응답은 저장되면 안 됩니다.', questions: [], changes: [] }),
  provider: 'synthetic',
  model: 'synthetic',
  cost: 0,
};

test('stopped concept reply never persists or overwrites unknown reservation; replay and duplicate stop do not call again', async () => {
  const f = setup();
  try {
    const before = f.strategy.profile(f.owner.id, f.c.id),
      d = delayed(),
      pending = begin(f, 'chat', 'one', d.generate),
      failure = assert.rejects(pending, /RUN_STOPPED/),
      t = latest(f, 'chat'),
      count = f.s.generationCount(f.owner.id);
    assert.equal(stop(f, 'chat', t.id).reused, false);
    const state = f.chat.state(f.owner.id, f.c.id);
    assert.equal(stop(f, 'chat', t.id).reused, true);
    assert.deepEqual(f.chat.state(f.owner.id, f.c.id), state);
    d.resolve(response);
    await failure;
    assert.deepEqual(f.chat.state(f.owner.id, f.c.id), state);
    assert.deepEqual(f.strategy.profile(f.owner.id, f.c.id), before);
    assert.equal(f.s.generationCount(f.owner.id), count);
    assert.equal(d.calls(), 1);
    const replay = await begin(f, 'chat', 'one', d.generate);
    assert.equal(replay.replayed, true);
    assert.equal(d.calls(), 1);
    assert.throws(
      () =>
        strategyChatAction(f.s, f.owner.id, f.c.id, {
          action: 'chat-apply',
          turnId: t.id,
          changes: [],
        }),
      /변경안/
    );
    f.s.module('assert-call', db => {
      assert.equal(
        (
          db.prepare('SELECT state FROM strategy_calls WHERE request_key=?').get('chat:one') as {
            state: string;
          }
        ).state,
        'unknown'
      );
      return {};
    });
  } finally {
    f.s.close();
  }
});
test('both brand review kinds discard valid/malformed/provider failures after stop without changing brand or source records', async () => {
  for (const kind of ['brand_profile', 'brand_memory'] as Kind[])
    for (const mode of ['valid', 'malformed', 'error']) {
      const f = setup();
      try {
        const before = f.s.clients.get(f.owner.id, f.c.id),
          sources = f.chat.state(f.owner.id, f.c.id),
          d = delayed(),
          pending = begin(f, kind, 'brand', d.generate),
          failure = assert.rejects(pending, /RUN_STOPPED/),
          t = latest(f, kind);
        stop(f, kind, t.id);
        const stopped = f.brand.get(f.owner.id, f.c.id, t.id);
        assert.equal(stop(f, kind, t.id).reused, true);
        if (mode === 'error') d.reject(new Error('PRIVATE_PROVIDER_SECRET'));
        else
          d.resolve({
            ...response,
            text:
              mode === 'malformed'
                ? 'PRIVATE_BAD_JSON'
                : JSON.stringify({ summary: '자료 확인', questions: [], changes: [] }),
          });
        await failure;
        assert.deepEqual(f.brand.get(f.owner.id, f.c.id, t.id), stopped);
        assert.equal(stopped.result, null);
        assert.equal(stopped.errorCode, 'USER_STOPPED');
        assert.deepEqual(f.s.clients.get(f.owner.id, f.c.id), before);
        assert.deepEqual(f.chat.state(f.owner.id, f.c.id), sources);
        assert.throws(
          () =>
            brandReviewAction(f.s, f.owner.id, f.c.id, {
              action: 'brand-apply',
              reviewId: t.id,
              changes: [],
            }),
          /제안/
        );
        assert.equal((await begin(f, kind, 'brand', d.generate)).replayed, true);
        assert.equal(d.calls(), 1);
        assert.equal(f.s.generationCount(f.owner.id), 1);
        assert.doesNotMatch(JSON.stringify(stopped), /PRIVATE_/);
        f.s.module('assert-call', db => {
          assert.equal(
            (
              db
                .prepare('SELECT state FROM strategy_calls WHERE request_key=?')
                .get('review:brand') as { state: string }
            ).state,
            'unknown'
          );
          return {};
        });
      } finally {
        f.s.close();
      }
    }
});
test('chat malformed and provider failure cannot replace the explicit stop or leak raw responses', async () => {
  for (const error of [true, false]) {
    const f = setup();
    try {
      const d = delayed(),
        p = begin(f, 'chat', 'failure', d.generate),
        failure = assert.rejects(p, /RUN_STOPPED/),
        t = latest(f, 'chat');
      stop(f, 'chat', t.id);
      if (error) d.reject(new Error('PRIVATE_SECRET'));
      else d.resolve({ ...response, text: 'PRIVATE_INVALID' });
      await failure;
      const current = f.chat.state(f.owner.id, f.c.id).turns.at(-1)!;
      assert.equal(current.errorCode, 'USER_STOPPED');
      assert.equal(current.reply, null);
      assert.doesNotMatch(JSON.stringify(current), /PRIVATE_/);
    } finally {
      f.s.close();
    }
  }
});
test('stop is owner/client/kind scoped and requires explicit confirmation; editor and revoked access cannot change records', () => {
  const f = setup();
  try {
    const t = f.brand.start(f.owner.id, f.c.id, {
        requestKey: 'manual-fixture',
        kind: 'profile',
        method: 'ai',
        profileVersion: 1,
        brandVersion: f.c.version,
        sources: [],
      }),
      b = { action: 'stop', confirm: true, clientId: f.c.id, id: t.id, kind: 'brand_profile' };
    const member = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, member.id, true, member.version);
    assert.throws(() => stopWorkflow(f.s, f.editor.id, b), /OWNER_REQUIRED/);
    assert.throws(() => stopWorkflow(f.s, f.other.id, b), /NOT_FOUND/);
    assert.throws(() => stopWorkflow(f.s, f.owner.id, { ...b, clientId: f.c2.id }), /NOT_FOUND/);
    assert.throws(() => stopWorkflow(f.s, f.owner.id, { ...b, kind: 'brand_memory' }), /NOT_FOUND/);
    for (const value of [
      null,
      [],
      { ...b, confirm: false },
      { ...b, confirm: 'true' },
      { ...b, kind: 'strategy' },
      { ...b, kind: 'batch' },
      { ...b, id: '../id' },
    ])
      assert.throws(() => stopWorkflow(f.s, f.owner.id, value), /INVALID_STOP/);
    f.s.team.remove(f.owner.id, member.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => stopWorkflow(f.s, f.editor.id, b), /NOT_FOUND/);
    assert.deepEqual(f.brand.get(f.owner.id, f.c.id, t.id), t);
  } finally {
    f.s.close();
  }
});
test('completed or stale records and direct human memories cannot be stopped or rewritten', () => {
  const f = setup();
  try {
    const t = latest(f, 'chat');
    assert.throws(() => stop(f, 'chat', t.id), /CONFLICT/);
    for (const status of ['succeeded', 'stale', 'failed'] as const) {
      const r = f.brand.start(f.owner.id, f.c.id, {
        requestKey: status,
        kind: 'memory',
        method: 'ai',
        profileVersion: 1,
        brandVersion: f.c.version,
        sources: [],
      });
      const saved = f.brand.update(f.owner.id, f.c.id, {
        ...r,
        status,
        errorCode: status === 'failed' ? 'INTERRUPTED' : null,
      });
      assert.throws(() => stop(f, 'brand_memory', r.id), /CONFLICT/);
      assert.deepEqual(f.brand.get(f.owner.id, f.c.id, r.id), saved);
    }
    const manual = f.brand.start(f.owner.id, f.c.id, {
      requestKey: 'human',
      kind: 'memory',
      method: 'human',
      profileVersion: 1,
      brandVersion: f.c.version,
      sources: [],
    });
    assert.throws(() => stop(f, 'brand_memory', manual.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('completion winning the race remains intact and stop does not reclaim the generation reservation', async () => {
  const f = setup();
  try {
    await begin(f, 'chat', 'done', async () => response);
    const t = latest(f, 'chat');
    assert.throws(() => stop(f, 'chat', t.id), /CONFLICT/);
    assert.deepEqual(latest(f, 'chat'), t);
    assert.equal(f.s.generationCount(f.owner.id), 1);
  } finally {
    f.s.close();
  }
});
test('unified view offers stop only for current owner running AI chat/brand; stopped means uncertain billing and exports exclude messages', () => {
  const f = setup();
  try {
    const t = f.chat.start(
        f.owner.id,
        f.c.id,
        'running',
        'PRIVATE_MESSAGE',
        1,
        f.c.version,
        f.chat.version(f.owner.id, f.c.id)
      ),
      r = f.brand.start(f.owner.id, f.c.id, {
        requestKey: 'brand',
        kind: 'profile',
        method: 'ai',
        profileVersion: 1,
        brandVersion: f.c.version,
        sources: [],
      });
    let v = workflowHistory(f.s, f.owner.id, f.c.id);
    assert.equal(v.runs.find(x => x.id === t.id)?.canStop, true);
    assert.equal(v.runs.find(x => x.id === r.id)?.canStop, true);
    stop(f, 'chat', t.id);
    v = workflowHistory(f.s, f.owner.id, f.c.id);
    const row = v.runs.find(x => x.id === t.id)!;
    assert.equal(row.state, 'unknown');
    assert.equal(row.canStop, false);
    assert.equal(row.stopped, true);
    assert.match(row.statusLabel, /반영 중지/);
    assert.match(row.next, /호출 예약/);
    assert.doesNotMatch(JSON.stringify(v), /PRIVATE_MESSAGE/);
    const member = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, member.id, true, member.version);
    assert.equal(workflowHistory(f.s, f.editor.id, f.c.id).runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('stop survives process reopen with unchanged schema and no provider replay', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-stop-reopen-')),
    f = setup(join(dir, 'db.sqlite'));
  let reopened: CoraStore | undefined;
  try {
    const d = delayed(),
      pending = begin(f, 'chat', 'persistent', d.generate),
      failure = assert.rejects(pending, /RUN_STOPPED/),
      t = latest(f, 'chat');
    stop(f, 'chat', t.id);
    d.resolve(response);
    await failure;
    const before = f.chat.state(f.owner.id, f.c.id);
    f.s.close();
    reopened = new CoraStore(join(dir, 'db.sqlite'));
    assert.deepEqual(strategyChatModule(reopened).state(f.owner.id, f.c.id), before);
    let called = false;
    const replay = await converseStrategy(
      reopened,
      f.owner.id,
      f.c.id,
      {
        requestKey: 'persistent',
        message: '새 제안을 검토하고 싶습니다.',
        version: 1,
        conversationVersion: before.version,
      },
      async () => {
        called = true;
        return response;
      }
    );
    assert.equal(replay.replayed, true);
    assert.equal(called, false);
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
