import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadSavedDocument } from '@/features/library/services/saved-document-download';
const scope = { actorId: 'actor-1', clientId: 'client-1', projectId: 'project-1', version: 2 },
  check = {
    format: 'cora-saved-document-check-v1',
    clientId: scope.clientId,
    projectId: scope.projectId,
    projectVersion: 2,
    snapshotHash: 'a'.repeat(64),
    cardCount: 2,
  };
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
// Signature-only transport fixture. Real DOCX package parsing and editable text proof are tested separately.
const bytes = new Uint8Array(100),
  header = new DataView(bytes.buffer);
header.setUint32(0, 0x04034b50, true);
header.setUint32(78, 0x06054b50, true);
header.setUint16(88, 3, true);
const digest = createHash('sha256').update(bytes).digest('hex');
const packed = () =>
  new Response(bytes, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Content-Disposition': 'attachment; filename="cora-project-1-v2.docx"',
      'X-Cora-Package-SHA256': digest,
      'X-Cora-Document-Source': check.snapshotHash,
      'X-Cora-Document-Cards': '2',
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
test('explicit DOCX reads saved hash and fresh session, converts once, hashes all bytes and checks current source/session before delivery', async () => {
  const h = harness();
  assert.equal(await downloadSavedDocument(scope, h.options), true);
  assert.equal(h.calls.length, 5);
  assert.equal(h.calls[2].url, '/api/cora/production-document');
  assert.equal(h.calls[2].init?.method, 'POST');
  assert.deepEqual(JSON.parse(h.calls[2].init?.body as string), {
    ...scope,
    action: 'export-saved-document',
    confirm: true,
    snapshotHash: check.snapshotHash,
  });
  assert.equal(h.calls[0].url, h.calls[3].url);
  assert.deepEqual(new Uint8Array(h.saved[0].bytes), bytes);
  assert.equal(h.saved[0].filename, 'cora-project-1-v2.docx');
  for (const c of h.calls) {
    assert.equal(c.init?.cache, 'no-store');
    assert.equal(c.init?.signal, h.options.signal);
  }
});
test('malformed current card scope/hash or blocked input makes no DOCX conversion', async () => {
  for (const r of [
    json({ ...check, clientId: 'other' }),
    json({ ...check, projectVersion: 1 }),
    json({ ...check, projectId: 'other' }),
    json({ ...check, snapshotHash: 'bad' }),
    json({ ...check, cardCount: 1 }),
    json({ ...check, format: 'wrong' }),
    json({ error: '현재 저장본 확인' }, 409),
  ]) {
    const h = harness([r]);
    await assert.rejects(downloadSavedDocument(scope, h.options));
    assert.equal(h.calls.length, 1);
    assert.equal(h.saved.length, 0);
  }
  const h = harness();
  await assert.rejects(downloadSavedDocument({ ...scope, version: 0 }, h.options));
  assert.equal(h.calls.length, 0);
  for (const blocked of [true, false]) {
    const h = harness(),
      abort = new AbortController();
    if (!blocked) abort.abort();
    assert.equal(
      await downloadSavedDocument(scope, {
        ...h.options,
        current: () => !blocked,
        signal: abort.signal,
      }),
      false
    );
    assert.equal(h.calls.length, 0);
  }
});
test('fresh browser actor is checked before spending DOCX conversion resources', async () => {
  for (const r of [
    json({ user: { id: 'other' } }),
    json({ user: null }),
    json({ error: '만료' }, 401),
  ]) {
    const h = harness([json(check), r]);
    await assert.rejects(downloadSavedDocument(scope, h.options), /로그인 사용자/);
    assert.equal(h.calls.length, 2);
    assert.equal(h.saved.length, 0);
  }
});
test('DOCX failures and busy response never automatically repeat the POST', async () => {
  for (const status of [400, 401, 403, 404, 409, 500]) {
    const h = harness([
      json(check),
      json({ user: { id: scope.actorId } }),
      json({ error: 'DOCX 실패' }, status),
    ]);
    await assert.rejects(downloadSavedDocument(scope, h.options), /DOCX 실패/);
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
  }
});
test('DOCX identity/source/pages/type/signature/EOF/size and actual SHA256 are all checked before final delivery', async () => {
  const bad: Response[] = [];
  for (const [key, value] of [
    ['content-type', 'text/html'],
    ['content-disposition', 'attachment; filename="wrong.docx"'],
    ['x-cora-document-source', 'b'.repeat(64)],
    ['x-cora-document-cards', '1'],
    ['x-cora-document-cards', '13'],
    ['x-cora-document-cards', '3'],
    ['x-cora-package-sha256', '0'.repeat(64)],
  ]) {
    const r = packed();
    r.headers.set(key, value);
    bad.push(r);
  }
  for (const content of [new Uint8Array(1), new Uint8Array(100), new Uint8Array(1_000_001)])
    bad.push(new Response(content, { headers: packed().headers }));
  for (const r of bad) {
    const h = harness([json(check), json({ user: { id: scope.actorId } }), r]);
    await assert.rejects(downloadSavedDocument(scope, h.options));
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
  }
});
test('same-version source changes, deletion, scope move or revoked permission discard received DOCX bytes', async () => {
  for (const r of [
    json({ ...check, snapshotHash: 'b'.repeat(64) }),
    json({ ...check, projectVersion: 3 }),
    json({ ...check, clientId: 'moved' }),
    json({ error: '삭제 또는 철회' }, 404),
    json({ error: '버전 충돌' }, 409),
  ]) {
    const h = harness([json(check), json({ user: { id: scope.actorId } }), packed(), r]);
    await assert.rejects(downloadSavedDocument(scope, h.options));
    assert.equal(h.calls.length, 4);
    assert.equal(h.saved.length, 0);
  }
});
test('new browser actor or expired session after receiving bytes blocks delivery', async () => {
  for (const r of [
    json({ user: { id: 'other' } }),
    json({ user: null }),
    json({ error: '만료' }, 401),
  ]) {
    const h = harness([
      json(check),
      json({ user: { id: scope.actorId } }),
      packed(),
      json(check),
      r,
    ]);
    await assert.rejects(downloadSavedDocument(scope, h.options), /로그인 사용자/);
    assert.equal(h.calls.length, 5);
    assert.equal(h.saved.length, 0);
  }
});
test('screen/key/brand edits or abort at each awaited fetch boundary discard late responses', async () => {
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
      const pending = downloadSavedDocument(scope, {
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
test('delayed full DOCX body or final JSON session cannot deliver after scope changes', async () => {
  for (const body of ['pdf', 'session']) {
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
      if (body === 'pdf' && count === 3)
        r.arrayBuffer = () => {
          entered();
          return new Promise(res => {
            resolve = res;
          });
        };
      if (body === 'session' && count === 5)
        r.json = () => {
          entered();
          return new Promise(res => {
            resolve = res;
          });
        };
      return r;
    }) as typeof fetch;
    const pending = downloadSavedDocument(scope, { ...h.options, current: () => live });
    await waiting;
    live = false;
    resolve(body === 'pdf' ? Uint8Array.from(bytes).buffer : { user: { id: scope.actorId } });
    assert.equal(await pending, false);
    assert.equal(h.saved.length, 0);
  }
});
