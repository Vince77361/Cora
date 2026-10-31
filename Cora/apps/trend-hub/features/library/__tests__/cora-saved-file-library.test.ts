import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  FileStorageRejected,
  checkFileRequest,
  downloadStoredFile,
  listSavedFiles,
  prepareFileRequest,
  retainFileRequest,
  validFileRequest,
} from '@/features/library/services/saved-file-library';
const s = { actorId: 'actor-1', clientId: 'client-1', projectId: 'project-1', version: 2 },
  bytes = new Uint8Array([80, 75, 3, 4, 1]),
  sha = createHash('sha256').update(bytes).digest('hex');
const file = {
  id: 'file-1',
  clientId: s.clientId,
  projectId: s.projectId,
  projectVersion: 1,
  currentProjectVersion: 2,
  actorId: s.actorId,
  createdAt: '2026-10-12T00:00:00Z',
  filename: 'cora-project-1-v1-video.zip',
  bytes: 5,
  sha256: sha,
  snapshotHash: 'a'.repeat(64),
  format: 'cora-saved-video-file-v1' as const,
};
const req = { ...s, requestId: 'request-1', snapshotHash: 'a'.repeat(64) },
  newFile = { ...file, projectVersion: 2, filename: 'cora-project-1-v2-video.zip' };
const check = {
  format: 'cora-saved-video-check-v1',
  clientId: s.clientId,
  projectId: s.projectId,
  projectVersion: s.version,
  snapshotHash: req.snapshotHash,
};
const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } }),
  auth = () => json({ user: { id: s.actorId } });
const packed = () =>
  new Response(bytes, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${file.filename}"`,
      'X-Cora-File-SHA256': sha,
    },
  });
