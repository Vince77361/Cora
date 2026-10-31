import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyStrategy } from '../lib/cora/strategy-model';
import { strategyNext } from '../lib/cora/strategy-next';
import {
  requestNextTasks,
  type NextScope,
  type NextList,
  type NextSelection,
} from '../lib/cora/strategy-next-request';
const at = '2026-10-14T00:00:00.000Z';
function fixture(held = false, editor = false) {
  const draft = emptyStrategy();
  draft.knowledge = [
    { id: 'fact', title: '원문', text: '한국어 원문을 그대로 보존합니다.', url: '', enabled: true },
  ];
  const scope: NextScope = {
    actorId: 'owner',
    clientId: 'brand',
    saved: {
      client: {
        id: 'brand',
        workspaceId: 'workspace',
        name: '시험 브랜드',
        audience: '',
        goal: '',
        voice: '',
        visualRules: '',
        pillars: '',
        avoid: '',
        accent: '#205b4a',
        version: 2,
        createdAt: at,
        updatedAt: at,
        access: editor ? 'editor' : 'owner',
      },
      profile: { version: 3, draft, updatedAt: at },
      briefs: [],
      proposal: null,
    },
  };
  const tasks = strategyNext({
    draft,
    profileVersion: 3,
    brandVersion: 2,
    proposal: null,
    brief: undefined,
    unsaved: false,
    recovery: false,
  });
  const items = tasks.map(t => ({
    ...t,
    basisHash: (t.required ? 'a' : 'b').repeat(64),
    state: held && !t.required ? ('held' as const) : ('active' as const),
    version: held && !t.required ? 2 : 0,
    changedAt: held && !t.required ? at : null,
  }));
  const list: NextList = {
    format: 'cora-next-task-holds-v1',
    actorId: 'owner',
    clientId: 'brand',
    canDecide: !editor,
    contextHash: 'c'.repeat(64),
    profileVersion: 3,
    brandVersion: 2,
    active: items.filter(t => t.state === 'active'),
    held: items.filter(t => t.state === 'held'),
  };
  const selection: NextSelection = {
    contextHash: list.contextHash,
    task: items.find(t => !t.required)!,
  };
  const ack = {
    format: 'cora-next-task-decision-v1',
    actorId: 'owner',
    clientId: 'brand',
    taskId: selection.task.id,
    basisHash: selection.task.basisHash,
    state: held ? 'reopened' : 'held',
    version: selection.task.version + 1,
    changedAt: at,
    reused: false,
  };
  return { scope, list, selection, ack };
}
const auth = () => ({ user: { id: 'owner' } }),
  response = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
