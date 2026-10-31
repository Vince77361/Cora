import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { outline, sampleBrief, ideasFor, type Project } from '@/features/card-editor/utils/model';
import { studioDraft } from '@/features/card-editor/utils/studio-draft';
import { inspectLogoLayout } from '@/features/card-editor/utils/logo-layout';
import {
  requestLogoLayout,
  logoLayoutSourceJSON,
} from '@/features/card-editor/utils/logo-layout-request';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const hash = async (s: string) => createHash('sha256').update(s).digest('hex');
function fixture(client?: string) {
  const p: Project = {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    id: randomUUID(),
    version: 3,
    createdAt: 'then',
    updatedAt: 'now',
    ...(client ? { clientId: client } : {}),
  };
  p.slides[0].layers = [
    {
      id: 'logo',
      type: 'logo',
      x: 10,
      y: 10,
      w: 100,
      h: 100,
      z: 0,
      src: 'data:image/png;base64,AAAA',
      locked: true,
    },
    { id: 'shape', type: 'shape', x: 15, y: 15, w: 40, h: 40, z: 1, radius: 0, fill: '#123456' },
    {
      id: 'hidden',
      type: 'logo',
      x: 15,
      y: 15,
      w: 100,
      h: 100,
      z: 2,
      src: 'data:image/png;base64,AAAA',
      hidden: true,
    },
  ];
  const actor = randomUUID(),
    draft = clone(studioDraft(p)),
    calls: { url: string; init?: RequestInit }[] = [];
  let source = clone(p),
    user: string = actor;
  const fetcher = (async (u: RequestInfo | URL, init?: RequestInit) => {
    const url = String(u);
    calls.push({ url, init });
    if (url.endsWith('/session')) return Response.json({ user: { id: user } });
    if (url.includes('?')) {
      const b = new URL(url, 'http://local').searchParams;
      return Response.json({
        actorId: b.get('actorId'),
        projectId: source.id,
        clientId: source.clientId ?? null,
        projectVersion: source.version,
        snapshotHash: b.get('snapshotHash'),
        inspection: inspectLogoLayout(source),
      });
    }
    return Response.json({ project: source });
  }) as typeof fetch;
  return {
    actor,
    p,
    draft,
    calls,
    fetcher,
    work: (v: Project) => (source = clone(v)),
    user: (v: string) => (user = v),
  };
}
const run = (
  f: ReturnType<typeof fixture>,
  o: Partial<Parameters<typeof requestLogoLayout>[3]> = {},
  p: Project | null = f.p
) =>
  requestLogoLayout(f.actor, f.draft, p, {
    current: () => true,
    signal: new AbortController().signal,
    fetcher: f.fetcher,
    hasher: hash,
    ...o,
  });
