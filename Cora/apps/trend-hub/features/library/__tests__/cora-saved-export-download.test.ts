import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  downloadSavedExport,
  savedExportUrl,
  type SavedExportScope,
} from '@/features/library/services/saved-export-download';
const scope: SavedExportScope = {
  actorId: 'actor-1',
  clientId: 'brand-1',
  projectId: 'project-1',
  version: 2,
};
const bytes = new Uint8Array([80, 75, 3, 4, 1, 2]);
const hash = createHash('sha256').update(bytes).digest('hex');
const check = (patch = {}) =>
  Response.json({
    format: 'cora-saved-svg-check-v1',
    clientId: scope.clientId,
    projectId: scope.projectId,
    projectVersion: 2,
    snapshotHash: hash,
    ...patch,
  });
const pack = (options: Partial<{ type: string; name: string; bytes: Uint8Array }> = {}) =>
  new Response(options.bytes ?? bytes, {
    headers: {
      'X-Cora-Package-SHA256': hash,
      'X-Cora-SVG-Source': hash,
      'X-Cora-Package-Bytes': String((options.bytes ?? bytes).length),
      'Content-Type': options.type ?? 'application/zip',
      'Content-Disposition': `attachment; filename="${options.name ?? 'cora-project-1-v2-svg.zip'}"`,
    },
  });
const session = (id: string | null) =>
  new Response(JSON.stringify({ user: id ? { id } : null }), {
    headers: { 'Content-Type': 'application/json' },
  });