function harness(rs: Response[]) {
  const calls: { url: string; init?: RequestInit }[] = [],
    saved: unknown[] = [];
  return {
    calls,
    saved,
    o: {
      current: () => true,
      signal: new AbortController().signal,
      save: (b: ArrayBuffer, n: string) => saved.push([b, n]),
      fetcher: (async (input, init) => {
        calls.push({ url: String(input), init });
        assert.ok(rs.length, 'unexpected retry');
        return rs.shift()!;
      }) as typeof fetch,
    },
  };
}
test('SVG preparation uses exact SVG check and kind-bound pending identity; POST never sends caller fileKind/bytes', async () => {
  const svgScope = { ...s, fileKind: 'svg' as const },
    svgFile = {
      ...newFile,
      format: 'cora-saved-svg-file-v1' as const,
      filename: 'cora-project-1-v2-svg.zip',
    },
    svgCheck = { ...check, format: 'cora-saved-svg-check-v1' };
  const h = harness([json(svgCheck), auth(), json({ receipt: svgFile }), auth()]),
    request = await prepareFileRequest(svgScope, h.o);
  assert.ok(request);
  assert.equal(validFileRequest(request, s), false);
  assert.equal(validFileRequest(request, svgScope), true);
  assert.match(h.calls[0].url, /format=svg-check/);
  assert.equal(new URL(h.calls[0].url, 'http://localhost').searchParams.has('fileKind'), false);
  assert.equal((await retainFileRequest(request, h.o))?.format, 'cora-saved-svg-file-v1');
  const body = JSON.parse(h.calls[2].init!.body as string);
  assert.equal(body.action, 'save-saved-svg');
  assert.equal('fileKind' in body, false);
  assert.equal('bytes' in body, false);
  assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  const video = harness([json(check)]);
  await assert.rejects(prepareFileRequest(svgScope, video.o));
  assert.equal(video.calls.length, 1);
});
test('PNG preparation uses exact PNG check and kind-bound pending identity; POST never sends caller fileKind/bytes', async () => {
  const pngScope = { ...s, fileKind: 'png' as const },
    pngFile = {
      ...newFile,
      format: 'cora-saved-png-file-v1' as const,
      filename: 'cora-project-1-v2-png.zip',
    },
    pngCheck = { ...check, format: 'cora-saved-png-check-v1' };
  const h = harness([json(pngCheck), auth(), json({ receipt: pngFile }), auth()]),
    request = await prepareFileRequest(pngScope, h.o);
  assert.ok(request);
  assert.equal(validFileRequest(request, s), false);
  assert.equal(validFileRequest(request, pngScope), true);
  assert.match(h.calls[0].url, /format=png-check/);
  assert.equal(new URL(h.calls[0].url, 'http://localhost').searchParams.has('fileKind'), false);
  assert.equal((await retainFileRequest(request, h.o))?.format, 'cora-saved-png-file-v1');
  const body = JSON.parse(h.calls[2].init!.body as string);
  assert.equal(body.action, 'render-and-save-png');
  assert.equal('fileKind' in body, false);
  assert.equal('bytes' in body, false);
  assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  const video = harness([json(check)]);
  await assert.rejects(prepareFileRequest(pngScope, video.o));
  assert.equal(video.calls.length, 1);
});
test('SVG list/reuse/download carry explicit kind and reject cross-kind receipts before delivery', async () => {
  const svgScope = { ...s, fileKind: 'svg' as const },
    svgFile = {
      ...file,
      format: 'cora-saved-svg-file-v1' as const,
      filename: 'cora-project-1-v1-svg.zip',
    },
    svgNew = { ...svgFile, projectVersion: 2, filename: 'cora-project-1-v2-svg.zip' };
  const list = harness([json({ items: [svgFile], total: 1 }), auth()]);
  assert.equal((await listSavedFiles(svgScope, list.o))?.total, 1);
  assert.match(list.calls[0].url, /fileKind=svg/);
  const status = harness([json({ receipt: svgNew }), auth()]);
  assert.equal(
    (await checkFileRequest({ ...req, fileKind: 'svg' }, status.o))?.receipt?.id,
    file.id
  );
  assert.match(status.calls[0].url, /fileKind=svg/);
  const pack = new Response(bytes, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${svgFile.filename}"`,
        'X-Cora-File-SHA256': sha,
      },
    }),
    h = harness([pack, json({ receipt: svgFile }), auth()]);
  assert.equal(await downloadStoredFile(svgScope, svgFile, h.o), true);
  assert.equal(h.saved.length, 1);
  assert.ok(h.calls.slice(0, 2).every(c => c.url.includes('fileKind=svg')));
  assert.ok(h.calls.every(c => !c.init?.method));
  const mixed = harness([json({ items: [file], total: 1 })]);
  await assert.rejects(listSavedFiles(svgScope, mixed.o));
  const bad = harness([]);
  await assert.rejects(downloadStoredFile(svgScope, file, bad.o));
  assert.equal(bad.calls.length, 0);
});
test('SVG brand scope, deletion and classification keep file-kind identities separate without relaxing permissions', async () => {
  const {
    listBrandSavedFiles,
    storedFileScope,
    fileDeletionRequest,
    validFileDeletionRequest,
    checkFileDeletion,
    readFileClassification,
  } = await import('@/features/library/services/saved-file-library');
  const brand = { actorId: s.actorId, clientId: s.clientId, fileKind: 'svg' as const },
    svgFile = {
      ...file,
      format: 'cora-saved-svg-file-v1' as const,
      filename: 'cora-project-1-v1-svg.zip',
      canManage: true,
      organization: { version: 0, folder: '', tags: [], updatedAt: null, updatedBy: null },
    },
    scope = { ...s, fileKind: 'svg' as const };
  const h = harness([json({ total: 1, items: [svgFile] }), auth()]);
  assert.equal((await listBrandSavedFiles(brand, h.o))?.items[0].id, file.id);
  assert.equal(storedFileScope(brand, svgFile).fileKind, 'svg');
  const request = fileDeletionRequest(scope, svgFile);
  assert.equal(validFileDeletionRequest(request, s), false);
  assert.equal(validFileDeletionRequest(request, scope), true);
  const deletion = harness([
    json({
      format: 'cora-file-deletion-status-v1',
      clientId: s.clientId,
      projectId: s.projectId,
      fileId: file.id,
      sha256: sha,
      deleted: false,
      deletedAt: null,
      deletedBy: null,
    }),
    auth(),
  ]);
  await checkFileDeletion(scope, request, deletion.o);
  assert.equal(
    new URL(deletion.calls[0].url, 'http://localhost').searchParams.has('fileKind'),
    false
  );
  const classification = harness([json({ receipt: svgFile }), auth()]);
  assert.equal(
    (await readFileClassification(scope, request, classification.o))?.file.format,
    'cora-saved-svg-file-v1'
  );
  assert.match(classification.calls[0].url, /fileKind=svg/);
});
test('SVG late scope and abort discard save/list/status/ZIP responses without repeat POST or delivery', async () => {
  const scope = { ...s, fileKind: 'svg' as const },
    svgFile = {
      ...newFile,
      format: 'cora-saved-svg-file-v1' as const,
      filename: 'cora-project-1-v2-svg.zip',
    },
    request = { ...req, fileKind: 'svg' as const };
  for (const operation of [retainFileRequest, checkFileRequest])
    for (const aborting of [true, false]) {
      const h = harness([json({ receipt: svgFile }), auth()]),
        abort = new AbortController();
      let live = true,
        finish!: (r: Response) => void,
        entered!: () => void;
      const waiting = new Promise<void>(r => (entered = r));
      const p = operation(request, {
        ...h.o,
        signal: abort.signal,
        current: () => live,
        fetcher: (async () => {
          entered();
          return new Promise<Response>(r => (finish = r));
        }) as typeof fetch,
      });
      await waiting;
      if (aborting) abort.abort();
      else live = false;
      finish(json({ receipt: svgFile }));
      assert.equal(await p, null);
      assert.equal(h.saved.length, 0);
    }
  const mixed = harness([json({ receipt: newFile })]);
  await assert.rejects(checkFileRequest(request, mixed.o));
  assert.equal(mixed.calls.length, 1);
  assert.equal(validFileRequest({ ...request, fileKind: 'png' }, scope), false);
});
test('explicit prepare checks saved source and fresh session; stable request is separate from one render-and-save POST', async () => {
  const h = harness([json(check), auth(), json({ receipt: newFile }), auth()]);
  const r = await prepareFileRequest(s, h.o);
  assert.ok(r);
  assert.ok(validFileRequest(r, s));
  assert.equal(h.calls.length, 2);
  assert.equal((await retainFileRequest(r, h.o)) instanceof Object, true);
  assert.equal(h.calls.length, 4);
  const b = JSON.parse(h.calls[2].init!.body as string);
  assert.deepEqual(b, { ...r, action: 'render-and-save', confirm: true });
  assert.equal(h.calls.filter(x => x.init?.method === 'POST').length, 1);
});
test('ambiguous or failed storage never retries; explicit GET request status has no render and permits original stored version', async () => {
  const h = harness([json({ error: 'failed' }, 500)]);
  await assert.rejects(retainFileRequest(req, h.o), /failed/);
  assert.equal(h.calls.length, 1);
  const rejected = harness([json({ error: 'blocked' }, 409)]);
  await assert.rejects(retainFileRequest(req, rejected.o), FileStorageRejected);
  assert.equal(rejected.calls.length, 1);
  for (const receipt of [newFile, null]) {
    const c = harness([json({ receipt }), auth()]);
    assert.deepEqual(await checkFileRequest(req, c.o), { receipt });
    assert.equal(c.calls.length, 2);
    assert.match(c.calls[0].url, /requestId=request-1.*version=2.*snapshotHash=/);
    assert.ok(c.calls.every(x => !x.init?.method));
  }
  const changed = harness([json({ receipt: file })]);
  await assert.rejects(checkFileRequest(req, changed.o));
});
test('scoped list validates records/count and fresh actor; no list result appears after account change', async () => {
  const h = harness([json({ items: [file], total: 31 }), auth()]);
  assert.deepEqual(await listSavedFiles(s, h.o), { items: [file], total: 31 });
  assert.match(h.calls[0].url, /projectId=project-1/);
  for (const rs of [
    [json({ items: [{ ...file, clientId: 'other' }], total: 1 })],
    [json({ items: [file], total: 0 })],
    [json({ items: [file], total: 1 }), json({ user: { id: 'other' } })],
  ]) {
    const c = harness(rs);
    await assert.rejects(listSavedFiles(s, c.o));
  }
});
test('stored old-v ZIP is byte-hashed and rechecks current metadata and browser actor; no render POST', async () => {
  const h = harness([packed(), json({ receipt: { ...file, currentProjectVersion: 3 } }), auth()]),
    original = h.o.fetcher;
  h.o.fetcher = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    assert.equal(this, undefined, 'native fetch must not receive context object as this');
    return original(input, init);
  } as typeof fetch;
  assert.equal(await downloadStoredFile(s, file, h.o), true);
  assert.equal(h.saved.length, 1);
  assert.equal(h.calls.length, 3);
  assert.match(h.calls[1].url, /metadata=1/);
  assert.ok(h.calls.every(x => !x.init?.method));
});
test('wrong byte hash/identity/current grants/new cookie discard stored files without repair or retry', async () => {
  const broken = packed();
  broken.arrayBuffer = async () => new Uint8Array([80, 75, 3, 4, 2]).buffer;
  for (const rs of [
    [broken],
    [packed(), json({ error: 'revoked' }, 404)],
    [packed(), json({ receipt: { ...file, sha256: 'b'.repeat(64) } })],
    [packed(), json({ receipt: file }), json({ user: { id: 'another' } })],
  ]) {
    const h = harness(rs);
    await assert.rejects(downloadStoredFile(s, file, h.o));
    assert.equal(h.saved.length, 0);
    assert.ok(h.calls.length <= 3);
  }
});
test('late scope changes and abort discard every library request boundary including byte and session decoding', async () => {
  const operations = [
    { rs: () => [json({ items: [file], total: 1 }), auth()], run: listSavedFiles },
    { rs: () => [json(check), auth()], run: prepareFileRequest },
    {
      rs: () => [json({ receipt: newFile }), auth()],
      run: (scope: typeof s, o: any) => retainFileRequest(req, o),
    },
    {
      rs: () => [json({ receipt: newFile }), auth()],
      run: (scope: typeof s, o: any) => checkFileRequest(req, o),
    },
    {
      rs: () => [packed(), json({ receipt: file }), auth()],
      run: (scope: typeof s, o: any) => downloadStoredFile(scope, file, o),
    },
  ];
  for (const op of operations)
    for (let step = 0; step < op.rs().length; step++)
      for (const aborting of [false, true]) {
        const h = harness(op.rs()),
          abort = new AbortController();
        let live = true,
          resolve!: (v: Response) => void,
          entered!: () => void,
          n = 0;
        const waiting = new Promise<void>(r => (entered = r));
        const fetcher = (async (input, init) => {
          const v = await h.o.fetcher(input, init);
          if (n++ === step) {
            entered();
            return new Promise<Response>(r => (resolve = () => r(v)));
          }
          return v;
        }) as typeof fetch;
        const p = op.run(s, { ...h.o, signal: abort.signal, current: () => live, fetcher });
        await waiting;
        if (aborting) abort.abort();
        else live = false;
        resolve(null!);
        const value = await p;
        assert.ok(value === null || value === false);
        assert.equal(h.saved.length, 0);
        assert.equal(h.calls.length, step + 1);
      }
  for (const boundary of ['bytes', 'metadata', 'session']) {
    const h = harness([packed(), json({ receipt: file }), auth()]);
    let live = true,
      finish!: (v: any) => void,
      entered!: () => void;
    const waiting = new Promise<void>(r => (entered = r)),
      original = h.o.fetcher;
    let i = 0;
    h.o.fetcher = (async (input, init) => {
      const r = await original(input, init);
      if (i++ === ['bytes', 'metadata', 'session'].indexOf(boundary)) {
        if (boundary === 'bytes')
          r.arrayBuffer = () => {
            entered();
            return new Promise(res => (finish = res));
          };
        else
          r.json = () => {
            entered();
            return new Promise(res => (finish = res));
          };
      }
      return r;
    }) as typeof fetch;
    const p = downloadStoredFile(s, file, { ...h.o, current: () => live });
    await waiting;
    live = false;
    finish(
      boundary === 'bytes'
        ? bytes.buffer
        : boundary === 'metadata'
          ? { receipt: file }
          : { user: { id: s.actorId } }
    );
    assert.equal(await p, false);
    assert.equal(h.saved.length, 0);
  }
});
test('invalid source, invalid saved pending request, and blocked callers do not render', async () => {
  assert.equal(validFileRequest({ ...req, actorId: 'another' }, s), false);
  assert.equal(validFileRequest({ ...req, requestId: '../oops' }, s), false);
  const h = harness([json({ ...check, projectVersion: 1 })]);
  await assert.rejects(prepareFileRequest(s, h.o));
  assert.equal(h.calls.length, 1);
  const b = harness([]);
  assert.equal(await listSavedFiles(s, { ...b.o, current: () => false }), null);
  assert.equal(await downloadStoredFile(s, file, { ...b.o, current: () => false }), false);
  assert.equal(b.calls.length, 0);
});

