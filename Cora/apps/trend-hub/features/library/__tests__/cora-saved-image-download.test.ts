import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  inspectSavedImages,
  downloadSavedImages,
  type SavedImageSource,
} from '@/features/library/services/saved-image-download';
import { zip } from '@/features/card-editor/services/export';
const s = { actorId: 'actor-1', clientId: 'client-1', projectId: 'project-1', version: 2 };
const source: SavedImageSource = {
  format: 'cora-saved-image-assets-v1',
  clientId: s.clientId,
  projectId: s.projectId,
  projectVersion: 2,
  snapshotHash: 'a'.repeat(64),
  assets: [
    {
      name: 'images/image-001.png',
      mime: 'image/png',
      bytes: 4,
      sha256: 'b'.repeat(64),
      references: [{ slideId: 'one', slideIndex: 1, slot: 'logo', hidden: true }],
    },
  ],
  policy: {
    originalUploadRecovered: false,
    rendered: false,
    publishing: false,
    hosted: false,
    includesHiddenLayers: true,
    imageDecodeQualityVerified: false,
  },
};
const check = {
  format: 'cora-saved-image-check-v1',
  clientId: s.clientId,
  projectId: s.projectId,
  projectVersion: 2,
  snapshotHash: source.snapshotHash,
};
const bytes = zip([
    {
      name: 'fixture.txt',
      bytes: new TextEncoder().encode('transport fixture only; not image decode quality'),
    },
  ]),
  digest = createHash('sha256').update(bytes).digest('hex');
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
const pack = () =>
  new Response(bytes.buffer as ArrayBuffer, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="cora-project-1-v2-images.zip"',
      'X-Cora-Image-Snapshot': source.snapshotHash,
      'X-Cora-Package-SHA256': digest,
    },
  });