function harness(f = fixture(), decide = false) {
  const values: unknown[] = [
      auth(),
      f.scope.saved,
      f.list,
      f.scope.saved,
      auth(),
      ...(decide ? [f.ack, f.scope.saved, auth()] : []),
    ],
    calls: { url: string; init?: RequestInit }[] = [],
    abort = new AbortController();
  let live = true;
  return {
    values,
    calls,
    abort,
    setLive: (v: boolean) => {
      live = v;
    },
    o: {
      signal: abort.signal,
      current: () => live,
      fetcher: (async (u, init) => {
        calls.push({ url: String(u), init });
        assert.ok(values.length, 'unexpected retry/request');
        return response(values.shift());
      }) as typeof fetch,
    },
  };
}
test('explicit owner/editor list checks full displayed source and actor, preserves required tasks, sends no POST', async () => {
  for (const editor of [false, true]) {
    const f = fixture(false, editor),
      h = harness(f),
      result = await requestNextTasks(f.scope, null, h.o);
    assert.deepEqual(result, { kind: 'list', list: f.list });
    assert.equal(h.calls.length, 5);
    assert.ok(
      h.calls.every(
        c =>
          c.init?.method === 'GET' &&
          c.init.credentials === 'same-origin' &&
          c.init.cache === 'no-store'
      )
    );
    assert.equal(h.calls[2].url, '/api/cora/strategy-next?actorId=owner&clientId=brand');
  }
});
test('one explicit hold or reopen preflights exact task and sends one confirmed POST; no generation or retry', async () => {
  for (const held of [false, true]) {
    const f = fixture(held),
      h = harness(f, true),
      result = await requestNextTasks(f.scope, f.selection, h.o);
    assert.equal(result?.kind, 'decided');
    assert.equal(h.calls.length, 8);
    const posts = h.calls.filter(c => c.init?.method === 'POST');
    assert.equal(posts.length, 1);
    assert.deepEqual(JSON.parse(String(posts[0].init?.body)), {
      action: held ? 'reopen' : 'hold',
      confirm: true,
      actorId: 'owner',
      clientId: 'brand',
      taskId: 'series',
      basisHash: 'b'.repeat(64),
      version: held ? 2 : 0,
    });
    assert.deepEqual(
      result?.list.active.filter(t => t.required),
      f.list.active.filter(t => t.required)
    );
    assert.equal(result?.list.held.length, held ? 0 : 1);
    assert.equal(
      result?.list.active.concat(result.list.held).find(t => t.id === 'series')?.version,
      held ? 3 : 1
    );
  }
});
test('bad scope, editor decisions, required selection and already stale input stop before fetch', async () => {
  for (const f of [fixture(), fixture(false, true)]) {
    const h = harness(f, true);
    const chosen = f.list.canDecide
      ? { ...f.selection, task: f.list.active.find(t => t.required)! }
      : f.selection;
    await assert.rejects(requestNextTasks(f.scope, chosen, h.o));
    assert.equal(h.calls.length, 0);
  }
  const f = fixture(),
    h = harness();
  await assert.rejects(requestNextTasks({ ...f.scope, actorId: 'bad/id' }, null, h.o));
  assert.equal(h.calls.length, 0);
  h.setLive(false);
  assert.equal(await requestNextTasks(f.scope, f.selection, h.o), null);
  assert.equal(h.calls.length, 0);
});
test('full source changes at the same version before/after read or after POST discard the result', async () => {
  const changes = [
    (s: NextScope['saved']) => {
      s.client.voice = 'changed';
    },
    (s: NextScope['saved']) => {
      s.profile.draft.answers.goal = 'changed';
    },
    (s: NextScope['saved']) => {
      s.proposal = { summary: 'new', series: [], questions: [] };
    },
    (s: NextScope['saved']) => {
      s.profile.updatedAt = '2026-10-14T01:00:00Z';
    },
  ];
  for (const step of [1, 3, 6])
    for (const change of changes) {
      const f = fixture(),
        h = harness(f, true),
        saved = structuredClone(f.scope.saved);
      change(saved);
      h.values[step] = saved;
      h.values.splice(step + 1, 0, auth());
      await assert.rejects(requestNextTasks(f.scope, f.selection, h.o), /저장된 방향/);
      assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, step === 6 ? 1 : 0);
    }
});
test('changed fresh cookie actor at any session point blocks the request or discards committed response', async () => {
  for (const step of [0, 4, 7]) {
    const f = fixture(),
      h = harness(f, true);
    h.values[step] = { user: { id: 'other' } };
    h.values.splice(step + 1, 0, auth());
    await assert.rejects(requestNextTasks(f.scope, f.selection, h.o), /현재 로그인/);
    assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, step === 7 ? 1 : 0);
  }
});
test('changed selected basis, version, state, timestamp or context prevents POST', async () => {
  for (const field of ['basisHash', 'version', 'changedAt', 'state', 'contextHash']) {
    const f = fixture(),
      h = harness(f, true),
      list = structuredClone(f.list),
      task = list.active.find(t => t.id === 'series')!;
    if (field === 'contextHash') list.contextHash = 'd'.repeat(64);
    else if (field === 'basisHash') task.basisHash = 'd'.repeat(64);
    else if (field === 'version') task.version = 4;
    else if (field === 'changedAt') {
      task.version = 1;
      task.changedAt = at;
    } else {
      task.state = 'held';
      task.version = 1;
      task.changedAt = at;
      list.active = list.active.filter(t => t.id !== 'series');
      list.held = [task];
    }
    h.values[2] = list;
    h.values.splice(5, 0, auth());
    await assert.rejects(requestNextTasks(f.scope, f.selection, h.o), /저장된 방향/);
    assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 0);
  }
});
test('malformed lists, duplicate/altered/missing tasks and held required tasks are not displayed', async () => {
  const mutate = [
    (l: NextList) => {
      l.actorId = 'other';
    },
    (l: NextList) => {
      l.clientId = 'other';
    },
    (l: NextList) => {
      l.canDecide = false;
    },
    (l: NextList) => {
      l.brandVersion++;
    },
    (l: NextList) => {
      l.contextHash = 'bad';
    },
    (l: NextList) => {
      l.active.push(l.active[0]);
    },
    (l: NextList) => {
      l.active.pop();
    },
    (l: NextList) => {
      l.active[0].title = 'wrong';
    },
    (l: NextList) => {
      l.active[0].version = -1;
    },
    (l: NextList) => {
      const t = l.active.shift()!;
      t.state = 'held';
      t.changedAt = at;
      t.version = 1;
      l.held.push(t);
    },
  ];
  for (const change of mutate) {
    const f = fixture(),
      h = harness(f);
    change(h.values[2] as NextList);
    h.values.push(auth());
    await assert.rejects(requestNextTasks(f.scope, null, h.o), /추천 응답/);
    assert.equal(h.calls.length, 6);
  }
});
test('input/context invalidation or abort at every fetch and JSON await discards late results', async () => {
  for (const decide of [false, true])
    for (const where of ['fetch', 'json'])
      for (const aborting of [false, true])
        for (let step = 0; step < (decide ? 8 : 5); step++) {
          const f = fixture(),
            h = harness(f, decide),
            base = h.o.fetcher;
          let index = 0;
          const invalidate = () => (aborting ? h.abort.abort() : h.setLive(false));
          const fetcher = (async (u, init) => {
            const r = await base(u, init),
              i = index++;
            if (where === 'fetch' && i === step) invalidate();
            if (where === 'json' && i === step) {
              const json = r.json.bind(r);
              r.json = async () => {
                const v = await json();
                invalidate();
                return v;
              };
            }
            return r;
          }) as typeof fetch;
          assert.equal(
            await requestNextTasks(f.scope, decide ? f.selection : null, { ...h.o, fetcher }),
            null
          );
          assert.equal(h.calls.length, step + 1);
        }
});
test('late fetch/JSON errors are discarded without recovery fetch or retry', async () => {
  for (const where of ['fetch', 'json'])
    for (let step = 0; step < 8; step++) {
      const f = fixture(),
        h = harness(f, true),
        base = h.o.fetcher;
      let index = 0;
      const fetcher = (async (u, init) => {
        const r = await base(u, init);
        if (index++ === step) {
          if (where === 'fetch') {
            h.setLive(false);
            throw new Error('late');
          }
          r.json = async () => {
            h.setLive(false);
            throw new Error('late');
          };
        }
        return r;
      }) as typeof fetch;
      assert.equal(await requestNextTasks(f.scope, f.selection, { ...h.o, fetcher }), null);
      assert.equal(h.calls.length, step + 1);
    }
});
test('uncertain POST or malformed acknowledgement never causes another decision request', async () => {
  const changes = [
    { actorId: 'other' },
    { clientId: 'other' },
    { taskId: 'metrics' },
    { basisHash: 'a'.repeat(64) },
    { state: 'reopened' },
    { version: 9 },
    { reused: true },
    { changedAt: 'bad' },
    null,
  ];
  for (const change of changes) {
    const f = fixture(),
      h = harness(f, true),
      base = h.o.fetcher;
    h.values[5] = change ? { ...f.ack, ...change } : null;
    h.values.push(auth());
    const fetcher = (async (u, init) => {
      const r = await base(u, init);
      if (change === null && init?.method === 'POST') {
        h.values.splice(0, 0, auth());
        throw new Error('response lost');
      }
      return r;
    }) as typeof fetch;
    await assert.rejects(requestNextTasks(f.scope, f.selection, { ...h.o, fetcher }));
    assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  }
});
test('saved source and selected metadata are captured before await; stale failure session also discards error', async () => {
  const f = fixture(),
    h = harness(f, true),
    scope = structuredClone(f.scope),
    chosen = structuredClone(f.selection),
    base = h.o.fetcher;
  const fetcher = (async (u, init) => {
    const r = await base(u, init);
    if (h.calls.length === 1) {
      scope.saved.profile.draft.answers.goal = 'mutated';
      chosen.task.basisHash = 'e'.repeat(64);
    }
    return r;
  }) as typeof fetch;
  assert.equal((await requestNextTasks(scope, chosen, { ...h.o, fetcher }))?.kind, 'decided');
  const denied = harness(),
    orig = denied.o.fetcher;
  denied.values.splice(2, 0, auth());
  const reject = (async (u, init) => {
    const r = await orig(u, init);
    if (denied.calls.length === 2) return response({ error: 'access revoked' }, 404);
    if (denied.calls.length === 3) denied.setLive(false);
    return r;
  }) as typeof fetch;
  assert.equal(await requestNextTasks(f.scope, null, { ...denied.o, fetcher: reject }), null);
  assert.equal(denied.calls.length, 3);
});
