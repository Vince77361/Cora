import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestKnowledge, type KnowledgeCommand } from '../lib/cora/knowledge-command-request';
function fixture(
  command: KnowledgeCommand = {
    action: 'note',
    title: '  제목  ',
    text: '  한국어 원문\n줄바꿈  ',
  }
) {
  let actor = 'A',
    live = true,
    posts = 0;
  const controller = new AbortController(),
    calls: { url: string; body?: unknown }[] = [];
  const text = command.action === 'note' ? command.text : '링크 본문',
    source = {
      id: 'new',
      brand: 'B',
      kind: command.action === 'link' ? 'link' : 'note',
      title: command.action === 'note' ? command.title.trim() || text.trim().slice(0, 20) : '링크',
      preview: text.slice(0, 120),
      chars: text.length,
      url: command.action === 'link' ? 'https://example.test/final' : '',
      fetchedAt: '',
      createdAt: 'fixture',
    };
  const fetcher = (async (url, init) => {
    const u = String(url),
      body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url: u, body });
    assert.equal(init?.credentials, 'same-origin');
    assert.equal(init?.cache, 'no-store');
    assert.equal(init?.signal, controller.signal);
    if (init?.method === 'POST') {
      posts++;
      assert.deepEqual(body, {
        ...command,
        actorId: 'A',
        ...(command.action === 'delete' ? {} : { brand: 'B' }),
      });
      return Response.json(command.action === 'delete' ? { deleted: true } : { source });
    }
    if (u.endsWith('/session')) return Response.json({ user: { id: actor } });
    return Response.json({ sources: command.action === 'delete' ? [] : [source] });
  }) as typeof fetch;
  return {
    command,
    source,
    calls,
    controller,
    o: { current: () => live, signal: controller.signal, fetcher },
    actor: (a: string) => {
      actor = a;
    },
    stale: () => {
      live = false;
    },
    posts: () => posts,
  };
}
test('explicit note/link/delete send one selected actor command and return the current list', async () => {
  for (const c of [
    { action: 'note', title: '  제목  ', text: '  한국어 원문\n줄바꿈  ' },
    { action: 'link', url: 'https://example.test/start' },
    { action: 'delete', id: 'old' },
  ] as KnowledgeCommand[]) {
    const x = fixture(c),
      v = await requestKnowledge('A', 'B', c, x.o);
    assert.deepEqual(v, c.action === 'delete' ? [] : [x.source]);
    assert.equal(x.posts(), 1);
    assert.equal(x.calls.length, 5);
  }
});
test('initial list read checks session on both sides without a POST', async () => {
  const x = fixture();
  assert.deepEqual(await requestKnowledge('A', 'B', null, x.o), [x.source]);
  assert.equal(x.posts(), 0);
  assert.equal(x.calls.length, 3);
});
test('changed actor before request refuses all three commands without a POST', async () => {
  for (const action of ['note', 'link', 'delete'] as const) {
    const x = fixture();
    x.actor('B');
    await assert.rejects(
      requestKnowledge('A', 'B', { ...x.command, action } as KnowledgeCommand, x.o),
      /로그인/
    );
    assert.equal(x.posts(), 0);
  }
});
test('input changes while session JSON waits discard even after text returns to its old value', async () => {
  const x = fixture();
  let finish!: (v: unknown) => void;
  x.o.fetcher = (async () =>
    ({ ok: true, json: () => new Promise(r => (finish = r)) }) as Response) as typeof fetch;
  const p = requestKnowledge('A', 'B', x.command, x.o);
  while (!finish) await Promise.resolve();
  x.stale();
  finish({ user: { id: 'A' } });
  assert.equal(await p, null);
  assert.equal(x.posts(), 0);
});
test('post fetch invalidation never reads its late JSON or refreshes the list', async () => {
  const x = fixture(),
    base = x.o.fetcher;
  let jsonReads = 0;
  x.o.fetcher = (async (u, i) => {
    if (i?.method === 'POST') {
      await base(u, i);
      x.stale();
      return {
        ok: true,
        json: async () => {
          jsonReads++;
          return { source: x.source };
        },
      } as Response;
    }
    return base(u, i);
  }) as typeof fetch;
  assert.equal(await requestKnowledge('A', 'B', x.command, x.o), null);
  assert.equal(jsonReads, 0);
  assert.equal(x.posts(), 1);
  assert.equal(x.calls.length, 2);
});
test('abort after a committed response discards delivery and does not repeat or undo the POST', async () => {
  const x = fixture(),
    base = x.o.fetcher;
  x.o.fetcher = (async (u, i) => {
    const r = await base(u, i);
    if (i?.method === 'POST') x.controller.abort();
    return r;
  }) as typeof fetch;
  assert.equal(await requestKnowledge('A', 'B', x.command, x.o), null);
  assert.equal(x.posts(), 1);
  assert.equal(x.calls.length, 2);
});
test('actor changes after commit rejects before list read and never retries', async () => {
  const x = fixture(),
    base = x.o.fetcher;
  x.o.fetcher = (async (u, i) => {
    const r = await base(u, i);
    if (i?.method === 'POST') x.actor('B');
    return r;
  }) as typeof fetch;
  await assert.rejects(requestKnowledge('A', 'B', x.command, x.o), /로그인/);
  assert.equal(x.posts(), 1);
  assert.equal(x.calls.filter(c => c.url.includes('?brand')).length, 0);
});
test('actor changes during a list read prevents both initial and command results', async () => {
  for (const command of [null, fixture().command]) {
    const x = fixture(),
      base = x.o.fetcher;
    x.o.fetcher = (async (u, i) => {
      const r = await base(u, i);
      if (String(u).includes('?brand')) x.actor('B');
      return r;
    }) as typeof fetch;
    await assert.rejects(requestKnowledge('A', 'B', command, x.o), /로그인/);
    assert.equal(x.posts(), command ? 1 : 0);
  }
});
test('late failures disappear after input invalidation; current errors preserve input and make no retry', async () => {
  for (const stale of [true, false]) {
    const x = fixture(),
      base = x.o.fetcher;
    x.o.fetcher = (async (u, i) => {
      if (i?.method === 'POST') {
        await base(u, i);
        if (stale) x.stale();
        throw new Error('original failure');
      }
      return base(u, i);
    }) as typeof fetch;
    const p = requestKnowledge('A', 'B', x.command, x.o);
    if (stale) assert.equal(await p, null);
    else await assert.rejects(p, /original failure/);
    assert.equal(x.posts(), 1);
  }
});
test('failed request checks current account and suppresses previous account details', async () => {
  const x = fixture(),
    base = x.o.fetcher;
  x.o.fetcher = (async (u, i) => {
    if (i?.method === 'POST') {
      await base(u, i);
      x.actor('B');
      throw new Error('old account detail');
    }
    return base(u, i);
  }) as typeof fetch;
  await assert.rejects(
    requestKnowledge('A', 'B', x.command, x.o),
    e => e instanceof Error && /로그인/.test(e.message) && !e.message.includes('old account')
  );
  assert.equal(x.posts(), 1);
});
test('wrong brand, altered note, missing saved row, or unconfirmed delete refuse success', async () => {
  for (const mode of ['brand', 'text', 'missing', 'delete']) {
    const x = fixture(mode === 'delete' ? { action: 'delete', id: 'old' } : undefined),
      base = x.o.fetcher;
    if (mode === 'brand') x.source.brand = 'other';
    if (mode === 'text') x.source.preview = 'changed';
    x.o.fetcher = (async (u, i) => {
      const r = await base(u, i);
      if (mode === 'missing' && String(u).includes('?brand')) return Response.json({ sources: [] });
      if (mode === 'delete' && i?.method === 'POST') return Response.json({ deleted: false });
      return r;
    }) as typeof fetch;
    await assert.rejects(requestKnowledge('A', 'B', x.command, x.o), /결과/);
    assert.equal(x.posts(), 1);
  }
});
test('already unmounted reads and commands make no requests', async () => {
  const x = fixture();
  x.controller.abort();
  assert.equal(await requestKnowledge('A', 'B', null, x.o), null);
  assert.equal(await requestKnowledge('A', 'B', x.command, x.o), null);
  assert.equal(x.calls.length, 0);
});
