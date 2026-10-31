import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  listSavedMaterials,
  inspectSavedMaterial,
  downloadSavedMaterial,
  type MaterialPage,
  type MaterialSource,
} from '@/features/library/services/saved-material-download';
const scope = { actorId: 'actor-1', clientId: 'client-1' },
  text = '합성 원문 & 기호\n둘째 줄',
  bytes = new TextEncoder().encode(text),
  sha = createHash('sha256').update(bytes).digest('hex'),
  item = {
    kind: 'knowledge' as const,
    id: 'fact-1',
    title: '합성 자료',
    status: 'available' as const,
    profileVersion: 2,
    updatedAt: '2026-10-12T00:00:00Z',
    url: 'https://example.test/fact',
    origin: {
      kind: 'pdf' as const,
      name: '자료.pdf',
      importedAt: '2026-10-12T00:00:00Z',
      truncated: true,
    },
    enabled: false,
    truncated: true,
    publishedOn: null,
    textBytes: bytes.length,
    textSha256: sha,
    snapshotHash: 'a'.repeat(64),
  },
  policy = {
    originalUploadRecovered: false as const,
    includesStoredTextOnly: true as const,
    externalFetch: false as const,
    approvalVerified: false as const,
    factualityVerified: false as const,
  },
  source: MaterialSource = {
    ...item,
    format: 'cora-saved-material-text-v1',
    clientId: scope.clientId,
    text,
    policy,
  },
  page: MaterialPage = {
    format: 'cora-saved-material-list-v1',
    clientId: scope.clientId,
    search: '',
    total: 1,
    items: [item],
    unavailableModules: [],
    snapshotHash: 'b'.repeat(64),
    nextCursor: null,
    policy,
  },
  filename = `cora-material-knowledge-${sha.slice(0, 16)}.txt`;
const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } }),
  file = (body: Uint8Array = bytes, headers: Record<string, string> = {}) =>
    new Response(Uint8Array.from(body).buffer, {
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}"`,
        'x-cora-material-snapshot': item.snapshotHash,
        'x-cora-package-sha256': sha,
        ...headers,
      },
    }),
  auth = () => json({ user: { id: scope.actorId } });
