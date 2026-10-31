import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState, proposeStrategy } from '../lib/cora/strategy';
import {
  converseStrategy,
  strategyChatAction,
  strategyChatState,
  strategyChatModule,
} from '../lib/cora/strategy-chat';
import {
  validateChatReply,
  selectedChatChanges,
  validateChatLocal,
} from '../lib/cora/strategy-chat-model';
import { emptyStrategy, blankAnswers, type AccountSnapshot } from '../lib/cora/strategy-model';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
import { releaseDenial } from '../lib/cora/release';
const brand = {
  name: '합성 교육 브랜드',
  audience: '실무자',
  goal: '유용한 설명',
  voice: '간결',
  visualRules: '여백',
  pillars: '근거',
  avoid: '성장 보장',
  accent: '#205b4a',
};
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@chat.test', 'synthetic-password'),
    editor = s.signup('editor@chat.test', 'synthetic-password'),
    other = s.signup('other@chat.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  return { s, owner, editor, other, c };
}
const reply = {
  reply: '홍보보다 독자 질문을 해결하는 방향을 먼저 정해 봅시다.',
  questions: ['촬영이 가능한가요?'],
  changes: [
    {
      key: 'goal' as const,
      value: '저장과 반복 질문을 얻고 Cora에 대한 사용 피드백을 받는다.',
      reason: '즉시 판매보다 도움과 관심을 먼저 검수한다.',
    },
    {
      key: 'capacity' as const,
      value: '확인된 자료로 캐러셀을 만든다.',
      reason: '촬영이 없는 실행 여건에 맞춘다.',
    },
  ],
};
const gen = async () => ({
  text: JSON.stringify(reply),
  provider: 'fixture',
  model: 'fixture',
  cost: null,
});
const send = (
  f: ReturnType<typeof setup>,
  requestKey = 'one',
  generate = gen,
  version = 0,
  conversationVersion = 0
) =>
  converseStrategy(
    f.s,
    f.owner.id,
    f.c.id,
    {
      requestKey,
      message: '도구 광고만 하기 싫고 독자의 문제를 해결하고 싶어.',
      version,
      conversationVersion,
    },
    generate
  );