const flow = () => [check(), session(scope.actorId), pack(), check(), session(scope.actorId)];
function harness(responses: Array<Response | Promise<Response>>, current = () => true) {
  const calls: string[] = [],
    saved: Array<{ bytes: ArrayBuffer; filename: string }> = [];
  return {
    calls,
    saved,
    options: {
      signal: new AbortController().signal,
      current,
      save: (bytes: ArrayBuffer, filename: string) => saved.push({ bytes, filename }),
      fetcher: (async input => {
        calls.push(String(input));
        return await responses.shift()!;
      }) as typeof fetch,
    },
  };
}
test('saved file URL contains only explicit scope and exact positive saved version', () => {
  const u = new URL(savedExportUrl(scope), 'http://local');
  assert.equal(u.pathname, '/api/cora/production-export');
  assert.deepEqual([...u.searchParams.keys()].sort(), [
    'actorId',
    'clientId',
    'projectId',
    'version',
  ]);
  assert.equal(u.searchParams.get('version'), '2');
  for (const v of [0, -1, 1.5, NaN, Infinity])
    assert.throws(() => savedExportUrl({ ...scope, version: v }));
  assert.throws(() => savedExportUrl({ ...scope, projectId: 'x&token=secret' }));
});
test('a changed fresh browser actor blocks the ZIP request', async () => {
  const h = harness([check(), session('actor-2')]);
  await assert.rejects(downloadSavedExport(scope, h.options), /로그인 사용자/);
  assert.equal(h.calls.length, 2);
  assert.equal(h.saved.length, 0);
});
test('source hash and declared byte metadata must match the saved SVG check', async () => {
  for (const [name, value] of [
    ['x-cora-svg-source', 'f'.repeat(64)],
    ['x-cora-package-sha256', 'f'.repeat(64)],
    ['x-cora-package-bytes', '06'],
    ['x-cora-package-bytes', '21000001'],
    ['x-cora-package-bytes', '7'],
  ]) {
    const r = pack();
    r.headers.set(name, value);
    const h = harness([check(), session(scope.actorId), r]);
    await assert.rejects(downloadSavedExport(scope, h.options));
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, 3);
  }
});
test('same ZIP signature and length with altered payload fails real SHA256', async () => {
  const h = harness([
    check(),
    session(scope.actorId),
    pack({ bytes: new Uint8Array([80, 75, 3, 4, 1, 3]) }),
  ]);
  await assert.rejects(downloadSavedExport(scope, h.options), /바이트/);
  assert.equal(h.saved.length, 0);
  assert.equal(h.calls.length, 3);
});
test('final permission, version or same-version content changes block delivery', async () => {
  for (const r of [
    Response.json({ error: '권한 없음' }, { status: 404 }),
    Response.json({ error: '버전 변경' }, { status: 409 }),
    check({ snapshotHash: 'f'.repeat(64) }),
    check({ projectId: 'other' }),
  ]) {
    const h = harness([check(), session(scope.actorId), pack(), r]);
    await assert.rejects(downloadSavedExport(scope, h.options));
    assert.equal(h.calls.length, 4);
    assert.equal(h.saved.length, 0);
  }
});
test('scope changes during body, hash and final check awaits discard received bytes', async () => {
  for (const stage of ['json', 'bytes', 'hash', 'final-json'] as const) {
    let live = true;
    const responses = flow(),
      index = stage === 'final-json' ? 3 : stage === 'json' ? 0 : 2,
      r = responses[index];
    if (stage === 'bytes') {
      const read = r.arrayBuffer.bind(r);
      r.arrayBuffer = async () => {
        const b = await read();
        live = false;
        return b;
      };
    } else if (stage === 'hash') {
      const original = crypto.subtle.digest,
        digest = original.bind(crypto.subtle);
      crypto.subtle.digest = async (...args: Parameters<typeof digest>) => {
        const b = await digest(...args);
        live = false;
        return b;
      };
      try {
        const h = harness(responses, () => live);
        assert.equal(await downloadSavedExport(scope, h.options), false);
        assert.equal(h.saved.length, 0);
        assert.equal(h.calls.length, 3);
      } finally {
        crypto.subtle.digest = original;
      }
      continue;
    } else {
      const read = r.json.bind(r);
      r.json = async () => {
        const b = await read();
        live = false;
        return b;
      };
    }
    const h = harness(responses, () => live);
    assert.equal(await downloadSavedExport(scope, h.options), false);
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, index + 1);
  }
});
test('explicit download checks matching ZIP identity and current session before delivering exact bytes', async () => {
  const h = harness([check(), session(scope.actorId), pack(), check(), session(scope.actorId)]);
  assert.equal(await downloadSavedExport(scope, h.options), true);
  assert.equal(h.calls.length, 5);
  assert.equal(h.calls[1], '/api/cora/session');
  assert.equal(h.saved[0].filename, 'cora-project-1-v2-svg.zip');
  assert.deepEqual(new Uint8Array(h.saved[0].bytes), bytes);
});
test('stale-version error is shown without a download or automatic retry', async () => {
  const h = harness([
    new Response(JSON.stringify({ error: '저장 버전이 바뀌었습니다.' }), { status: 409 }),
  ]);
  await assert.rejects(downloadSavedExport(scope, h.options), /저장 버전/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.saved.length, 0);
});
test('wrong type, filename or non-ZIP bytes never trigger file delivery', async () => {
  for (const response of [
    pack({ type: 'text/html' }),
    pack({ name: 'cora-project-1-v1-svg.zip' }),
    pack({ bytes: new Uint8Array([1, 2, 3, 4]) }),
  ]) {
    const h = harness([check(), session(scope.actorId), response]);
    await assert.rejects(downloadSavedExport(scope, h.options));
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, 3);
  }
});
test('a delayed old-scope response is ignored when the screen changes', async () => {
  let live = true,
    resolve!: (r: Response) => void;
  const h = harness(
    [
      new Promise<Response>(r => {
        resolve = r;
      }),
    ],
    () => live
  );
  const pending = downloadSavedExport(scope, h.options);
  live = false;
  resolve(pack());
  assert.equal(await pending, false);
  assert.equal(h.saved.length, 0);
  assert.equal(h.calls.length, 1);
});
test('logout or another-tab actor change after receiving bytes prevents download', async () => {
  for (const actor of [null, 'actor-2']) {
    const h = harness([check(), session(scope.actorId), pack(), check(), session(actor)]);
    await assert.rejects(downloadSavedExport(scope, h.options), /로그인 사용자/);
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, 5);
  }
});
test('aborted or blocked downloads do not issue requests or deliver late session replies', async () => {
  const abort = new AbortController();
  abort.abort();
  const h = harness([]);
  assert.equal(await downloadSavedExport(scope, { ...h.options, signal: abort.signal }), false);
  assert.equal(h.calls.length, 0);
  let resolve!: (r: Response) => void;
  const late = harness([
    check(),
    new Promise<Response>(r => {
      resolve = r;
    }),
  ]);
  const controller = new AbortController();
  const pending = downloadSavedExport(scope, { ...late.options, signal: controller.signal });
  await new Promise(r => setImmediate(r));
  controller.abort();
  resolve(session(scope.actorId));
  assert.equal(await pending, false);
  assert.equal(late.saved.length, 0);
});