test('confirmed deletion binds original file/hash, checks current rights/session, sends one POST and verifies fresh browser actor', async () => {
  const { fileDeletionRequest, deleteStoredFile, validFileDeletionRequest } =
    await import('@/features/library/services/saved-file-library');
  const r = fileDeletionRequest(s, file),
    status = {
      format: 'cora-file-deletion-status-v1',
      clientId: s.clientId,
      projectId: s.projectId,
      fileId: file.id,
      sha256: file.sha256,
      deleted: false,
      deletedAt: null,
      deletedBy: null,
    };
  assert.equal(validFileDeletionRequest(r, { ...s, version: 3 }), true);
  assert.equal(validFileDeletionRequest(r, { ...s, actorId: 'other' }), false);
  const done = {
    deleted: true,
    fileId: file.id,
    deletedAt: '2026-10-12T01:00:00Z',
    deletedBy: s.actorId,
    reused: false,
  };
  const h = harness([json(status), auth(), json(done), auth()]);
  assert.deepEqual(await deleteStoredFile(s, r, h.o), { deleted: true, deletedAt: done.deletedAt });
  assert.equal(h.calls.length, 4);
  assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  assert.deepEqual(JSON.parse(h.calls[2].init!.body as string), {
    action: 'delete-stored-file',
    confirm: true,
    actorId: s.actorId,
    clientId: s.clientId,
    projectId: s.projectId,
    fileId: file.id,
    sha256: sha,
  });
});
test('uncertain deletion uses only explicit positive GET; saved/404/wrong identity/account never imply deletion or automatic retry', async () => {
  const { fileDeletionRequest, deleteStoredFile, checkFileDeletion } =
      await import('@/features/library/services/saved-file-library'),
    r = fileDeletionRequest(s, file);
  const status = {
    format: 'cora-file-deletion-status-v1',
    clientId: s.clientId,
    projectId: s.projectId,
    fileId: file.id,
    sha256: sha,
    deleted: false,
    deletedAt: null,
    deletedBy: null,
  };
  const h = harness([json(status), auth(), json({ error: 'uncertain' }, 500)]);
  await assert.rejects(deleteStoredFile(s, r, h.o), /uncertain/);
  assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  const saved = harness([json(status), auth()]);
  assert.deepEqual(await checkFileDeletion(s, r, saved.o), { deleted: false, deletedAt: null });
  assert.ok(saved.calls.every(c => !c.init?.method));
  const gone = {
      ...status,
      deleted: true,
      deletedAt: '2026-10-12T01:00:00Z',
      deletedBy: s.actorId,
    },
    g = harness([json(gone), auth()]);
  assert.equal((await deleteStoredFile(s, r, g.o))?.deleted, true);
  assert.equal(g.calls.length, 2);
  assert.ok(g.calls.every(c => !c.init?.method));
  for (const rs of [
    [json({ error: 'not found' }, 404)],
    [json({ ...gone, fileId: 'another' })],
    [json({ ...gone, deletedAt: null })],
    [json(status), json({ user: { id: 'other' } })],
  ]) {
    const b = harness(rs);
    await assert.rejects(checkFileDeletion(s, r, b.o));
    assert.ok(b.calls.every(c => !c.init?.method));
  }
  const rejected = harness([json(status), auth(), json({ error: 'denied' }, 404)]);
  await assert.rejects(deleteStoredFile(s, r, rejected.o), FileStorageRejected);
});
test('deletion late scope/abort discards results at every boundary and cannot send a later POST', async () => {
  const { fileDeletionRequest, deleteStoredFile, checkFileDeletion } =
      await import('@/features/library/services/saved-file-library'),
    r = fileDeletionRequest(s, file),
    status = {
      format: 'cora-file-deletion-status-v1',
      clientId: s.clientId,
      projectId: s.projectId,
      fileId: file.id,
      sha256: sha,
      deleted: false,
      deletedAt: null,
      deletedBy: null,
    },
    done = {
      deleted: true,
      fileId: file.id,
      deletedAt: '2026-10-12T01:00:00Z',
      deletedBy: s.actorId,
      reused: false,
    };
  for (const run of [deleteStoredFile, checkFileDeletion])
    for (let step = 0; step < (run === deleteStoredFile ? 4 : 2); step++)
      for (const aborting of [true, false]) {
        const h = harness([json(status), auth(), json(done), auth()]),
          abort = new AbortController();
        let live = true,
          n = 0,
          finish!: (v: Response) => void,
          entered!: () => void;
        const waiting = new Promise<void>(r => (entered = r));
        const p = run(s, r, {
          ...h.o,
          signal: abort.signal,
          current: () => live,
          fetcher: (async (input, init) => {
            const response = await h.o.fetcher(input, init);
            if (n++ === step) {
              entered();
              return new Promise<Response>(r => (finish = () => r(response)));
            }
            return response;
          }) as typeof fetch,
        });
        await waiting;
        if (aborting) abort.abort();
        else live = false;
        finish(null!);
        assert.equal(await p, null);
        assert.equal(h.calls.length, step + 1);
      }
});