test('explicit saved inspection uses six GETs with actual full decoded JSON hash and preserves input', async () => {
  for (const client of [undefined, randomUUID()]) {
    const f = fixture(client),
      before = clone(f.draft),
      r = await run(f, { hasher: undefined });
    assert.equal(r?.snapshotHash, await hash(logoLayoutSourceJSON(f.p)));
    assert.deepEqual(r?.inspection, inspectLogoLayout(f.p));
    assert.deepEqual(f.draft, before);
    assert.equal(f.calls.length, 6);
    assert(
      f.calls.every(
        c =>
          c.init?.method === 'GET' &&
          c.init.credentials === 'same-origin' &&
          c.init.cache === 'no-store'
      )
    );
    const params = new URL(f.calls[3].url, 'http://local').searchParams;
    assert.equal(params.get('clientId'), client ?? '');
    assert.equal(params.get('version'), '3');
    assert.equal(params.get('actorId'), f.actor);
    assert.deepEqual(r?.inspection.cards[0].logos[0].overlapIds, ['shape']);
    assert.equal(r?.inspection.cards[0].logos[1].visible, false);
  }
});
test('unsaved, pre-aborted and obsolete requests issue no fetch', async () => {
  const f = fixture();
  await assert.rejects(run(f, {}, null), /저장/);
  const c = new AbortController();
  c.abort();
  assert.equal(await run(f, { signal: c.signal }), null);
  assert.equal(await run(f, { current: () => false }), null);
  assert.equal(f.calls.length, 0);
});
test('wrong actor and changed saved id version client or body refuse before inspection', async () => {
  for (const kind of ['actor', 'id', 'version', 'client', 'body']) {
    const f = fixture();
    if (kind === 'actor') f.user(randomUUID());
    else
      f.work({
        ...f.p,
        ...(kind === 'id'
          ? { id: randomUUID() }
          : kind === 'version'
            ? { version: 4 }
            : kind === 'client'
              ? { clientId: randomUUID() }
              : { caption: '같은 버전 다른 문안' }),
      });
    await assert.rejects(run(f));
    assert(!f.calls.some(c => c.url.includes('?')));
  }
});
test('unsaved draft changes are rejected without changing or substituting its contents', async () => {
  const f = fixture();
  f.draft.caption = '아직 저장하지 않은 문안';
  const before = clone(f.draft);
  await assert.rejects(run(f), /저장본/);
  assert.deepEqual(f.draft, before);
  assert(!f.calls.some(c => c.url.includes('?')));
});
test('forged report metadata card order logo identity or bounds is rejected exactly', async () => {
  for (const kind of ['actor', 'version', 'hash', 'cards', 'logo', 'bounds']) {
    const f = fixture(),
      fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
        const r = await f.fetcher(u, i);
        if (!String(u).includes('?')) return r;
        const b = await r.json();
        if (kind === 'actor') b.actorId = randomUUID();
        if (kind === 'version') b.projectVersion = 4;
        if (kind === 'hash') b.snapshotHash = '0'.repeat(64);
        if (kind === 'cards') b.inspection.cards.reverse();
        if (kind === 'logo') b.inspection.cards[0].logos[0].layerId = 'other';
        if (kind === 'bounds') b.inspection.cards[0].logos[0].bounds.x++;
        return Response.json(b);
      }) as typeof fetch;
    await assert.rejects(run(f, { fetcher }), /일치/);
    assert.equal(f.calls.filter(c => c.url.includes('?')).length, 1);
    assert.equal(f.calls.at(-1)?.url, '/api/cora/session');
  }
});
test('same version body changes or access loss after inspection prevent final delivery', async () => {
  for (const kind of ['body', 'access']) {
    const f = fixture();
    let inspected = false;
    const fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
      if (inspected && kind === 'access' && !String(u).endsWith('/session'))
        return new Response('{}', { status: 404 });
      const r = await f.fetcher(u, i);
      if (String(u).includes('?')) {
        inspected = true;
        if (kind === 'body') f.work({ ...f.p, reviewNotes: '같은 v 다른 기록' });
      }
      return r;
    }) as typeof fetch;
    await assert.rejects(run(f, { fetcher }));
    assert.equal(f.calls.filter(c => c.url.includes('?')).length, 1);
  }
});
test('actor change after success and after rejection is rechecked without retry', async () => {
  for (const failure of [false, true]) {
    const f = fixture(),
      fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
        const r = await f.fetcher(u, i);
        if (String(u).includes('?')) {
          f.user(randomUUID());
          return failure ? new Response('{}', { status: 409 }) : r;
        }
        return r;
      }) as typeof fetch;
    await assert.rejects(run(f, { fetcher }), /로그인/);
    assert.equal(f.calls.filter(c => c.url.includes('?')).length, 1);
  }
});
test('obsolete fetch success or error is discarded before response JSON is read', async () => {
  for (const failure of [false, true]) {
    const f = fixture();
    let current = true,
      jsonReads = 0;
    const fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
      const r = await f.fetcher(u, i);
      if (String(u).includes('?')) {
        current = false;
        if (failure) throw new Error('늦은 오류');
        return {
          ok: true,
          json: async () => {
            jsonReads++;
            return r.json();
          },
        } as Response;
      }
      return r;
    }) as typeof fetch;
    assert.equal(await run(f, { fetcher, current: () => current }), null);
    assert.equal(jsonReads, 0);
    assert.equal(f.calls.length, 4);
  }
});
test('JSON or hash waits recheck input generation and abort before further reads', async () => {
  for (const stage of ['json', 'hash', 'abort']) {
    const f = fixture(),
      c = new AbortController();
    let generation = 0;
    const start = generation;
    const fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
      const r = await f.fetcher(u, i);
      if (String(u).includes('?'))
        return {
          ok: true,
          json: async () => {
            const value = await r.json();
            if (stage === 'abort') c.abort();
            else if (stage === 'json') generation += 2;
            return value;
          },
        } as Response;
      return r;
    }) as typeof fetch;
    const hasher = async (s: string) => {
      const h = await hash(s);
      if (stage === 'hash') generation += 2;
      return h;
    };
    assert.equal(
      await run(f, { fetcher, hasher, current: () => generation === start, signal: c.signal }),
      null
    );
    assert.equal(f.calls.length, stage === 'hash' ? 2 : 4);
  }
});
test('current request failures recheck session but never retry inspection or mutate input', async () => {
  const f = fixture(),
    before = clone(f.draft),
    fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
      const r = await f.fetcher(u, i);
      if (String(u).includes('?')) throw new Error('명시 조회 실패');
      return r;
    }) as typeof fetch;
  await assert.rejects(run(f, { fetcher }), /명시 조회 실패/);
  assert.equal(f.calls.at(-1)?.url, '/api/cora/session');
  assert.equal(f.calls.filter(c => c.url.includes('?')).length, 1);
  assert.deepEqual(f.draft, before);
});
