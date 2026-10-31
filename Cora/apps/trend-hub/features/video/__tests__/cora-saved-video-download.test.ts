import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadSavedVideo } from '@/features/video/services/saved-video-download';
const scope = { actorId: 'actor-1', clientId: 'client-1', projectId: 'project-1', version: 2 };
const check = {
  format: 'cora-saved-video-check-v1',
  clientId: scope.clientId,
  projectId: scope.projectId,
  projectVersion: 2,
  snapshotHash: 'a'.repeat(64),
};
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
// Synthetic ZIP signature exercises delivery guards; actual MP4 bytes are checked separately through HTTP.
const zipBytes = new Uint8Array([80, 75, 3, 4, 0]);
const packed = () =>
  new Response(zipBytes, {
    headers: {
      'X-Cora-Video-Source': check.snapshotHash,
      'X-Cora-Package-Bytes': String(zipBytes.byteLength),
      'X-Cora-Package-Sha256': createHash('sha256').update(zipBytes).digest('hex'),
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="cora-project-1-v2-video.zip"',
    },
  });
function harness(
  responses = [
    json(check),
    json({ user: { id: scope.actorId } }),
    packed(),
    json(check),
    json({ user: { id: scope.actorId } }),
  ]
) {
  const calls: { url: string; init?: RequestInit }[] = [],
    saved: { bytes: ArrayBuffer; filename: string }[] = [];
  return {
    calls,
    saved,
    options: {
      current: () => true,
      signal: new AbortController().signal,
      save: (bytes: ArrayBuffer, filename: string) => saved.push({ bytes, filename }),
      fetcher: (async (input, init) => {
        calls.push({ url: String(input), init });
        return responses.shift()!;
      }) as typeof fetch,
    },
  };
}
test('explicit click reads exact saved hash, renders once, then rechecks source and fresh browser session before delivering', async () => {
  const h = harness();
  assert.equal(await downloadSavedVideo(scope, h.options), true);
  assert.equal(h.calls.length, 5);
  assert.match(h.calls[0].url, /actorId=actor-1.*version=2&format=video-check$/);
  assert.equal(h.calls[2].url, '/api/cora/production-video');
  assert.equal(h.calls[2].init?.method, 'POST');
  assert.deepEqual(JSON.parse(h.calls[2].init?.body as string), {
    ...scope,
    action: 'render-saved-scenes',
    confirm: true,
    snapshotHash: check.snapshotHash,
  });
  assert.equal(h.calls[3].url, h.calls[0].url);
  assert.equal(h.calls[4].url, '/api/cora/session');
  assert.equal(h.calls[1].url, '/api/cora/session');
  for (const c of h.calls) {
    assert.equal(c.init?.cache, 'no-store');
    assert.equal(c.init?.signal, h.options.signal);
  }
  assert.equal(h.saved[0].filename, 'cora-project-1-v2-video.zip');
  assert.deepEqual(new Uint8Array(h.saved[0].bytes), new Uint8Array([80, 75, 3, 4, 0]));
});
test('missing timing and malformed initial scope/hash prevent render without retry', async () => {
  for (const response of [
    json({ error: '장면별 시간과 자막을 확인하고 저장해 주세요.' }, 400),
    json({ ...check, projectVersion: 1 }),
    json({ ...check, clientId: 'another-client' }),
    json({ ...check, projectId: 'another-project' }),
    json({ ...check, snapshotHash: 'wrong' }),
    json({ ...check, format: 'wrong' }),
  ]) {
    const h = harness([response]);
    await assert.rejects(downloadSavedVideo(scope, h.options));
    assert.equal(h.calls.length, 1);
    assert.equal(h.saved.length, 0);
  }
  const h = harness();
  await assert.rejects(downloadSavedVideo({ ...scope, version: 0 }, h.options));
  assert.equal(h.calls.length, 0);
});
test('render failures or busy actor stop once, preserving original inputs and never fetching a second render', async () => {
  for (const status of [400, 401, 403, 404, 409, 500]) {
    const h = harness([
      json(check),
      json({ user: { id: scope.actorId } }),
      json({ error: '현재 장면을 확인해 주세요.' }, status),
    ]);
    await assert.rejects(downloadSavedVideo(scope, h.options), /현재 장면/);
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
  }
  assert.deepEqual(scope, {
    actorId: 'actor-1',
    clientId: 'client-1',
    projectId: 'project-1',
    version: 2,
  });
});
test('wrong ZIP identity/type/signature or oversized bytes fail before final checks and delivery', async () => {
  for (const bad of [
    new Response('not zip'),
    new Response(new Uint8Array([80, 75, 3, 4]), {
      headers: {
        'X-Cora-Video-Source': check.snapshotHash,
        'X-Cora-Package-Bytes': String(zipBytes.byteLength),
        'X-Cora-Package-Sha256': createHash('sha256').update(zipBytes).digest('hex'),
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="cora-project-1-v1-video.zip"',
      },
    }),
    new Response(new Uint8Array([1, 2, 3, 4]), { headers: packed().headers }),
    new Response(new Uint8Array(20_000_001), { headers: packed().headers }),
  ]) {
    const h = harness([json(check), json({ user: { id: scope.actorId } }), bad]);
    await assert.rejects(downloadSavedVideo(scope, h.options));
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
  }
});
test('same-version hash changes, new version, deletion, move and revoked access after bytes block delivery', async () => {
  for (const last of [
    json({ ...check, snapshotHash: 'b'.repeat(64) }),
    json({ ...check, projectVersion: 3 }),
    json({ ...check, clientId: 'moved-client' }),
    json({ error: '삭제 또는 접근 해제' }, 404),
    json({ error: '버전 충돌' }, 409),
    json({ error: '권한 해제' }, 403),
  ]) {
    const h = harness([json(check), json({ user: { id: scope.actorId } }), packed(), last]);
    await assert.rejects(downloadSavedVideo(scope, h.options));
    assert.equal(h.calls.length, 4);
    assert.equal(h.saved.length, 0);
  }
});
test('new account cookie with a still-valid original server token cannot deliver an earlier actor file', async () => {
  for (const response of [
    json({ user: { id: 'actor-2' } }),
    json({ user: null }),
    json({ error: '만료' }, 401),
  ]) {
    const h = harness([
      json(check),
      json({ user: { id: scope.actorId } }),
      packed(),
      json(check),
      response,
    ]);
    await assert.rejects(downloadSavedVideo(scope, h.options), /로그인 사용자/);
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, 5);
  }
});
test('screen/brand/edit key change or abort at each awaited HTTP boundary discards late bytes', async () => {
  for (const step of [0, 1, 2, 3, 4])
    for (const aborted of [false, true]) {
      const h = harness(),
        abort = new AbortController();
      let live = true,
        resolve!: (r: Response) => void,
        entered!: () => void;
      const waiting = new Promise<void>(r => {
        entered = r;
      });
      let n = 0;
      const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
        if (n++ === step) {
          h.calls.push({ url: String(input), init });
          entered();
          return new Promise<Response>(r => {
            resolve = r;
          });
        }
        return h.options.fetcher(input, init);
      }) as typeof fetch;
      const pending = downloadSavedVideo(scope, {
        ...h.options,
        current: () => live,
        signal: abort.signal,
        fetcher,
      });
      await waiting;
      if (aborted) abort.abort();
      else live = false;
      resolve(
        step === 2
          ? packed()
          : step === 1 || step === 4
            ? json({ user: { id: scope.actorId } })
            : json(check)
      );
      assert.equal(await pending, false);
      assert.equal(h.saved.length, 0);
      assert.equal(h.calls.length, step + 1);
    }
});
test('body read delays and JSON decode delays cannot deliver stale scope; no work starts when already blocked', async () => {
  for (const blocked of [true, false]) {
    const h = harness();
    const abort = new AbortController();
    if (!blocked) abort.abort();
    assert.equal(
      await downloadSavedVideo(scope, {
        ...h.options,
        current: () => !blocked,
        signal: abort.signal,
      }),
      false
    );
    assert.equal(h.calls.length, 0);
  }
  for (const body of ['zip', 'preflight-session', 'final-session']) {
    const h = harness();
    let live = true,
      resolve!: (v: any) => void,
      entered!: () => void;
    const waiting = new Promise<void>(r => {
      entered = r;
    });
    let count = 0;
    const responses = [
      json(check),
      json({ user: { id: scope.actorId } }),
      packed(),
      json(check),
      json({ user: { id: scope.actorId } }),
    ];
    h.options.fetcher = (async (input, init) => {
      h.calls.push({ url: String(input), init });
      const r = responses[count++];
      if (body === 'zip' && count === 3)
        r.arrayBuffer = () => {
          entered();
          return new Promise(res => {
            resolve = res;
          });
        };
      if (
        (body === 'preflight-session' && count === 2) ||
        (body === 'final-session' && count === 5)
      )
        r.json = () => {
          entered();
          return new Promise(res => {
            resolve = res;
          });
        };
      return r;
    }) as typeof fetch;
    const pending = downloadSavedVideo(scope, { ...h.options, current: () => live });
    await waiting;
    live = false;
    resolve(body === 'zip' ? zipBytes.buffer : { user: { id: scope.actorId } });
    assert.equal(await pending, false);
    assert.equal(h.saved.length, 0);
    assert.equal(h.calls.length, body === 'zip' ? 3 : body === 'preflight-session' ? 2 : 5);
  }
});
test('changed browser actor prevents any render POST, even while the initial source token remains valid', async () => {
  for (const response of [
    json({ user: { id: 'actor-2' } }),
    json({ user: null }),
    json({ error: '만료' }, 401),
  ]) {
    const h = harness([json(check), response]);
    await assert.rejects(downloadSavedVideo(scope, h.options), /로그인 사용자/);
    assert.equal(h.calls.length, 2);
    assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 0);
    assert.equal(h.saved.length, 0);
  }
});
test('missing, malformed and mismatched package/source metadata block delivery before rechecking', async () => {
  for (const [name, value] of [
    ['x-cora-package-sha256', null],
    ['x-cora-package-sha256', 'not-hash'],
    ['x-cora-video-source', 'b'.repeat(64)],
    ['x-cora-package-bytes', null],
    ['x-cora-package-bytes', '05'],
    ['x-cora-package-bytes', '0'],
    ['x-cora-package-bytes', '20000001'],
    ['x-cora-package-bytes', '4'],
  ] as const) {
    const r = packed();
    if (value === null) r.headers.delete(name);
    else r.headers.set(name, value);
    const h = harness([json(check), json({ user: { id: scope.actorId } }), r]);
    await assert.rejects(downloadSavedVideo(scope, h.options));
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
  }
});
test('altered ZIP contents with unchanged signature and declared digest are rejected', async () => {
  const r = new Response(new Uint8Array([80, 75, 3, 4, 1]), { headers: packed().headers });
  const h = harness([json(check), json({ user: { id: scope.actorId } }), r]);
  await assert.rejects(downloadSavedVideo(scope, h.options), /바이트/);
  assert.equal(h.calls.length, 3);
  assert.equal(h.saved.length, 0);
});
test('scope changes or abort while SHA256 is pending discard bytes and prevent final HTTP work', async () => {
  const original = crypto.subtle.digest.bind(crypto.subtle);
  try {
    for (const aborted of [false, true]) {
      let resolve!: (bytes: ArrayBuffer) => void,
        entered!: () => void,
        live = true;
      const waiting = new Promise<void>(r => {
        entered = r;
      });
      crypto.subtle.digest = (() => {
        entered();
        return new Promise<ArrayBuffer>(r => {
          resolve = r;
        });
      }) as typeof crypto.subtle.digest;
      const h = harness(),
        controller = new AbortController();
      const pending = downloadSavedVideo(scope, {
        ...h.options,
        current: () => live,
        signal: controller.signal,
      });
      await waiting;
      if (aborted) controller.abort();
      else live = false;
      resolve(new Uint8Array(32).buffer);
      assert.equal(await pending, false);
      assert.equal(h.calls.length, 3);
      assert.equal(h.saved.length, 0);
    }
  } finally {
    crypto.subtle.digest = original;
  }
});