test('classification and exact filters validate canonical metadata; wrong scope, corrupt metadata and changed browser are rejected', async () => {
  const org = {
      folder: '교육',
      tags: ['확인'],
      version: 1,
      updatedAt: '2026-10-12T01:00:00Z',
      updatedBy: s.actorId,
    },
    classified = { ...file, organization: org, canManage: true };
  const h = harness([json({ items: [classified], total: 31 }), auth()]);
  assert.equal((await listSavedFiles(s, h.o, { folder: ' 교육 ', tag: '확인' }))?.total, 31);
  assert.equal(new URL(h.calls[0].url, 'http://localhost').searchParams.get('folder'), '교육');
  assert.equal(new URL(h.calls[0].url, 'http://localhost').searchParams.get('tag'), '확인');
  for (const organization of [
    { ...org, version: 0 },
    { ...org, tags: ['확인', '확인'] },
    { ...org, updatedBy: null },
    { ...org, folder: ' 교육 ' },
  ]) {
    const bad = harness([json({ items: [{ ...classified, organization }], total: 1 })]);
    await assert.rejects(listSavedFiles(s, bad.o));
    assert.equal(bad.calls.length, 1);
  }
  const invalid = harness([]);
  await assert.rejects(listSavedFiles(s, invalid.o, { tag: '' }));
  assert.equal(invalid.calls.length, 0);
});
test('classification edit reads current file and actor before one CAS POST; immutable file version survives newer project version', async () => {
  const { fileClassificationRequest, classifyStoredFile } =
      await import('@/features/library/services/saved-file-library'),
    org = { folder: '', tags: [], version: 0, updatedAt: null, updatedBy: null },
    current = { ...file, currentProjectVersion: 3, organization: org, canManage: true },
    r = fileClassificationRequest(s, current, { folder: '  교육 ', tags: [' 확인 ', '확인'] });
  assert.deepEqual(r.organization, { folder: '교육', tags: ['확인'] });
  const next = {
    ...r.organization,
    version: 1,
    updatedAt: '2026-10-12T01:00:00Z',
    updatedBy: s.actorId,
  };
  const h = harness([
    json({ receipt: current }),
    auth(),
    json({ fileId: file.id, organization: next, changed: true }),
    auth(),
  ]);
  assert.deepEqual(await classifyStoredFile(s, r, h.o), { organization: next, changed: true });
  assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  assert.equal(h.calls.length, 4);
  const b = JSON.parse(h.calls[2].init!.body as string);
  assert.equal(b.expectedVersion, 0);
  assert.equal(b.fileId, file.id);
  assert.equal(b.sha256, sha);
  assert.equal('version' in b, false);
  assert.equal('projectVersion' in b, false);
});
test('classification stale CAS/no management/new browser fails before POST; uncertain save only supports explicit metadata GET', async () => {
  const {
      fileClassificationRequest,
      classifyStoredFile,
      readFileClassification,
      validFileClassificationRequest,
    } = await import('@/features/library/services/saved-file-library'),
    org = { folder: '', tags: [], version: 0, updatedAt: null, updatedBy: null },
    current = { ...file, organization: org, canManage: true },
    r = fileClassificationRequest(s, current, { folder: '교육', tags: [] });
  assert.equal(validFileClassificationRequest(r, { ...s, version: 3 }), true);
  assert.equal(validFileClassificationRequest({ ...r, actorId: 'other' }, s), false);
  assert.equal(
    validFileClassificationRequest({ ...r, organization: { folder: ' 교육 ', tags: [] } }, s),
    false
  );
  for (const rs of [
    [json({ receipt: { ...current, canManage: false } }), auth()],
    [
      json({
        receipt: {
          ...current,
          organization: {
            ...org,
            version: 1,
            updatedBy: s.actorId,
            updatedAt: '2026-10-12T01:00:00Z',
          },
        },
      }),
      auth(),
    ],
    [json({ receipt: current }), json({ user: { id: 'other' } })],
  ]) {
    const h = harness(rs);
    await assert.rejects(classifyStoredFile(s, r, h.o));
    assert.ok(h.calls.every(c => c.init?.method !== 'POST'));
  }
  const lost = harness([json({ receipt: current }), auth(), json({ error: 'uncertain' }, 500)]);
  await assert.rejects(classifyStoredFile(s, r, lost.o), /uncertain/);
  assert.equal(lost.calls.filter(c => c.init?.method === 'POST').length, 1);
  const read = harness([json({ receipt: current }), auth()]);
  assert.equal((await readFileClassification(s, r, read.o))?.organization.version, 0);
  assert.ok(read.calls.every(c => !c.init?.method));
  const gone = harness([json({ error: 'not found' }, 404)]);
  await assert.rejects(readFileClassification(s, r, gone.o));
  assert.equal(gone.calls.length, 1);
});
test('classification response mismatch and late scope/abort are discarded at every boundary without a retry', async () => {
  const { fileClassificationRequest, classifyStoredFile } =
      await import('@/features/library/services/saved-file-library'),
    org = { folder: '', tags: [], version: 0, updatedAt: null, updatedBy: null },
    current = { ...file, organization: org, canManage: true },
    r = fileClassificationRequest(s, current, { folder: '교육', tags: [] }),
    next = {
      ...r.organization,
      version: 1,
      updatedAt: '2026-10-12T01:00:00Z',
      updatedBy: s.actorId,
    },
    done = { fileId: file.id, organization: next, changed: true };
  for (const patch of [
    { fileId: 'another' },
    { organization: { ...next, version: 2 } },
    { organization: { ...next, updatedBy: 'other' } },
    { organization: { ...next, folder: 'wrong' } },
    { changed: false },
  ]) {
    const h = harness([json({ receipt: current }), auth(), json({ ...done, ...patch })]);
    await assert.rejects(classifyStoredFile(s, r, h.o));
    assert.equal(h.calls.filter(c => c.init?.method === 'POST').length, 1);
  }
  for (let step = 0; step < 4; step++)
    for (const aborting of [true, false]) {
      const h = harness([json({ receipt: current }), auth(), json(done), auth()]),
        abort = new AbortController();
      let live = true,
        n = 0,
        finish!: (v: Response) => void,
        entered!: () => void;
      const waiting = new Promise<void>(res => (entered = res));
      const p = classifyStoredFile(s, r, {
        ...h.o,
        signal: abort.signal,
        current: () => live,
        fetcher: (async (input, init) => {
          const response = await h.o.fetcher(input, init);
          if (n++ === step) {
            entered();
            return new Promise<Response>(res => (finish = () => res(response)));
          }
          return response;
        }) as typeof fetch,
      });
      await waiting;
      if (aborting) abort.abort();
      else live = false;
      finish(null!);
      assert.equal(await p, null);
      assert.equal(h.calls.length, step + 1);
    }
});

