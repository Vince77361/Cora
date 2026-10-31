import { test, after } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { store } from '../lib/cora/store';
import { Knowledge } from '../lib/cora/platform/knowledge';
import { POST } from '../app/api/cora/platform-knowledge/route';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-knowledge-access-'));
process.env.CORA_DATA_DIR = dir;
const s = store();
const db = s.module('knowledge-access-test-db', d => d);
after(() => {
  s.close();
  rmSync(dir, { recursive: true, force: true });
});
const origin = 'http://localhost:3212';
let n = 0;
function actor() {
  const u = s.signup('knowledge-access-' + ++n + '@example.test', 'synthetic-password');
  return { ...u, token: s.createSession(u.id) };
}
function request(token: string, b: unknown) {
  return new NextRequest(origin + '/api/cora/platform-knowledge', {
    method: 'POST',
    headers: {
      host: 'localhost:3212',
      origin,
      'content-type': 'application/json',
      cookie: 'cora_session=' + token,
    },
    body: JSON.stringify(b),
  });
}
const schema = () =>
  db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
const present = () =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='knowledge_sources'").get();
const count = (id: string) =>
  present()
    ? Number(
        (
          db.prepare('SELECT COUNT(*) n FROM knowledge_sources WHERE user_id=?').get(id) as {
            n: number;
          }
        ).n
      )
    : 0;