function h(responses: Response[]) {
  const calls: string[] = [],
    ac = new AbortController();
  let live = true,
    saved = 0;
  return {
    calls,
    ac,
    change: () => (live = false),
    saved: () => saved,
    o: {
      current: () => live,
      signal: ac.signal,
      fetcher: async function (this: unknown, url, init) {
        assert.equal(this, undefined);
        assert.equal(init?.cache, 'no-store');
        calls.push(String(url));
        return responses.shift()!;
      } as typeof fetch,
      save: (b: ArrayBuffer, n: string) => {
        saved++;
        assert.deepEqual(new Uint8Array(b), bytes);
        assert.equal(n, filename);
      },
    },
  };
}
test('explicit metadata search/page uses native fetch unbound and fresh current actor before display', async () => {
  const p = { ...page, search: '합성' },
    f = h([json(p), auth()]);
  assert.deepEqual(
    await listSavedMaterials(scope, f.o, { search: ' 합성 ', cursor: 'boundCursor' }),
    p
  );
  const url = new URL(f.calls[0], 'http://local');
  assert.equal(url.searchParams.get('format'), 'material-list');
  assert.equal(url.searchParams.get('search'), '합성');
  assert.equal(url.searchParams.get('cursor'), 'boundCursor');
  assert.equal(f.calls[1], '/api/cora/session');
});
test('invalid metadata scope/count/hash/policy/duplicate/credential URL fails; unavailable and empty differ', async () => {
  for (const p of [
    { ...page, clientId: 'other' },
    { ...page, total: 0 },
    { ...page, snapshotHash: 'bad' },
    { ...page, items: [{ ...item, url: 'https://user:password@example.test' }] },
    { ...page, policy: { ...policy, factualityVerified: true } },
    { ...page, total: 2, items: [item, item] },
    { ...page, nextCursor: 'unsafe/' },
    { ...page, items: [{ ...item, textBytes: 90000 }] },
  ]) {
    const f = h([json(p)]);
    await assert.rejects(listSavedMaterials(scope, f.o));
    assert.equal(f.calls.length, 1);
  }
  for (const p of [
    { ...page, total: 0, items: [] },
    { ...page, total: 0, items: [], unavailableModules: ['knowledge'] },
  ]) {
    const f = h([json(p), auth()]);
    assert.deepEqual(await listSavedMaterials(scope, f.o), p);
  }
  const f = h([]);
  await assert.rejects(listSavedMaterials(scope, f.o, { search: 'x'.repeat(81) }), /80자/);
  assert.equal(f.calls.length, 0);
});
test('inspection verifies exact UTF8 content/hash, selected version/provenance and actor without changing enabled', async () => {
  const f = h([json(source), auth()]);
  assert.deepEqual(await inspectSavedMaterial(scope, item, f.o), source);
  assert.equal(source.enabled, false);
  for (const s of [
    { ...source, text: text + ' altered' },
    { ...source, snapshotHash: 'c'.repeat(64) },
    { ...source, profileVersion: 3 },
    { ...source, origin: { ...source.origin!, truncated: false } },
    { ...source, clientId: 'other' },
  ]) {
    const f = h([json(s)]);
    await assert.rejects(inspectSavedMaterial(scope, item, f.o));
    assert.equal(f.calls.length, 1);
  }
});
test('text bytes/headers and current source recheck/session must match before one exact delivery', async () => {
  const f = h([file(), json(source), auth()]);
  assert.equal(await downloadSavedMaterial(scope, source, f.o), true);
  assert.equal(f.saved(), 1);
  assert.equal(f.calls.length, 3);
  assert.match(f.calls[0], /format=material-text/);
  assert.match(f.calls[1], /format=material-source/);
  for (const r of [
    file(new TextEncoder().encode('different')),
    file(bytes, { 'x-cora-package-sha256': 'c'.repeat(64) }),
    file(bytes, { 'content-disposition': 'attachment; filename="other.txt"' }),
    file(bytes, { 'x-cora-material-snapshot': 'c'.repeat(64) }),
    file(bytes, { 'content-type': 'text/html' }),
  ]) {
    const f = h([r]);
    await assert.rejects(downloadSavedMaterial(scope, source, f.o));
    assert.equal(f.saved(), 0);
    assert.equal(f.calls.length, 1);
  }
});
test('HTTP failures, changed source after all bytes and new browser actor prevent delivery with no retry', async () => {
  for (const responses of [
    [json({ error: '파일 차단' }, 409)],
    [file(), json({ error: '자료 변경' }, 409)],
    [file(), json({ ...source, profileVersion: 3 })],
    [file(), json(source), json({ user: { id: 'other-actor' } })],
    [file(), json(source), json({ user: null })],
  ]) {
    const f = h(responses);
    await assert.rejects(downloadSavedMaterial(scope, source, f.o));
    assert.equal(f.saved(), 0);
    assert.ok(f.calls.length <= 3);
  }
  for (const authResponse of [json({ user: { id: 'other' } }), json({ user: null }, 401)]) {
    const f = h([json(page), authResponse]);
    await assert.rejects(listSavedMaterials(scope, f.o), /로그인 사용자/);
    assert.equal(f.calls.length, 2);
  }
});
test('late metadata/source replies never display after scope change or abort at fetch/JSON/session boundaries', async () => {
  for (const inspect of [false, true])
    for (let stage = 0; stage < 4; stage++)
      for (const aborting of [false, true]) {
        let entered!: () => void,
          resume!: () => void,
          n = 0;
        const gate = new Promise<void>(r => (entered = r)),
          hold = new Promise<void>(r => (resume = r)),
          f = h([json(inspect ? source : page), auth()]),
          original = f.o.fetcher;
        const pause = async () => {
          if (n++ === stage) {
            entered();
            await hold;
          }
        };
        const fetcher = (async (url, init) => {
          const r = await original(url, init);
          await pause();
          const read = r.json.bind(r);
          r.json = async () => {
            const v = await read();
            await pause();
            return v;
          };
          return r;
        }) as typeof fetch;
        const pending = inspect
          ? inspectSavedMaterial(scope, item, { ...f.o, fetcher })
          : listSavedMaterials(scope, { ...f.o, fetcher });
        await gate;
        if (aborting) f.ac.abort();
        else f.change();
        resume();
        assert.equal(await pending, null);
      }
});
test('late file/source/session replies discard bytes after scope change or abort, including response body await', async () => {
  for (let stage = 0; stage < 6; stage++)
    for (const aborting of [false, true]) {
      let entered!: () => void,
        resume!: () => void,
        n = 0;
      const gate = new Promise<void>(r => (entered = r)),
        hold = new Promise<void>(r => (resume = r)),
        f = h([file(), json(source), auth()]),
        original = f.o.fetcher;
      const pause = async () => {
        if (n++ === stage) {
          entered();
          await hold;
        }
      };
      const fetcher = (async (url, init) => {
        const r = await original(url, init);
        await pause();
        if (r.headers.get('content-type')?.startsWith('text/plain')) {
          const read = r.arrayBuffer.bind(r);
          r.arrayBuffer = async () => {
            const b = await read();
            await pause();
            return b;
          };
        } else {
          const read = r.json.bind(r);
          r.json = async () => {
            const v = await read();
            await pause();
            return v;
          };
        }
        return r;
      }) as typeof fetch;
      const pending = downloadSavedMaterial(scope, source, { ...f.o, fetcher });
      await gate;
      if (aborting) f.ac.abort();
      else f.change();
      resume();
      assert.equal(await pending, false);
      assert.equal(f.saved(), 0);
    }
});
test('already invalid scope starts no work; repeated explicit downloads are not automatic retries', async () => {
  const f = h([]);
  f.change();
  assert.equal(await listSavedMaterials(scope, f.o), null);
  assert.equal(await inspectSavedMaterial(scope, item, f.o), null);
  assert.equal(await downloadSavedMaterial(scope, source, f.o), false);
  assert.equal(f.calls.length, 0);
});
