import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Draft, Project } from '@/features/card-editor/utils/model';
import { sampleBrief } from '@/features/card-editor/utils/model';
import { studioDraft } from '@/features/card-editor/utils/studio-draft';
import { requestDraftTextMeasurement } from '@/features/card-editor/utils/draft-text-measure-request';
const project = (): Project => ({
  id: 'saved',
  version: 1,
  createdAt: 'before',
  updatedAt: 'before',
  brief: { ...sampleBrief },
  idea: '방향',
  caption: '원문',
  origin: 'source-outline',
  postedUrl: '',
  workStatus: 'draft',
  reviewNotes: '',
  slides: [{ id: 'card', headline: '표지', body: '문안' }],
});
const result = {
  scope: 'custom-text-svg-bounds' as const,
  cards: [{ index: 0, slideId: 'card', texts: [] }],
};
const render = () => '<svg/>';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function setup() {
  const p = project(),
    d = studioDraft(p),
    urls: string[] = [];
  let actor = 'actor',
    saved = p,
    live = true;
  let measureCalls = 0;
  const fetcher: typeof fetch = async (url, options) => {
    urls.push(String(url));
    assert.equal(options?.method, 'GET');
    assert.equal(options?.cache, 'no-store');
    assert.equal(options?.credentials, 'same-origin');
    return new Response(
      JSON.stringify(
        String(url).endsWith('/session') ? { user: { id: actor } } : { project: saved }
      )
    );
  };
  const o = {
    signal: new AbortController().signal,
    current: () => live,
    fetcher,
    measure: async () => {
      measureCalls++;
      return result;
    },
  };
  return {
    p,
    d,
    urls,
    o,
    get calls() {
      return measureCalls;
    },
    actor: (s: string) => {
      actor = s;
    },
    saved: (s: Project) => {
      saved = s;
    },
    stale: () => {
      live = false;
    },
  };
}
test('explicit measure reads fresh actor and whole saved source before/after, GET4 only and original exact', async () => {
  const f = setup(),
    before = JSON.stringify([f.p, f.d]);
  assert.deepEqual(await requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), {
    projectVersion: 1,
    inspection: result,
  });
  assert.deepEqual(f.urls, [
    '/api/cora/session',
    '/api/cora/projects/saved',
    '/api/cora/projects/saved',
    '/api/cora/session',
  ]);
  assert.equal(f.calls, 1);
  assert.equal(JSON.stringify([f.p, f.d]), before);
});
test('unsaved/dirty and other actor reject before measuring; permission annotation is not saved source', async () => {
  await assert.rejects(
    requestDraftTextMeasurement('actor', studioDraft(project()), null, render, {
      signal: new AbortController().signal,
      current: () => true,
    }),
    /저장/
  );
  const f = setup();
  f.d.caption = '편집';
  await assert.rejects(requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), /저장본/);
  assert.equal(f.calls, 0);
  const g = setup();
  g.actor('other');
  await assert.rejects(requestDraftTextMeasurement('actor', g.d, g.p, render, g.o), /로그인/);
  assert.equal(g.calls, 0);
  const h = setup();
  h.saved({ ...h.p, access: 'editor', ownerEmail: 'annotation' } as Project);
  assert.ok(await requestDraftTextMeasurement('actor', h.d, h.p, render, h.o));
});
test('same version body, client or metadata change after measurement discards result', async () => {
  for (const edit of [
    (p: Project) => {
      p.caption = '다른 원문';
    },
    (p: Project) => {
      p.clientId = 'other';
    },
    (p: Project) => {
      p.updatedAt = 'same-v-change';
    },
    (p: Project) => {
      p.version = 2;
    },
  ]) {
    const f = setup();
    f.o.measure = async () => {
      const next = clone(f.p);
      edit(next);
      f.saved(next);
      return result;
    };
    await assert.rejects(requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), /저장본/);
    assert.equal(f.urls.length, 4);
  }
});
test('final session actor change refuses measured result; no automatic repeat', async () => {
  const f = setup();
  f.o.measure = async () => {
    f.actor('other');
    return result;
  };
  await assert.rejects(requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), /로그인/);
  assert.equal(f.urls.length, 5);
});
test('read fetch and JSON await generations discard late success before the next request', async () => {
  for (const stage of ['fetch', 'json']) {
    const f = setup();
    f.o.fetcher = async () => {
      f.urls.push('one');
      if (stage === 'fetch') {
        f.stale();
        return new Response('{}');
      }
      return {
        ok: true,
        json: async () => {
          f.stale();
          return { user: { id: 'actor' } };
        },
      } as Response;
    };
    assert.equal(await requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), null);
    assert.equal(f.urls.length, 1);
    assert.equal(f.calls, 0);
  }
});
test('whole local draft or project mutation during measure discards late success', async () => {
  for (const target of ['draft', 'project']) {
    const f = setup();
    f.o.measure = async () => {
      if (target === 'draft') f.d.caption = 'edit';
      else f.p.updatedAt = 'changed';
      return result;
    };
    assert.equal(await requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), null);
    assert.equal(f.urls.length, 2);
  }
});
test('late errors are silent on stale generation; current measurement errors recheck session once', async () => {
  const f = setup();
  f.o.measure = async () => {
    f.stale();
    throw Error('old');
  };
  assert.equal(await requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), null);
  assert.equal(f.urls.length, 2);
  const g = setup();
  g.o.measure = async () => {
    throw Error('current');
  };
  await assert.rejects(requestDraftTextMeasurement('actor', g.d, g.p, render, g.o), /current/);
  assert.equal(g.urls.length, 3);
});
test('revoked saved read and failure session change refuse without measurements or retries', async () => {
  const f = setup();
  f.o.fetcher = async (url, options) => {
    if (String(url).endsWith('/session'))
      return new Response(JSON.stringify({ user: { id: 'actor' } }));
    return new Response('{}', { status: 404 });
  };
  await assert.rejects(requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), /권한/);
  assert.equal(f.calls, 0);
  const g = setup();
  g.o.measure = async () => {
    g.actor('other');
    throw Error('hidden old detail');
  };
  await assert.rejects(requestDraftTextMeasurement('actor', g.d, g.p, render, g.o), /현재 로그인/);
});
test('aborted or stale before request makes no network or measurement', async () => {
  const f = setup(),
    ac = new AbortController();
  ac.abort();
  assert.equal(
    await requestDraftTextMeasurement('actor', f.d, f.p, render, { ...f.o, signal: ac.signal }),
    null
  );
  f.stale();
  assert.equal(await requestDraftTextMeasurement('actor', f.d, f.p, render, f.o), null);
  assert.equal(f.urls.length, 0);
});
test('null whole measurement yields no partial report or final fetch', async () => {
  const f = setup();
  const o = { ...f.o, measure: async () => null };
  assert.equal(await requestDraftTextMeasurement('actor', f.d, f.p, render, o), null);
  assert.equal(f.urls.length, 2);
});
