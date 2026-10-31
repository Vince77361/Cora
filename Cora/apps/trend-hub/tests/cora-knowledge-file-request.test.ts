import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveKnowledgeFile } from '../lib/cora/knowledge-file-request';
function fixture() {
  let actor = 'A',
    current = true,
    reads = 0,
    posts = 0;
  const controller = new AbortController(),
    calls: { url: string; body?: unknown }[] = [];
  const content = '  # 한국어 원문\n줄바꿈을 그대로 보존  ';
  const source = {
    id: 'source-1',
    brand: 'B',
    kind: 'file',
    title: 'facts.md',
    preview: content.slice(0, 120),
    chars: content.length,
    url: '',
    fetchedAt: '',
    createdAt: 'fixture',
  };
  const f = {
    name: 'facts.md',
    size: new TextEncoder().encode(content).length,
    text: async () => {
      reads++;
      return content;
    },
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
        action: 'file',
        actorId: 'A',
        brand: 'B',
        name: 'facts.md',
        content,
      });
      return Response.json({ source }, { status: 201 });
    }
    if (u.endsWith('/session')) return Response.json({ user: { id: actor } });
    return Response.json({ sources: [source] });
  }) as typeof fetch;
  return {
    f,
    source,
    content,
    calls,
    controller,
    o: { current: () => current, signal: controller.signal, fetcher },
    actor: (v: string) => {
      actor = v;
    },
    stale: () => {
      current = false;
    },
    reads: () => reads,
    posts: () => posts,
  };
}
test('explicit readable file preserves raw text and one actor-bound POST with final current list', async () => {
  const x = fixture(),
    result = await saveKnowledgeFile('A', 'B', x.f, x.o);
  assert.deepEqual(result, { source: x.source, sources: [x.source] });
  assert.equal(x.reads(), 1);
  assert.equal(x.posts(), 1);
  assert.equal(x.calls.length, 6);
});
test('wrong session before file read performs no read and no POST', async () => {
  const x = fixture();
  x.actor('B');
  await assert.rejects(saveKnowledgeFile('A', 'B', x.f, x.o), /로그인/);
  assert.equal(x.reads(), 0);
  assert.equal(x.posts(), 0);
});
test('actor changes while File.text waits refuses POST without retry', async () => {
  const x = fixture();
  x.f.text = async () => {
    x.actor('B');
    return x.content;
  };
  await assert.rejects(saveKnowledgeFile('A', 'B', x.f, x.o), /로그인/);
  assert.equal(x.posts(), 0);
});
test('brand/input generation invalidated while read waits discards even if original context later restored', async () => {
  const x = fixture();
  let resolve!: (v: string) => void;
  x.f.text = () => new Promise(r => (resolve = r));
  const p = saveKnowledgeFile('A', 'B', x.f, x.o);
  while (!resolve) await Promise.resolve();
  x.stale();
  resolve(x.content);
  assert.equal(await p, null);
  assert.equal(x.posts(), 0);
});
test('unmount abort or stale JSON delivery stops next operation and hides late errors', async () => {
  for (const stage of ['read', 'json', 'error']) {
    const x = fixture();
    if (stage === 'read')
      x.f.text = async () => {
        x.controller.abort();
        return x.content;
      };
    if (stage === 'json')
      x.o.fetcher = (async () =>
        ({
          ok: true,
          json: async () => {
            x.stale();
            return { user: { id: 'A' } };
          },
        }) as Response) as typeof fetch;
    if (stage === 'error')
      x.f.text = async () => {
        x.stale();
        throw new Error('late read failure');
      };
    assert.equal(await saveKnowledgeFile('A', 'B', x.f, x.o), null);
    assert.equal(x.posts(), 0);
  }
});
test('unsupported, oversize, empty and NUL files are refused; unreadable input keeps its error without upload', async () => {
  for (const field of ['extension', 'size', 'empty', 'NUL', 'unreadable']) {
    const x = fixture();
    if (field === 'extension') x.f.name = 'facts.pdf';
    if (field === 'size') x.f.size = 200 * 1024 + 1;
    if (field === 'empty') x.f.text = async () => '  ';
    if (field === 'NUL') x.f.text = async () => 'a\0b';
    if (field === 'unreadable')
      x.f.text = async () => {
        throw new Error('file access denied');
      };
    await assert.rejects(saveKnowledgeFile('A', 'B', x.f, x.o));
    assert.equal(x.posts(), 0);
  }
});
test('cookie changes after successful write discards response; it does not claim rollback or retry', async () => {
  const x = fixture(),
    base = x.o.fetcher!;
  x.o.fetcher = (async (u, i) => {
    const r = await base(u, i);
    if (i?.method === 'POST') x.actor('B');
    return r;
  }) as typeof fetch;
  await assert.rejects(saveKnowledgeFile('A', 'B', x.f, x.o), /로그인/);
  assert.equal(x.posts(), 1);
  assert.equal(x.calls.filter(c => c.url.includes('?brand')).length, 0);
});
test('fetch failure with changed session suppresses prior error and makes no automatic POST retry', async () => {
  const x = fixture(),
    base = x.o.fetcher!;
  let once = true;
  x.o.fetcher = (async (u, i) => {
    if (once) {
      once = false;
      x.actor('B');
      throw new Error('old account detail');
    }
    return base(u, i);
  }) as typeof fetch;
  await assert.rejects(
    saveKnowledgeFile('A', 'B', x.f, x.o),
    e => e instanceof Error && !e.message.includes('old account')
  );
  assert.equal(x.posts(), 0);
});