const complete = () => ({
  ...emptyStrategy(),
  answers: Object.fromEntries(
    Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
  ) as typeof blankAnswers,
  knowledge: [
    {
      id: 'facts',
      title: '합성 사실',
      text: '실제로 확인한 테스트 원문입니다.',
      url: '',
      enabled: true,
    },
  ],
});
test('new account without source, metrics or saved answers can converse without mutating a profile or confirming a brief', async () => {
  const f = setup();
  try {
    await send(f);
    const chat = strategyChatState(f.s, f.owner.id, f.c.id);
    assert.equal(chat.version, 2);
    assert.equal(chat.turns[0].status, 'succeeded');
    assert.equal(chat.turns[0].reply?.changes.length, 2);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).briefs.length, 0);
    assert.equal(f.s.generationCount(f.owner.id), 1);
  } finally {
    f.s.close();
  }
});
test('human selects and edits only offered answer fields; selected apply is atomic, idempotent and never changes confirmed facts/brief', async () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft: complete() });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'confirm',
      version: 1,
      brandVersion: f.c.version,
    });
    const before = strategyState(f.s, f.owner.id, f.c.id),
      result = await send(f, 'select', gen, 1);
    const t = result.turn!;
    const input = {
      action: 'chat-apply',
      turnId: t.id,
      revision: t.revision,
      version: 1,
      changes: [{ key: 'goal', value: '사람이 직접 고친 목표' }],
    };
    const applied = strategyChatAction(f.s, f.owner.id, f.c.id, input);
    assert.equal(applied.turn.appliedVersion, 2);
    const state = strategyState(f.s, f.owner.id, f.c.id);
    assert.equal(state.profile.draft.answers.goal, '사람이 직접 고친 목표');
    assert.equal(state.profile.draft.answers.capacity, before.profile.draft.answers.capacity);
    assert.deepEqual(state.profile.draft.knowledge, before.profile.draft.knowledge);
    assert.deepEqual(state.briefs, before.briefs);
    assert.equal(strategyChatAction(f.s, f.owner.id, f.c.id, input).replayed, true);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 2);
    assert.throws(
      () =>
        strategyChatAction(f.s, f.owner.id, f.c.id, {
          ...input,
          changes: [{ key: 'goal', value: '다른 재적용' }],
        }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('AI can ask questions without changes; invalid actions, duplicate keys, unsupported source mutation and invented fields fail closed', () => {
  assert.deepEqual(validateChatReply({ ...reply, changes: [] }).changes, []);
  assert.throws(
    () =>
      validateChatReply({
        ...reply,
        changes: [{ key: 'knowledge', value: 'invented', reason: 'wrong' }],
      }),
    /지원하지/
  );
  assert.throws(
    () => validateChatReply({ ...reply, changes: [reply.changes[0], reply.changes[0]] }),
    /중복/
  );
  assert.throws(() => validateChatReply({ ...reply, publish: true }), /지원하지/);
  assert.throws(
    () => selectedChatChanges([{ key: 'audience', value: 'not offered' }], reply),
    /제안하지/
  );
  assert.throws(
    () => selectedChatChanges([{ key: 'goal', value: 'x', enabled: true }], reply),
    /지원하지/
  );
  assert.throws(() => selectedChatChanges([], reply), /선택/);
});
test('private dialogue and exports are owner/client scoped, shared editor/foreign/revoked users cannot read or apply', async () => {
  const f = setup();
  try {
    const t = (await send(f)).turn!;
    const m = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.throws(() => strategyChatState(f.s, f.editor.id, f.c.id), /소유자/);
    assert.throws(
      () =>
        strategyChatAction(f.s, f.editor.id, f.c.id, {
          action: 'chat-dismiss',
          turnId: t.id,
          revision: t.revision,
        }),
      /소유자/
    );
    assert.throws(() => strategyChatState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    const otherClient = f.s.clients.save(f.owner.id, { ...brand, name: '다른 고객사' });
    assert.equal(strategyChatState(f.s, f.owner.id, otherClient.id).turns.length, 0);
    assert.throws(
      () =>
        strategyChatAction(f.s, f.owner.id, otherClient.id, {
          action: 'chat-dismiss',
          turnId: t.id,
          revision: t.revision,
        }),
      /NOT_FOUND/
    );
    f.s.team.remove(f.owner.id, m.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => strategyChatState(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('same request replay returns stored success/failure without another AI call; different input cannot reuse its key', async () => {
  const f = setup();
  try {
    let count = 0;
    const g = async () => {
      count++;
      return gen();
    };
    await send(f, 'replay', g);
    assert.equal((await send(f, 'replay', g)).replayed, true);
    assert.equal(count, 1);
    await assert.rejects(
      converseStrategy(
        f.s,
        f.owner.id,
        f.c.id,
        { requestKey: 'replay', message: '다른 내용', version: 0, conversationVersion: 2 },
        g
      ),
      /다른 대화/
    );
    await assert.rejects(
      send(
        f,
        'failed',
        async () => {
          count++;
          throw new Error('SECRET_PRIVATE_PROVIDER_ERROR');
        },
        0,
        2
      ),
      /입력은 대화 기록/
    );
    const failed = strategyChatState(f.s, f.owner.id, f.c.id).turns[1];
    assert.equal(failed.errorCode, 'AI_FAILED');
    assert.ok(!JSON.stringify(failed).includes('SECRET'));
    await send(f, 'failed', g, 0, 4);
    assert.equal(count, 2);
  } finally {
    f.s.close();
  }
});
test('failed or malformed AI keeps the user message and cannot mutate configuration; no automatic retry', async () => {
  const f = setup();
  try {
    let calls = 0;
    await assert.rejects(
      send(f, 'invalid', async () => {
        calls++;
        return { text: 'invalid json', provider: 'fixture', model: 'fixture', cost: null };
      }),
      /형식/
    );
    const chat = strategyChatState(f.s, f.owner.id, f.c.id);
    assert.equal(calls, 1);
    assert.equal(chat.turns[0].status, 'failed');
    assert.match(chat.turns[0].message, /독자의/);
    assert.equal(chat.turns[0].reply, null);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
  } finally {
    f.s.close();
  }
});
test('profile or brand changes during AI discard stale output but preserve its input', async () => {
  for (const brandChange of [false, true]) {
    const f = setup();
    try {
      await assert.rejects(
        send(f, 'stale', async () => {
          if (brandChange)
            f.s.clients.save(f.owner.id, { ...brand, voice: '새로운 말투' }, f.c.id, f.c.version);
          else
            strategyAction(f.s, f.owner.id, f.c.id, {
              action: 'save',
              version: 0,
              draft: complete(),
            });
          return gen();
        }),
        /STALE_CONTEXT/
      );
      const chat = strategyChatState(f.s, f.owner.id, f.c.id);
      assert.equal(chat.turns[0].status, 'stale');
      assert.equal(chat.turns[0].reply, null);
    } finally {
      f.s.close();
    }
  }
});
test('profile/turn concurrency and old-brand apply cannot overwrite newer work; declining leaves profile unchanged', async () => {
  const f = setup();
  try {
    const t = (await send(f)).turn!;
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft: complete() });
    const input = {
      action: 'chat-apply',
      turnId: t.id,
      revision: t.revision,
      version: 1,
      changes: [{ key: 'goal', value: '새 목표' }],
    };
    assert.throws(() => strategyChatAction(f.s, f.owner.id, f.c.id, input), /CONFLICT/);
    strategyChatAction(f.s, f.owner.id, f.c.id, {
      action: 'chat-dismiss',
      turnId: t.id,
      revision: t.revision,
    });
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 1);
    assert.throws(() => strategyChatAction(f.s, f.owner.id, f.c.id, input), /CONFLICT/);
    await assert.rejects(send(f, 'stale-thread', gen, 1, 0), /CONFLICT/);
    assert.equal(f.s.generationCount(f.owner.id), 1);
  } finally {
    f.s.close();
  }
});
test('chat/series share running-call and daily generation limits before network; concurrent duplicate cannot start a second provider request', async () => {
  const f = setup();
  try {
    let resolve: () => void = () => {};
    const wait = new Promise<void>(r => (resolve = r));
    const first = send(f, 'running', async () => {
      await wait;
      return gen();
    });
    await new Promise(r => setTimeout(r, 0));
    const current = strategyChatState(f.s, f.owner.id, f.c.id);
    assert.equal((await send(f, 'running')).turn?.status, 'running');
    await assert.rejects(send(f, 'parallel', gen, 0, current.version), /진행 중/);
    resolve();
    await first;
    for (let i = 1; i < 10; i++)
      await send(f, 'limit' + i, gen, 0, strategyChatState(f.s, f.owner.id, f.c.id).version);
    let called = false;
    await assert.rejects(
      send(
        f,
        'excess',
        async () => {
          called = true;
          return gen();
        },
        0,
        strategyChatState(f.s, f.owner.id, f.c.id).version
      ),
      /하루 호출/
    );
    assert.equal(called, false);
    assert.equal(f.s.generationCount(f.owner.id), 10);
  } finally {
    f.s.close();
  }
});
test('prompt carries selected facts, brand voice, current answers and recent dialogue; raw records and disabled facts remain excluded', async () => {
  const f = setup();
  try {
    const snap: AccountSnapshot = {
      platform: 'instagram',
      handle: 'PRIVATE_RAW_HANDLE',
      accountType: 'creator',
      source: 'owner_export',
      observedAt: '2026-10-08T00:00:00Z',
      periodStart: '2026-09-01T00:00:00Z',
      periodEnd: '2026-09-30T23:59:59Z',
      timezone: 'Asia/Seoul',
      theme: '교육',
      followers: 1000,
      posts: [],
    };
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 0,
      draft: {
        ...complete(),
        knowledge: [
          ...complete().knowledge,
          {
            id: 'disabled',
            title: 'UNSELECTED',
            text: 'UNSELECTED_PRIVATE_TEXT',
            url: '',
            enabled: false,
          },
        ],
        snapshots: [snap],
      },
    });
    const first = (await send(f, 'first', gen, 1)).turn!;
    strategyChatAction(f.s, f.owner.id, f.c.id, {
      action: 'chat-dismiss',
      turnId: first.id,
      revision: first.revision,
    });
    let prompt = '';
    await send(
      f,
      'followup',
      async (_owner?: string, p?: string) => {
        prompt = p ?? '';
        return gen();
      },
      1,
      3
    );
    assert.match(prompt, /dismissed/);
    assert.match(prompt, /합성 사실/);
    assert.match(prompt, /홍보보다 독자 질문/);
    assert.match(prompt, /engagementRate/);
    assert.match(prompt, /간결/);
    assert.match(prompt, /소요 시간·기간·새 마감/);
    assert.match(prompt, /괄호 빈칸/);
    assert.doesNotMatch(prompt, /PRIVATE_RAW_HANDLE|UNSELECTED|publishedAt/);
  } finally {
    f.s.close();
  }
});
test('dialogue and human before/after audit survive backup and repeated offline migration; focused release allows only explicit chat actions', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-strategy-chat-')),
    f = setup(path.join(dir, 'db.sqlite'));
  try {
    const t = (await send(f)).turn!;
    strategyChatAction(f.s, f.owner.id, f.c.id, {
      action: 'chat-apply',
      turnId: t.id,
      revision: t.revision,
      version: 0,
      changes: [{ key: 'goal', value: '검수한 목표' }],
    });
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const s = new CoraStore(path.join(dir, 'restored/studio.sqlite'));
    try {
      assert.deepEqual(
        strategyChatState(s, f.owner.id, f.c.id),
        strategyChatState(f.s, f.owner.id, f.c.id)
      );
      assert.equal(strategyState(s, f.owner.id, f.c.id).profile.draft.answers.goal, '검수한 목표');
    } finally {
      s.close();
    }
    for (const action of ['chat', 'chat-apply', 'chat-dismiss'])
      assert.equal(releaseDenial('/api/cora/strategy', 'POST', { action }), null);
    assert.ok(releaseDenial('/api/cora/strategy', 'POST', { action: 'chat-publish' }));
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('local dialogue recovery preserves unfinished selections and whitespace but rejects invalid keys/lengths', () => {
  const v = {
    input: '  아직 전송하지 않은 대화\n',
    choices: { turn: [{ key: 'goal', value: ' 미완성 수정 ', selected: false }] },
  };
  assert.deepEqual(validateChatLocal(v), v);
  assert.throws(() => validateChatLocal({ input: 'x'.repeat(3001), choices: {} }), /길이/);
  assert.throws(
    () =>
      validateChatLocal({
        input: '',
        choices: { turn: [{ key: 'knowledge', value: 'x', selected: true }] },
      }),
    /형식/
  );
});

test('interrupted server call expires using the shared reservation lease; late output cannot revive it and replay never calls AI again', async () => {
  const f = setup();
  try {
    let resolve: () => void = () => {};
    const wait = new Promise<void>(r => (resolve = r));
    const first = send(f, 'interrupted', async () => {
      await wait;
      return gen();
    });
    await new Promise(r => setTimeout(r, 0));
    f.s.module('chat-test-aging', db => {
      db.prepare('UPDATE strategy_chat_turns SET created=? WHERE request_key=?').run(
        new Date(Date.now() - 180001).toISOString(),
        'interrupted'
      );
      return {};
    });
    const recovered = strategyChatState(f.s, f.owner.id, f.c.id);
    assert.equal(recovered.turns[0].status, 'failed');
    assert.equal(recovered.turns[0].errorCode, 'INTERRUPTED');
    assert.match(recovered.turns[0].message, /독자의/);
    resolve();
    await assert.rejects(first, /STALE_CONTEXT/);
    let called = false;
    const replay = await send(
      f,
      'interrupted',
      async () => {
        called = true;
        return gen();
      },
      0,
      recovered.version
    );
    assert.equal(replay.turn?.status, 'failed');
    assert.equal(called, false);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(strategyChatState(f.s, f.owner.id, f.c.id).version, recovered.version);
    await send(f, 'after-interruption', gen, 0, recovered.version);
    assert.equal(strategyChatState(f.s, f.owner.id, f.c.id).turns[1].status, 'succeeded');
  } finally {
    f.s.close();
  }
});

test('latest fifty dialogue display never truncates the full two hundred record export, and the record cap rejects another turn atomically', () => {
  const f = setup();
  try {
    const m = strategyChatModule(f.s);
    for (let i = 0; i < 200; i++)
      f.s.withClientAccess(f.owner.id, f.c.id, owner => {
        const v = m.start(
          owner,
          f.c.id,
          'history' + i,
          '기록' + i,
          0,
          f.c.version,
          m.version(owner, f.c.id)
        );
        m.finish(owner, f.c.id, v.id, 'succeeded', reply, null);
      });
    const latest = strategyChatState(f.s, f.owner.id, f.c.id),
      full = strategyChatState(f.s, f.owner.id, f.c.id, true);
    assert.equal(latest.turns.length, 50);
    assert.equal(latest.turns[0].message, '기록150');
    assert.equal(full.turns.length, 200);
    assert.equal(full.turns[0].message, '기록0');
    assert.throws(
      () =>
        f.s.withClientAccess(f.owner.id, f.c.id, owner =>
          m.start(owner, f.c.id, 'excess', '초과', 0, f.c.version, full.version)
        ),
      /기록 한도/
    );
    assert.deepEqual(strategyChatState(f.s, f.owner.id, f.c.id, true), full);
  } finally {
    f.s.close();
  }
});
