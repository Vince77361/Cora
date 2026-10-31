import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  outline,
  sampleBrief,
  ideasFor,
  validateDraft,
  type Draft,
} from '@/features/card-editor/utils/model';
import { applyTemplate, type Template } from '@/features/card-editor/services/library';
import {
  captureTemplateLayout,
  templateLayoutChanges,
} from '@/features/card-editor/utils/template-layout';
import {
  requestTemplateLayout,
  changeTemplateMode,
  releaseTemplateLayout,
} from '@/features/card-editor/utils/template-layout-request';
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function fixture() {
  const actor = randomUUID(),
    base = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  base.slides[0].layers = [
    {
      id: 'text',
      type: 'text',
      x: 1,
      y: 2,
      w: 100,
      h: 60,
      z: 0,
      text: '별도 요소',
      fontSize: 20,
      color: '#123456',
      weight: 600,
      align: 'left',
    },
  ];
  const t: Template = {
    id: randomUUID(),
    name: '저장 설정',
    source: 'project',
    version: 1,
    created: 'now',
    updated: 'now',
    favorite: false,
    headline: '빈 제목 채움',
    body: '빈 본문 채움',
    slideCount: 2,
    design: { ratio: '1:1', template: 'bold', font: 'serif', textScale: 1.15 },
    styles: [
      { align: 'center', lineHeight: 1.75 },
      { align: 'left', imageFit: 'contain' },
    ],
  };
  const p = { ...base, id: randomUUID(), version: 1 };
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  let source = t,
    work = p,
    postError = false;
  let user: string = actor;
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    calls.push({ url: path, init });
    let value: unknown;
    if (path.endsWith('/session')) value = { user: { id: user } };
    else if (init?.method === 'POST') {
      if (postError) return new Response(JSON.stringify({ error: '명시 거부' }), { status: 409 });
      const b = JSON.parse(String(init.body));
      const { templateLayout: old, ...input } = validateDraft(b.draft);
      void old;
      value = {
        draft: validateDraft({
          ...applyTemplate(input, t),
          templateLayout: captureTemplateLayout(t, b.layoutMode),
        }),
        changes: [],
        scope: 'saved-design-and-card-settings',
      };
    } else if (path.includes('/projects/')) value = { project: work };
    else value = { clientId: null, templates: [source] };
    return new Response(JSON.stringify(value));
  }) as typeof fetch;
  return {
    actor,
    base,
    t,
    p,
    calls,
    fetcher,
    source: (v: Template) => (source = v),
    work: (v: typeof p) => (work = v),
    user: (id: string) => (user = id),
    error: () => (postError = true),
  };
}
const run = (
  f: ReturnType<typeof fixture>,
  opts?: {
    current?: () => boolean;
    signal?: AbortSignal;
    fetcher?: typeof fetch;
    unsaved?: boolean;
    mode?: 'strict' | 'flexible';
  }
) =>
  requestTemplateLayout(
    f.actor,
    f.base,
    { id: f.t.id, version: 1, mode: opts?.mode ?? 'strict' },
    opts?.unsaved ? null : { id: f.p.id, version: 1 },
    {
      current: opts?.current ?? (() => true),
      signal: opts?.signal ?? new AbortController().signal,
      fetcher: opts?.fetcher ?? f.fetcher,
    }
  );