function h(responses = [json(check), pack(), json(check), json({ user: { id: s.actorId } })]) {
  const calls: string[] = [],
    saved: any[] = [];
  return {
    calls,
    saved,
    options: {
      signal: new AbortController().signal,
      current: () => true,
      save: (b: ArrayBuffer, f: string) => saved.push({ b, f }),
      fetcher: (async (input, init) => {
        assert.equal(init?.cache, 'no-store');
        assert.ok(init?.signal);
        calls.push(String(input));
        return responses.shift()!;
      }) as typeof fetch,
    },
  };
}
test('explicit inspection checks current session, exposes bounded hidden references, and performs no package request', async () => {
  const f = h([json(source), json({ user: { id: s.actorId } })]);
  assert.deepEqual(await inspectSavedImages(s, f.options), source);
  assert.equal(f.calls.length, 2);
  assert.match(f.calls[0], /version=2&format=image-source$/);
  assert.equal(f.calls[1], '/api/cora/session');
  assert.equal(f.saved.length, 0);
});
test('inspected empty assets remain an honest empty list and cannot download; malformed metadata never displays', async () => {
  const empty = { ...source, assets: [] },
    f = h([json(empty), json({ user: { id: s.actorId } })]);
  assert.deepEqual(await inspectSavedImages(s, f.options), empty);
  await assert.rejects(downloadSavedImages(s, empty, f.options), /없습니다/);
  assert.equal(f.calls.length, 2);
  for (const bad of [
    { ...source, projectVersion: 1 },
    { ...source, policy: { ...source.policy, originalUploadRecovered: true } },
    { ...source, assets: [{ ...source.assets[0], name: '../private.png' }] },
    { ...source, assets: [{ ...source.assets[0], bytes: 20_000_001 }] },
    {
      ...source,
      assets: [
        { ...source.assets[0], references: [{ ...source.assets[0].references[0], hidden: 'yes' }] },
      ],
    },
  ]) {
    const f = h([json(bad)]);
    await assert.rejects(inspectSavedImages(s, f.options));
    assert.equal(f.calls.length, 1);
  }
});
test('download checks selected source first, full declared ZIP SHA256, then exact hash and fresh browser actor', async () => {
  const f = h();
  assert.equal(await downloadSavedImages(s, source, f.options), true);
  assert.equal(f.calls.length, 4);
  assert.match(f.calls[0], /image-check$/);
  assert.match(f.calls[1], /image-package$/);
  assert.equal(f.calls[2], f.calls[0]);
  assert.equal(f.calls[3], '/api/cora/session');
  assert.deepEqual(new Uint8Array(f.saved[0].b), bytes);
  assert.equal(f.saved[0].f, 'cora-project-1-v2-images.zip');
});
test('changed selected source blocks before package; failure status never automatically retries', async () => {
  for (const first of [
    json({ ...check, snapshotHash: 'c'.repeat(64) }),
    json({ ...check, projectVersion: 3 }),
    json({ error: '삭제 또는 권한 해제' }, 404),
  ]) {
    const f = h([first]);
    await assert.rejects(downloadSavedImages(s, source, f.options));
    assert.equal(f.calls.length, 1);
    assert.equal(f.saved.length, 0);
  }
  for (const status of [400, 401, 404, 409, 500]) {
    const f = h([json(check), json({ error: '차단' }, status)]);
    await assert.rejects(downloadSavedImages(s, source, f.options));
    assert.equal(f.calls.length, 2);
    assert.equal(f.saved.length, 0);
  }
});
test('wrong kind/version/hash headers, ZIP signature, changed bytes and oversized responses block delivery', async () => {
  const cases = [
    new Response('x'),
    new Response(bytes, {
      headers: { ...Object.fromEntries(pack().headers), 'X-Cora-Image-Snapshot': 'c'.repeat(64) },
    }),
    new Response(bytes, {
      headers: { ...Object.fromEntries(pack().headers), 'X-Cora-Package-SHA256': '0'.repeat(64) },
    }),
    new Response(bytes, {
      headers: {
        ...Object.fromEntries(pack().headers),
        'Content-Disposition': 'attachment; filename="other.zip"',
      },
    }),
    new Response(new Uint8Array([1, 2, 3, 4]), { headers: pack().headers }),
    new Response(new Uint8Array(20_000_001), { headers: pack().headers }),
  ];
  for (const r of cases) {
    const f = h([json(check), r]);
    await assert.rejects(downloadSavedImages(s, source, f.options));
    assert.equal(f.calls.length, 2);
    assert.equal(f.saved.length, 0);
  }
});
test('post-byte edit, move/revocation and new browser session prevent download; inspection actor change prevents list', async () => {
  for (const last of [
    json({ ...check, snapshotHash: 'd'.repeat(64) }),
    json({ ...check, clientId: 'moved' }),
    json({ error: '철회' }, 404),
  ]) {
    const f = h([json(check), pack(), last]);
    await assert.rejects(downloadSavedImages(s, source, f.options));
    assert.equal(f.saved.length, 0);
    assert.equal(f.calls.length, 3);
  }
  for (const auth of [
    json({ user: { id: 'actor-2' } }),
    json({ user: null }),
    json({ error: '로그아웃' }, 401),
  ]) {
    const f = h([json(check), pack(), json(check), auth]);
    await assert.rejects(downloadSavedImages(s, source, f.options), /로그인 사용자/);
    assert.equal(f.saved.length, 0);
    const g = h([json(source), json({ user: { id: 'actor-2' } })]);
    await assert.rejects(inspectSavedImages(s, g.options));
  }
});
test('scope change or abort at every awaited response boundary discards metadata and bytes; blocked calls do no work', async () => {
  for (const inspect of [false, true])
    for (const step of inspect ? [0, 1] : [0, 1, 2, 3])
      for (const aborting of [false, true]) {
        const f = h(inspect ? [json(source), json({ user: { id: s.actorId } })] : undefined),
          ac = new AbortController();
        let live = true,
          n = 0,
          resolve!: (r: Response) => void,
          entered!: () => void;
        const waiting = new Promise<void>(r => (entered = r));
        const fetcher = (async (input, init) => {
          if (n++ === step) {
            f.calls.push(String(input));
            entered();
            return new Promise<Response>(r => (resolve = r));
          }
          return f.options.fetcher(input, init);
        }) as typeof fetch;
        const pending = inspect
          ? inspectSavedImages(s, { ...f.options, fetcher, signal: ac.signal, current: () => live })
          : downloadSavedImages(s, source, {
              ...f.options,
              fetcher,
              signal: ac.signal,
              current: () => live,
            });
        await waiting;
        if (aborting) ac.abort();
        else live = false;
        resolve(
          inspect
            ? step === 0
              ? json(source)
              : json({ user: { id: s.actorId } })
            : step === 1
              ? pack()
              : step === 3
                ? json({ user: { id: s.actorId } })
                : json(check)
        );
        assert.equal(await pending, inspect ? null : false);
        assert.equal(f.saved.length, 0);
        assert.equal(f.calls.length, step + 1);
      }
  const f = h();
  assert.equal(await inspectSavedImages(s, { ...f.options, current: () => false }), null);
  assert.equal(await downloadSavedImages(s, source, { ...f.options, current: () => false }), false);
  assert.equal(f.calls.length, 0);
});

test('fetch is called without helper-object this binding, matching native browser fetch', async () => {
  const f = h(),
    original = f.options.fetcher;
  const fetcher = async function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    assert.equal(this, undefined);
    return original(input, init);
  };
  assert.equal(
    await downloadSavedImages(s, source, { ...f.options, fetcher: fetcher as typeof fetch }),
    true
  );
  assert.equal(f.saved.length, 1);
});