test('brand library lists multiple project identities with exact filters and fresh actor, without a project query', async () => {
  const { listBrandSavedFiles, storedFileScope } =
      await import('@/features/library/services/saved-file-library'),
    brand = { actorId: s.actorId, clientId: s.clientId },
    second = {
      ...file,
      id: 'file-2',
      projectId: 'project-2',
      currentProjectVersion: 3,
      filename: 'cora-project-2-v1-video.zip',
    };
  const h = harness([json({ total: 31, items: [file, second] }), auth()]);
  assert.deepEqual(await listBrandSavedFiles(brand, h.o, { folder: ' 교육 ', tag: ' 확인 ' }), {
    total: 31,
    items: [file, second],
  });
  const q = new URL(h.calls[0].url, 'http://local').searchParams;
  assert.equal(q.has('projectId'), false);
  assert.equal(q.get('clientId'), s.clientId);
  assert.equal(q.get('folder'), '교육');
  assert.equal(q.get('tag'), '확인');
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every(c => !c.init?.method));
  assert.deepEqual(storedFileScope(brand, second), {
    ...brand,
    projectId: 'project-2',
    version: 3,
  });
});
test('brand library rejects mixed clients, duplicate files, corrupt identity/count and changed session without writes', async () => {
  const { listBrandSavedFiles, storedFileScope } =
      await import('@/features/library/services/saved-file-library'),
    brand = { actorId: s.actorId, clientId: s.clientId };
  for (const value of [
    { total: 1, items: [{ ...file, clientId: 'other' }] },
    { total: 2, items: [file, file] },
    { total: 1, items: [{ ...file, projectId: '../bad' }] },
    { total: 1, items: [{ ...file, filename: 'cora-another-v1-video.zip' }] },
    { total: 0, items: [file] },
    { total: 1, items: [{ ...file, sha256: 'broken' }] },
    { total: 31, items: Array.from({ length: 31 }, (_, n) => ({ ...file, id: 'file-' + n })) },
  ]) {
    const h = harness([json(value)]);
    await assert.rejects(listBrandSavedFiles(brand, h.o));
    assert.equal(h.calls.length, 1);
  }
  const changed = harness([json({ total: 1, items: [file] }), json({ user: { id: 'other' } })]);
  await assert.rejects(listBrandSavedFiles(brand, changed.o));
  assert.equal(changed.calls.length, 2);
  const invalid = harness([]);
  await assert.rejects(listBrandSavedFiles({ ...brand, actorId: 'bad/id' }, invalid.o));
  await assert.rejects(listBrandSavedFiles(brand, invalid.o, { tag: '' }));
  assert.throws(() => storedFileScope(brand, { ...file, clientId: 'other' }));
  assert.equal(invalid.calls.length, 0);
});
test('brand list late account/brand scope and abort discard both request boundaries with no retry', async () => {
  const { listBrandSavedFiles } = await import('@/features/library/services/saved-file-library'),
    brand = { actorId: s.actorId, clientId: s.clientId };
  for (let step = 0; step < 2; step++)
    for (const aborting of [true, false]) {
      const h = harness([json({ total: 1, items: [file] }), auth()]),
        abort = new AbortController();
      let live = true,
        n = 0,
        finish!: (v: any) => void,
        entered!: () => void;
      const waiting = new Promise<void>(r => (entered = r)),
        original = h.o.fetcher;
      const p = listBrandSavedFiles(brand, {
        ...h.o,
        signal: abort.signal,
        current: () => live,
        fetcher: (async (input, init) => {
          const r = await original(input, init);
          if (n++ === step) {
            entered();
            return new Promise<Response>(resolve => (finish = () => resolve(r)));
          }
          return r;
        }) as typeof fetch,
      });
      await waiting;
      if (aborting) abort.abort();
      else live = false;
      finish(null);
      assert.equal(await p, null);
      assert.equal(h.calls.length, step + 1);
    }
  const blocked = harness([]);
  assert.equal(await listBrandSavedFiles(brand, { ...blocked.o, current: () => false }), null);
  assert.equal(blocked.calls.length, 0);
  const failed = harness([json({ error: 'revoked' }, 404)]);
  await assert.rejects(listBrandSavedFiles(brand, failed.o));
  assert.equal(failed.calls.length, 1);
});
test('brand-derived scope delivers original file bytes using current metadata and session without generating', async () => {
  const { storedFileScope } = await import('@/features/library/services/saved-file-library'),
    brand = { actorId: s.actorId, clientId: s.clientId },
    scope = storedFileScope(brand, file),
    h = harness([packed(), json({ receipt: { ...file, currentProjectVersion: 4 } }), auth()]);
  assert.equal(await downloadStoredFile(scope, file, h.o), true);
  assert.equal(h.saved.length, 1);
  assert.ok(h.calls.every(c => !c.init?.method));
  assert.ok(
    h.calls
      .filter(c => c.url.startsWith('/api/cora/production-files'))
      .every(c => new URL(c.url, 'http://local').searchParams.get('projectId') === file.projectId)
  );
  const changed = harness([packed(), json({ receipt: file }), json({ user: { id: 'other' } })]);
  await assert.rejects(downloadStoredFile(scope, file, changed.o));
  assert.equal(changed.saved.length, 0);
});
