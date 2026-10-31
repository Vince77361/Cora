import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestOrphanFiles,
  type OrphanFile,
  type OrphanFileScope,
} from '@/features/library/services/orphan-file-request';
const scope: OrphanFileScope = { actorId: 'owner', clientId: 'brand' };
const file: OrphanFile = {
  id: 'file',
  clientId: 'brand',
  projectId: 'project',
  projectVersion: 3,
  sha256: 'a'.repeat(64),
  bytes: 120,
  filename: 'source.zip',
  createdAt: '2026-10-13T00:00:00.000Z',
  fileKind: 'svg',
  reason: 'project-deleted',
};
const auth = () => ({ user: { id: 'owner' } }),
  list = (items: unknown[] = [file]) => ({
    format: 'cora-orphan-files-v1',
    clientId: 'brand',
    total: items.length,
    items,
  });
const deleted = () => ({
  deleted: true,
  fileId: 'file',
  deletedBy: 'owner',
  deletedAt: '2026-10-14T00:00:00.000Z',
  reused: false,
});
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
function harness(values: unknown[]) {
  const calls: { url: string; init?: RequestInit }[] = [],
    abort = new AbortController();
  let live = true;
  return {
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
test('owner metadata list uses fresh session around one explicit GET and sends no command', async () => {
  const h = harness([auth(), list(), auth()]),
    out = await requestOrphanFiles(scope, null, h.o);
  assert.deepEqual(out, { kind: 'list', total: 1, items: [file] });
  assert.equal(h.calls.length, 3);
  assert.ok(
    h.calls.every(
      v =>
        v.init?.method === 'GET' &&
        v.init.credentials === 'same-origin' &&
        v.init.cache === 'no-store'
    )
  );
  assert.equal(h.calls[1].url, '/api/cora/production-files?actorId=owner&clientId=brand&orphans=1');
});
test('explicit delete rechecks exact selected metadata, sends one POST, then checks fresh actor', async () => {
  for (const fileKind of ['video', 'svg', 'png'] as const)
    for (const reason of ['project-deleted', 'project-moved'] as const) {
      const selected = { ...file, fileKind, reason },
        h = harness([auth(), list([selected]), auth(), deleted(), auth()]);
      assert.deepEqual(await requestOrphanFiles(scope, selected, h.o), {
        kind: 'deleted',
        fileId: 'file',
        deletedAt: deleted().deletedAt,
      });
      assert.equal(h.calls.length, 5);
      const posts = h.calls.filter(v => v.init?.method === 'POST');
      assert.equal(posts.length, 1);
      assert.deepEqual(JSON.parse(String(posts[0].init?.body)), {
        action: 'delete-orphan-file',
        confirm: true,
        actorId: 'owner',
        clientId: 'brand',
        projectId: 'project',
        fileId: 'file',
        projectVersion: 3,
        sha256: file.sha256,
      });
    }
});
test('invalid scope or selected receipt fails before any fetch; initially stale input sends nothing', async () => {
  for (const s of [
    { ...scope, actorId: 'bad/id' },
    { ...scope, clientId: '' },
  ]) {
    const h = harness([]);
    await assert.rejects(requestOrphanFiles(s, null, h.o));
    assert.equal(h.calls.length, 0);
  }
  const h = harness([]);
  await assert.rejects(requestOrphanFiles(scope, { ...file, clientId: 'foreign' }, h.o));
  assert.equal(h.calls.length, 0);
  h.setLive(false);
  assert.equal(await requestOrphanFiles(scope, file, h.o), null);
  assert.equal(h.calls.length, 0);
});
test('changed browser actor before read or before POST prevents deletion', async () => {
  for (const sequence of [
    [{ user: { id: 'other' } }, auth()],
    [auth(), list(), { user: { id: 'other' } }, auth()],
  ]) {
    const h = harness(sequence);
    await assert.rejects(requestOrphanFiles(scope, file, h.o), /현재 로그인/);
    assert.equal(h.calls.filter(v => v.init?.method === 'POST').length, 0);
  }
  const h = harness([
    auth(),
    list(),
    auth(),
    deleted(),
    { user: { id: 'other' } },
    { user: { id: 'other' } },
  ]);
  await assert.rejects(requestOrphanFiles(scope, file, h.o), /현재 로그인/);
  assert.equal(h.calls.filter(v => v.init?.method === 'POST').length, 1);
});
test('malformed or duplicate metadata cannot become a selectable result or deletion', async () => {
  const invalids = [
    { ...list(), format: 'unknown' },
    { ...list(), clientId: 'foreign' },
    { ...list(), total: 2 },
    list([file, file]),
    list([{ ...file, bytes: new Uint8Array(4) }]),
    list([{ ...file, reason: 'current' }]),
    list([{ ...file, fileKind: 'pdf' }]),
    list([{ ...file, projectVersion: 0 }]),
    list([{ ...file, sha256: 'bad' }]),
    list([{ ...file, createdAt: 'bad' }]),
  ];
  for (const invalid of invalids) {
    const h = harness([auth(), invalid, auth(), auth()]);
    await assert.rejects(requestOrphanFiles(scope, file, h.o));
    assert.equal(h.calls.filter(v => v.init?.method === 'POST').length, 0);
  }
});
test('deleted or returned project and any changed receipt field stop before POST', async () => {
  const changes = [
    null,
    ...Object.entries({
      id: 'new',
      projectId: 'other',
      projectVersion: 4,
      sha256: 'b'.repeat(64),
      bytes: 121,
      filename: 'other.zip',
      createdAt: '2026-10-12T00:00:00.000Z',
      fileKind: 'png',
      reason: 'project-moved',
    }).map(([k, v]) => ({ ...file, [k]: v })),
  ];
  for (const changed of changes) {
    const h = harness([auth(), list(changed ? [changed] : []), auth(), auth()]);
    await assert.rejects(requestOrphanFiles(scope, file, h.o), /정리 조건이 바뀌/);
    assert.equal(h.calls.filter(v => v.init?.method === 'POST').length, 0);
  }
});
test('late fetch or JSON results at every await are discarded for context changes and abort', async () => {
  for (const deleting of [false, true])
    for (const where of ['fetch', 'json'])
      for (const aborting of [false, true])
        for (let step = 0; step < (deleting ? 5 : 3); step++) {
          const h = harness(
            deleting ? [auth(), list(), auth(), deleted(), auth()] : [auth(), list(), auth()]
          );
          const original = h.o.fetcher;
          let index = 0;
          const invalidate = () => (aborting ? h.abort.abort() : h.setLive(false));
          const fetcher = (async (u, init) => {
            const r = await original(u, init),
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
            await requestOrphanFiles(scope, deleting ? file : null, { ...h.o, fetcher }),
            null
          );
          assert.equal(h.calls.length, step + 1);
        }
});
test('late network or JSON errors are discarded without retry or recovery request', async () => {
  for (const where of ['fetch', 'json'])
    for (const step of [0, 1, 2, 3, 4]) {
      const h = harness([auth(), list(), auth(), deleted(), auth()]),
        original = h.o.fetcher;
      let index = 0;
      const fetcher = (async (u, init) => {
        const r = await original(u, init);
        if (index++ === step) {
          if (where === 'fetch') {
            h.setLive(false);
            throw new Error('late');
          }
          r.json = async () => {
            h.setLive(false);
            throw new Error('late json');
          };
        }
        return r;
      }) as typeof fetch;
      assert.equal(await requestOrphanFiles(scope, file, { ...h.o, fetcher }), null);
      assert.equal(h.calls.length, step + 1);
    }
});
test('uncertain POST failure or malformed success checks session but never retries deletion', async () => {
  for (const value of [
    { ...deleted(), fileId: 'other' },
    { ...deleted(), deletedBy: 'other' },
    { ...deleted(), deletedAt: 'bad' },
    { ...deleted(), reused: 'yes' },
    null,
  ]) {
    const h = harness([auth(), list(), auth(), value, auth(), auth()]),
      original = h.o.fetcher;
    const fetcher = (async (u, init) => {
      const r = await original(u, init);
      if (value === null && init?.method === 'POST') throw new Error('response lost');
      return r;
    }) as typeof fetch;
    await assert.rejects(requestOrphanFiles(scope, file, { ...h.o, fetcher }));
    assert.equal(h.calls.filter(v => v.init?.method === 'POST').length, 1);
  }
});
test('selected metadata is captured before await and failure-session staleness also discards error', async () => {
  const selected = { ...file },
    h = harness([auth(), list(), auth(), deleted(), auth()]),
    original = h.o.fetcher;
  const fetcher = (async (u, init) => {
    const r = await original(u, init);
    if (h.calls.length === 1) selected.sha256 = 'b'.repeat(64);
    return r;
  }) as typeof fetch;
  assert.equal((await requestOrphanFiles(scope, selected, { ...h.o, fetcher }))?.kind, 'deleted');
  const fail = harness([auth(), { error: 'revoked' }, auth()]),
    base = fail.o.fetcher;
  const denied = (async (u, init) => {
    const r = await base(u, init);
    if (fail.calls.length === 2) return response({ error: 'revoked' }, 404);
    if (fail.calls.length === 3) fail.setLive(false);
    return r;
  }) as typeof fetch;
  assert.equal(await requestOrphanFiles(scope, null, { ...fail.o, fetcher: denied }), null);
  assert.equal(fail.calls.length, 3);
});