test('logout during actual pending request body refuses file before knowledge initialization', async () => {
  const a = actor(),
    before = schema();
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  const req = new NextRequest(origin + '/api/cora/platform-knowledge', {
    method: 'POST',
    headers: {
      host: 'localhost:3212',
      origin,
      'content-type': 'application/json',
      cookie: 'cora_session=' + a.token,
    },
    body: stream,
    duplex: 'half',
  } as never);
  const pending = POST(req);
  await Promise.resolve();
  s.logout(a.token);
  controller.enqueue(
    new TextEncoder().encode(
      JSON.stringify({
        action: 'file',
        brand: 'B',
        name: 'facts.md',
        content: '# 그대로 남길 원문',
      })
    )
  );
  controller.close();
  const result = await pending;
  assert.equal(result.status, 401);
  assert.deepEqual(schema(), before);
  assert.equal(count(a.id), 0);
});
test('session expiry during body also refuses notes and deletion without reading knowledge', async () => {
  for (const action of ['note', 'delete']) {
    const a = actor(),
      before = schema();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    const req = new NextRequest(origin + '/api/cora/platform-knowledge', {
      method: 'POST',
      headers: {
        host: 'localhost:3212',
        origin,
        'content-type': 'application/json',
        cookie: 'cora_session=' + a.token,
      },
      body: stream,
      duplex: 'half',
    } as never);
    const pending = POST(req);
    await Promise.resolve();
    db.prepare('UPDATE sessions SET expires=0 WHERE user_id=?').run(a.id);
    controller.enqueue(
      new TextEncoder().encode(JSON.stringify({ action, brand: 'B', text: '원문', id: 'absent' }))
    );
    controller.close();
    assert.equal((await pending).status, 401);
    assert.deepEqual(schema(), before);
  }
});
test('authority failure after first file insert rolls back source and schema; later explicit valid request still succeeds', async () => {
  const a = actor(),
    before = schema(),
    original = s.user;
  let observed = false;
  s.user = function (token: string) {
    if (count(a.id) > 0) {
      observed = true;
      return undefined;
    }
    return original.call(this, token);
  };
  try {
    assert.equal(
      (
        await POST(
          request(a.token, { action: 'file', brand: 'B', name: 'first.md', content: ' 원문\n' })
        )
      ).status,
      401
    );
  } finally {
    s.user = original;
  }
  assert.equal(observed, true);
  assert.equal(count(a.id), 0);
  assert.deepEqual(schema(), before);
  const ok = await POST(
    request(a.token, { action: 'file', brand: 'B', name: 'first.md', content: ' 원문\n' })
  );
  assert.equal(ok.status, 201);
  const value = await ok.json();
  assert.equal(
    (
      db.prepare('SELECT text FROM knowledge_sources WHERE id=?').get(value.source.id) as {
        text: string;
      }
    ).text,
    ' 원문\n'
  );
});
test('foreign deletion remains rejected and revoked deletion rolls back exact source', async () => {
  const a = actor(),
    other = actor(),
    saved = await POST(
      request(a.token, { action: 'note', brand: 'B', title: '제목', text: '사람 원문' })
    );
  const id = (await saved.json()).source.id;
  const before = db.prepare('SELECT * FROM knowledge_sources WHERE id=?').get(id);
  assert.equal((await POST(request(other.token, { action: 'delete', id }))).status, 404);
  assert.deepEqual(db.prepare('SELECT * FROM knowledge_sources WHERE id=?').get(id), before);
  const original = s.user;
  let removed = false;
  s.user = function (token: string) {
    if (!db.prepare('SELECT 1 FROM knowledge_sources WHERE id=?').get(id)) {
      removed = true;
      return undefined;
    }
    return original.call(this, token);
  };
  try {
    assert.equal((await POST(request(a.token, { action: 'delete', id }))).status, 401);
  } finally {
    s.user = original;
  }
  assert.equal(removed, true);
  assert.deepEqual(db.prepare('SELECT * FROM knowledge_sources WHERE id=?').get(id), before);
});
test('late link result and late link error recheck session without retry or storing source', async () => {
  const a = actor(),
    original = Knowledge.prototype.addLink;
  let calls = 0;
  Knowledge.prototype.addLink = function (userId, brand, url, _fetcher, commit) {
    return original.call(
      this,
      userId,
      brand,
      url,
      async value => {
        calls++;
        s.logout(a.token);
        return { title: '본문', text: '사람 원문', url: value };
      },
      commit
    );
  };
  try {
    assert.equal(
      (
        await POST(
          request(a.token, { action: 'link', brand: 'B', url: 'https://example.test/link' })
        )
      ).status,
      401
    );
  } finally {
    Knowledge.prototype.addLink = original;
  }
  assert.equal(calls, 1);
  assert.equal(count(a.id), 0);
  const b = actor();
  Knowledge.prototype.addLink = async function () {
    calls++;
    s.logout(b.token);
    throw new Error('late fixture error');
  };
  try {
    const r = await POST(
      request(b.token, { action: 'link', brand: 'B', url: 'https://example.test/link' })
    );
    assert.equal(r.status, 401);
    assert.doesNotMatch(JSON.stringify(await r.json()), /fixture/);
  } finally {
    Knowledge.prototype.addLink = original;
  }
  assert.equal(calls, 2);
  assert.equal(count(b.id), 0);
});
test('unauthenticated and cross-origin files are refused; permitted bad file format keeps existing rejection', async () => {
  assert.equal((await POST(request('absent', { action: 'file' }))).status, 401);
  const a = actor(),
    req = request(a.token, { action: 'file', brand: 'B', name: 'x.md', content: '원문' });
  req.headers.set('origin', 'http://foreign.test');
  assert.equal((await POST(req)).status, 403);
  assert.equal(
    (await POST(request(a.token, { action: 'file', brand: 'B', name: 'bad.pdf', content: 'text' })))
      .status,
    400
  );
  assert.equal(count(a.id), 0);
});

test('a still-authorized link is fetched once and stores exact text through the guarded commit', async () => {
  const a = actor(),
    original = Knowledge.prototype.addLink;
  let calls = 0;
  Knowledge.prototype.addLink = function (userId, brand, url, _fetcher, commit) {
    return original.call(
      this,
      userId,
      brand,
      url,
      async value => {
        calls++;
        return { title: '링크 원문', text: '  확인한 링크 본문\n', url: value };
      },
      commit
    );
  };
  try {
    const r = await POST(
      request(a.token, { action: 'link', brand: 'B', url: 'https://example.test/current' })
    );
    assert.equal(r.status, 201);
    const value = await r.json();
    assert.equal(value.source.kind, 'link');
    assert.equal(value.source.url, 'https://example.test/current');
    assert.equal(
      (
        db.prepare('SELECT text FROM knowledge_sources WHERE id=?').get(value.source.id) as {
          text: string;
        }
      ).text,
      '  확인한 링크 본문\n'
    );
  } finally {
    Knowledge.prototype.addLink = original;
  }
  assert.equal(calls, 1);
  assert.equal(count(a.id), 1);
});
