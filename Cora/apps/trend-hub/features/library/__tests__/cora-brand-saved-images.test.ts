import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  listBrandSavedImages,
  type BrandImagePage,
} from '@/features/brands/services/brand-saved-images';
import {
  inspectSavedImages,
  type SavedImageSource,
} from '@/features/library/services/saved-image-download';
const scope = { actorId: 'actor-1', clientId: 'client-1' },
  item = {
    projectId: 'project-1',
    projectVersion: 2,
    title: '한글 사진',
    updatedAt: '2026-10-12T10:00:00Z',
    status: 'available' as const,
    assetCount: 1,
    referenceCount: 2,
    bytes: 70,
    snapshotHash: 'a'.repeat(64),
  },
  page: BrandImagePage = {
    format: 'cora-brand-saved-images-v1',
    clientId: scope.clientId,
    total: 1,
    items: [item],
    nextCursor: null,
    search: '',
    policy: {
      originalUploadRecovered: false,
      imageDecodeQualityVerified: false,
      includesEmptyContents: true,
      unscopedCorruptRowsIncluded: false,
      frozenSnapshot: false,
      pageSize: 10,
      order: 'registration_desc',
    },
  };
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
function h(responses = [json(page), json({ user: { id: scope.actorId } })]) {
  const calls: string[] = [],
    ac = new AbortController();
  let live = true;
  return {
    calls,
    ac,
    change: () => (live = false),
    o: {
      signal: ac.signal,
      current: () => live,
      fetcher: async function (this: unknown, input, init) {
        assert.equal(this, undefined);
        assert.equal(init?.cache, 'no-store');
        assert.ok(init?.signal);
        calls.push(String(input));
        return responses.shift()!;
      } as typeof fetch,
    },
  };
}
test('explicit brand list uses literal title search and cursor without project/version, validates current browser actor and native fetch binding', async () => {
  const p = { ...page, search: '사진' },
    f = h([json(p), json({ user: { id: scope.actorId } })]);
  assert.deepEqual(
    await listBrandSavedImages(scope, f.o, { search: ' 사진 ', cursor: 'scopeCursor' }),
    p
  );
  const url = new URL(f.calls[0], 'http://local');
  assert.equal(url.searchParams.get('search'), '사진');
  assert.equal(url.searchParams.get('cursor'), 'scopeCursor');
  assert.equal(url.searchParams.get('format'), 'brand-image-source');
  assert.equal(url.searchParams.has('version'), false);
  assert.equal(url.searchParams.has('projectId'), false);
  assert.equal(f.calls[1], '/api/cora/session');
});
test('empty and unavailable are distinct valid pages; malformed scope/count/hash/policy/duplicate/unsafe row fails before session', async () => {
  for (const items of [
    [],
    [{ ...item, status: 'empty', assetCount: 0, referenceCount: 0, bytes: 0 }],
    [
      {
        projectId: item.projectId,
        projectVersion: 2,
        title: item.title,
        updatedAt: item.updatedAt,
        status: 'unavailable',
        reason: 'invalid_saved_images',
      },
    ],
  ]) {
    const p = { ...page, items, total: items.length },
      f = h([json(p), json({ user: { id: scope.actorId } })]);
    assert.deepEqual(await listBrandSavedImages(scope, f.o), p);
  }
  for (const p of [
    { ...page, clientId: 'other' },
    { ...page, total: 0 },
    { ...page, policy: { ...page.policy, originalUploadRecovered: true } },
    { ...page, items: [{ ...item, projectId: '../other' }] },
    { ...page, items: [{ ...item, projectVersion: 0 }] },
    { ...page, items: [{ ...item, snapshotHash: 'bad' }] },
    { ...page, items: [{ ...item, bytes: 20_000_001 }] },
    { ...page, items: [{ ...item, referenceCount: 157 }] },
    { ...page, items: [{ ...item, updatedAt: 'not-a-date' }] },
    { ...page, items: [{ ...item, status: 'empty' }] },
    { ...page, total: 2, items: [item, item] },
    { ...page, nextCursor: 'invalid/' },
  ]) {
    const f = h([json(p)]);
    await assert.rejects(listBrandSavedImages(scope, f.o), /範囲|범위/);
    assert.equal(f.calls.length, 1);
  }
});
test('HTTP or fresh-session failures clear the list and never retry automatically', async () => {
  for (const status of [400, 401, 404, 409, 500]) {
    const f = h([json({ error: '목록 차단' }, status)]);
    await assert.rejects(listBrandSavedImages(scope, f.o), /목록 차단/);
    assert.equal(f.calls.length, 1);
  }
  for (const auth of [
    json({ user: { id: 'new-actor' } }),
    json({ user: null }),
    json({ error: '로그아웃' }, 401),
  ]) {
    const f = h([json(page), auth]);
    await assert.rejects(listBrandSavedImages(scope, f.o), /로그인 사용자/);
    assert.equal(f.calls.length, 2);
  }
  const f = h([new Response(JSON.stringify(page), { headers: { 'Content-Type': 'text/plain' } })]);
  await assert.rejects(listBrandSavedImages(scope, f.o), /응답/);
});
test('key change or abort after every metadata/session fetch or JSON await discards late results', async () => {
  for (const stage of [0, 1, 2, 3])
    for (const aborting of [false, true]) {
      let resume!: () => void, entered!: () => void;
      const gate = new Promise<void>(r => (entered = r)),
        hold = new Promise<void>(r => (resume = r)),
        f = h(),
        originalFetch = f.o.fetcher;
      let n = 0;
      const pause = async () => {
        if (n++ === stage) {
          entered();
          await hold;
        }
      };
      const fetcher = (async (input, init) => {
        const r = await originalFetch(input, init);
        await pause();
        const original = r.json.bind(r);
        r.json = async () => {
          const v = await original();
          await pause();
          return v;
        };
        return r;
      }) as typeof fetch;
      const pending = listBrandSavedImages(scope, { ...f.o, fetcher });
      await gate;
      if (aborting) f.ac.abort();
      else f.change();
      resume();
      assert.equal(await pending, null);
      assert.ok(f.calls.length <= 2);
    }
  const f = h();
  f.change();
  assert.equal(await listBrandSavedImages(scope, f.o), null);
  assert.equal(f.calls.length, 0);
});
test('too-long searches fail before work and valid ten-row pages preserve next cursor and whole count', async () => {
  const f = h();
  await assert.rejects(listBrandSavedImages(scope, f.o, { search: 'x'.repeat(81) }), /80자/);
  assert.equal(f.calls.length, 0);
  const p = {
      ...page,
      total: 25,
      items: Array.from({ length: 10 }, (_, i) => ({ ...item, projectId: 'project-' + i })),
      nextCursor: 'boundCursor',
    },
    g = h([json(p), json({ user: { id: scope.actorId } })]);
  assert.deepEqual(await listBrandSavedImages(scope, g.o), p);
});
test('selected brand row hash must match the per-content source before it displays or allows a package', async () => {
  const source: SavedImageSource = {
      format: 'cora-saved-image-assets-v1',
      clientId: scope.clientId,
      projectId: item.projectId,
      projectVersion: 2,
      snapshotHash: item.snapshotHash,
      assets: [
        {
          name: 'images/image-001.png',
          mime: 'image/png',
          bytes: 70,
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
    },
    s = { ...scope, projectId: item.projectId, version: 2 };
  const f = h([json({ ...source, snapshotHash: 'c'.repeat(64) })]);
  await assert.rejects(
    inspectSavedImages(s, { ...f.o, expectedSnapshotHash: item.snapshotHash }),
    /브랜드 목록/
  );
  assert.equal(f.calls.length, 1);
  const g = h([json(source), json({ user: { id: scope.actorId } })]);
  assert.deepEqual(
    await inspectSavedImages(s, { ...g.o, expectedSnapshotHash: item.snapshotHash }),
    source
  );
  assert.equal(g.calls.length, 2);
});