test('saved work explicit choice checks full source and session before and after one POST; input remains exact', async () => {
  const f = fixture(),
    before = clone(f.base),
    d = await run(f);
  assert.equal(d?.templateLayout?.mode, 'strict');
  assert.equal(f.calls.filter(c => c.init?.method === 'GET').length, 7);
  assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 1);
  const body = JSON.parse(String(f.calls.find(c => c.init?.method === 'POST')!.init!.body));
  assert.equal(body.actorId, f.actor);
  assert.equal(body.templateVersion, 1);
  assert.equal(body.layoutMode, 'strict');
  assert.deepEqual(body.draft, validateDraft(before));
  assert.deepEqual(f.base, before);
  assert.deepEqual(
    d?.slides.map(x => [x.id, x.headline, x.body, x.layers]),
    before.slides.map(x => [x.id, x.headline, x.body, x.layers])
  );
  assert(f.calls.every(c => c.init?.credentials === 'same-origin' && c.init?.cache === 'no-store'));
});
test('unsaved work flexible selection uses five GET and one explicit POST with no project fetch or save', async () => {
  const f = fixture(),
    d = await run(f, { unsaved: true, mode: 'flexible' });
  assert.equal(d?.templateLayout?.mode, 'flexible');
  assert.equal(f.calls.length, 6);
  assert(!f.calls.some(c => c.url.includes('/projects/')));
});
test('changed actor before POST refuses; no apply request and no input mutation', async () => {
  const f = fixture(),
    before = clone(f.base);
  f.user(randomUUID());
  await assert.rejects(run(f), /로그인/);
  assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 0);
  assert.deepEqual(f.base, before);
});
test('input generation changes while fetch or JSON waits discard late success and late errors without retry', async () => {
  for (const stage of ['fetch', 'json', 'error']) {
    const f = fixture();
    let current = true;
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      const r = await f.fetcher(url, init);
      if (init?.method === 'POST') {
        if (stage === 'fetch') {
          current = false;
          return r;
        }
        if (stage === 'error') {
          current = false;
          throw new Error('늦은 오류');
        }
        return {
          ok: r.ok,
          json: async () => {
            current = false;
            return r.json();
          },
        } as Response;
      }
      return r;
    }) as typeof fetch;
    assert.equal(await run(f, { fetcher, current: () => current }), null);
    assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 1);
  }
});
test('abort before request and during response leaves input unchanged and stops subsequent reads', async () => {
  const f = fixture(),
    c = new AbortController();
  c.abort();
  assert.equal(await run(f, { signal: c.signal }), null);
  assert.equal(f.calls.length, 0);
  const g = fixture(),
    a = new AbortController(),
    fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
      const r = await g.fetcher(u, i);
      if (i?.method === 'POST') a.abort();
      return r;
    }) as typeof fetch;
  assert.equal(await run(g, { signal: a.signal, fetcher }), null);
  assert.equal(g.calls.length, 5);
  assert.equal(g.base.templateLayout, undefined);
});
test('selected source version and wrong client scope reject before apply', async () => {
  for (const kind of ['version', 'scope']) {
    const f = fixture();
    let fetcher = f.fetcher;
    if (kind === 'version') f.source({ ...f.t, version: 2 });
    else
      fetcher = (async (u: RequestInfo | URL, i?: RequestInit) =>
        String(u).includes('/library')
          ? new Response(JSON.stringify({ clientId: randomUUID(), templates: [f.t] }))
          : f.fetcher(u, i)) as typeof fetch;
    await assert.rejects(run(f, { fetcher }), /템플릿/);
    assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 0);
  }
});
test('full template or saved project changes after POST discard matching response; no second POST', async () => {
  for (const kind of ['source', 'project']) {
    const f = fixture(),
      fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
        const r = await f.fetcher(u, i);
        if (i?.method === 'POST') {
          if (kind === 'source') f.source({ ...f.t, body: '같은 버전 다른 원문' });
          else f.work({ ...f.p, caption: '같은 버전 다른 저장 본문' });
        }
        return r;
      }) as typeof fetch;
    await assert.rejects(run(f, { fetcher }), /바뀌어/);
    assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 1);
    assert.equal(f.base.templateLayout, undefined);
  }
});
test('forged output text, settings, snapshot and reported scope never replace caller input', async () => {
  for (const kind of ['text', 'settings', 'reference', 'scope']) {
    const f = fixture(),
      before = clone(f.base),
      fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
        const r = await f.fetcher(u, i);
        if (i?.method !== 'POST') return r;
        const b = await r.json();
        if (kind === 'text') b.draft.caption = '임의 원문 대체';
        if (kind === 'settings') {
          b.draft.templateLayout.mode = 'flexible';
          b.draft.design.font = 'sans';
        }
        if (kind === 'reference') b.draft.templateLayout.version = 2;
        if (kind === 'scope') b.scope = 'all-design';
        return new Response(JSON.stringify(b));
      }) as typeof fetch;
    await assert.rejects(run(f, { fetcher }), /템플릿/);
    assert.deepEqual(f.base, before);
    assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 1);
  }
});
test('failed apply rechecks session, retains original rejection for same actor, and never retries', async () => {
  const f = fixture();
  f.error();
  await assert.rejects(run(f), /명시 거부/);
  assert.equal(f.calls.at(-1)?.url, '/api/cora/session');
  assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 1);
  const g = fixture();
  g.error();
  const fetcher = (async (u: RequestInfo | URL, i?: RequestInit) => {
    const r = await g.fetcher(u, i);
    if (i?.method === 'POST') g.user(randomUUID());
    return r;
  }) as typeof fetch;
  await assert.rejects(run(g, { fetcher }), /로그인/);
  assert.equal(g.calls.filter(c => c.init?.method === 'POST').length, 1);
});
test('explicit flexible edit, strict restoration, slot reorder and release preserve text, emphasis and custom layers', async () => {
  const f = fixture(),
    strict = (await run(f))!,
    flex = changeTemplateMode(strict, 'flexible');
  const edited = validateDraft({
    ...flex,
    caption: '  그대로 캡션  ',
    design: { ...flex.design!, font: 'sans' },
    slides: flex.slides.map((s, i) =>
      i === 0
        ? { ...s, headline: '사람 제목', style: { ...s.style, align: 'right', emphasis: '사람' } }
        : s
    ),
  });
  assert.equal(templateLayoutChanges(edited, edited.templateLayout!).length, 2);
  const back = changeTemplateMode(edited, 'strict');
  assert.equal(back.design?.font, 'serif');
  assert.equal(back.slides[0].style?.align, 'center');
  assert.equal(back.slides[0].style?.emphasis, '사람');
  assert.equal(back.caption, edited.caption);
  assert.equal(back.slides[0].headline, '사람 제목');
  assert.equal(edited.design?.font, 'sans');
  const reordered = changeTemplateMode(
    { ...back, slides: [back.slides[1], back.slides[0], ...back.slides.slice(2)] },
    'strict'
  );
  assert.equal(reordered.slides[0].id, back.slides[1].id);
  assert.equal(reordered.slides[0].style?.align, 'center');
  assert.equal(reordered.slides[1].style?.emphasis, '사람');
  assert.deepEqual(templateLayoutChanges(reordered, reordered.templateLayout!), []);
  const released = releaseTemplateLayout(back);
  assert.equal(released.templateLayout, undefined);
  assert.deepEqual(released.slides, back.slides);
  assert.equal(released.caption, back.caption);
});
