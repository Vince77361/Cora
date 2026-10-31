import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { CoraStore, store } from '@/lib/db/store';
import { LibraryStore, applyTemplate } from '@/features/card-editor/services/library';
import {
  outline,
  sampleBrief,
  ideasFor,
  validateDraft,
  importDraft,
} from '@/features/card-editor/utils/model';
import { studioDraft } from '@/features/card-editor/utils/studio-draft';
import {
  captureTemplateLayout,
  templateLayoutChanges,
} from '@/features/card-editor/utils/template-layout';
import { noParams } from '@/tests/support/route-params';
const dir = mkdtempSync(join(tmpdir(), 'cora-template-layout-'));
process.env.CORA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const base = () => outline(sampleBrief, ideasFor(sampleBrief)[0]);
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    other = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    db = s.module('db', d => d),
    lib = s.module('library', d => new LibraryStore(d));
  const draft = base(),
    source = {
      ...draft,
      design: {
        ratio: '1:1' as const,
        template: 'bold' as const,
        font: 'serif' as const,
        textScale: 1.15,
      },
      slides: draft.slides.map((x, i) => ({
        ...x,
        style:
          i === 0
            ? { align: 'center' as const, lineHeight: 1.75, emphasis: '제목' }
            : { align: 'left' as const, imageFit: 'contain' as const },
      })),
    };
  const t = lib.saveFromDraft(owner.id, source, '고정 설정');
  return { s, owner, other, db, lib, draft, t };
}
const snapshot = (f: ReturnType<typeof setup>) => ({
  schema: f.db.prepare('SELECT * FROM sqlite_master ORDER BY type,name').all(),
  rows: Object.fromEntries(
    (
      f.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map(({ name }) => [name, f.db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()])
  ),
});
function bound(f: ReturnType<typeof setup>, mode: 'strict' | 'flexible' = 'strict') {
  return validateDraft({
    ...applyTemplate(f.draft, f.t),
    templateLayout: captureTemplateLayout(f.t, mode),
  });
}
test('explicit strict binding keeps text and source, captures only saved design/card settings, and repeats last card style', () => {
  const f = setup();
  try {
    const target = clone(f.draft);
    target.slides.push({ ...target.slides[1], id: randomUUID(), headline: '추가 문안' });
    const raw = clone(target),
      applied = validateDraft({
        ...applyTemplate(target, f.t),
        templateLayout: captureTemplateLayout(f.t, 'strict'),
      });
    assert.deepEqual(
      applied.slides.map(x => [x.id, x.headline, x.body]),
      raw.slides.map(x => [x.id, x.headline, x.body])
    );
    assert.equal(applied.caption, raw.caption);
    assert.deepEqual(applied.templateLayout?.styles, f.t.styles);
    assert.deepEqual(templateLayoutChanges(applied, applied.templateLayout!), []);
    assert.deepEqual(target, raw);
    assert.equal(applied.slides.at(-1)?.style?.align, 'left');
    assert.equal(applied.workStatus, 'draft');
    assert.equal(applied.postedUrl, '');
  } finally {
    f.s.close();
  }
});
test('strict design/card modifications reject the whole save without project, revision or schema writes', () => {
  const f = setup();
  try {
    const d = bound(f),
      before = snapshot(f);
    const changes = [
      { ...d, design: { ...d.design!, ratio: '4:5' as const } },
      {
        ...d,
        slides: d.slides.map((x, i) =>
          i === 1 ? { ...x, style: { ...x.style, imagePosition: 'bottom' as const } } : x
        ),
      },
    ];
    for (const changed of changes) {
      assert.throws(() => validateDraft(changed), /고정 템플릿/);
      assert.throws(() => f.s.save(f.owner.id, changed), /고정 템플릿/);
    }
    assert.deepEqual(snapshot(f), before);
    assert.deepEqual(templateLayoutChanges(d, d.templateLayout!), []);
  } finally {
    f.s.close();
  }
});
test('flexible mode reports each actual stored field change and ignores content emphasis and custom layers', () => {
  const f = setup();
  try {
    const d = bound(f, 'flexible');
    const edited = validateDraft({
      ...d,
      design: { ...d.design!, font: 'sans' },
      caption: '  사람이 고친 캡션  ',
      slides: d.slides.map((x, i) =>
        i === 0
          ? {
              ...x,
              headline: '수정 제목',
              style: { ...x.style, align: 'right', emphasis: '수정' },
              layers: [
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
              ],
            }
          : x
      ),
    });
    assert.deepEqual(templateLayoutChanges(edited, edited.templateLayout!), [
      { path: 'design.font', before: 'serif', after: 'sans' },
      { path: 'slides[0].style.align', before: 'center', after: 'right' },
    ]);
    assert.equal(edited.caption, '  사람이 고친 캡션  ');
    assert.equal(edited.slides[0].layers?.[0].text, '별도 요소');
    assert.equal(d.slides[0].headline, f.draft.slides[0].headline);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('new bindings must match owned saved template ID, version and full captured settings; no failed write or DDL', () => {
  const f = setup();
  try {
    const d = bound(f, 'flexible'),
      before = snapshot(f);
    for (const ref of [
      { ...d.templateLayout!, version: 2 },
      { ...d.templateLayout!, templateId: randomUUID() },
      { ...d.templateLayout!, design: { ...d.templateLayout!.design, font: 'sans' as const } },
      { ...d.templateLayout!, styles: [] },
    ])
      assert.throws(() => f.s.save(f.owner.id, { ...d, templateLayout: ref }), /템플릿/);
    assert.throws(() => f.s.save(f.other.id, d), /템플릿/);
    assert.deepEqual(snapshot(f), before);
    const plain = new CoraStore(':memory:');
    try {
      const u = plain.signup('empty@synthetic.test', 'synthetic-password'),
        db = plain.module('db', x => x),
        schema = db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
      assert.throws(() => plain.save(u.id, d), /템플릿/);
      assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(), schema);
    } finally {
      plain.close();
    }
  } finally {
    f.s.close();
  }
});
test('saved historical snapshot survives template update/deletion; changed captured history is never accepted', () => {
  const f = setup();
  try {
    const d = bound(f, 'flexible'),
      p = f.s.save(f.owner.id, d)!,
      old = f.s.get(f.owner.id, p.id),
      oldRevision = f.db
        .prepare('SELECT * FROM revisions WHERE project_id=? AND version=1')
        .get(p.id);
    f.lib.update(f.owner.id, f.t.id, 1, { design: { ...f.t.design, font: 'sans' } });
    f.lib.deleteTemplate(f.owner.id, f.t.id);
    const next = f.s.save(f.owner.id, { ...d, caption: '새 문안' }, p.id, 1)!;
    assert.deepEqual(next.templateLayout, d.templateLayout);
    assert.deepEqual(
      f.db.prepare('SELECT * FROM revisions WHERE project_id=? AND version=1').get(p.id),
      oldRevision
    );
    assert.equal(old?.caption, d.caption);
    const before = snapshot(f);
    assert.throws(
      () =>
        f.s.save(
          f.owner.id,
          { ...next, templateLayout: { ...next.templateLayout!, version: 2 } },
          next.id,
          2
        ),
      /템플릿/
    );
    assert.deepEqual(snapshot(f), before);
    assert.throws(() => f.s.save(f.owner.id, d), /템플릿/);
    assert.deepEqual(snapshot(f), before);
  } finally {
    f.s.close();
  }
});
test('explicit mode release returns ready to draft; strict can resume only with original fields', () => {
  const f = setup();
  try {
    const d = bound(f),
      p = f.s.save(f.owner.id, { ...d, workStatus: 'ready' })!;
    const flex = {
      ...d,
      templateLayout: { ...d.templateLayout!, mode: 'flexible' as const },
      workStatus: 'ready' as const,
    };
    const next = f.s.save(f.owner.id, flex, p.id, 1)!;
    assert.equal(next.workStatus, 'draft');
    const modified = { ...next, design: { ...next.design!, font: 'sans' as const } };
    assert.throws(
      () =>
        f.s.save(
          f.owner.id,
          { ...modified, templateLayout: { ...next.templateLayout!, mode: 'strict' } },
          next.id,
          2
        ),
      /고정 템플릿/
    );
    const resumed = f.s.save(
      f.owner.id,
      { ...next, templateLayout: { ...next.templateLayout!, mode: 'strict' } },
      next.id,
      2
    )!;
    assert.equal(resumed.templateLayout?.mode, 'strict');
    const detached = f.s.save(
      f.owner.id,
      { ...resumed, templateLayout: undefined, design: { ...resumed.design!, font: 'sans' } },
      resumed.id,
      3
    )!;
    assert.equal(detached.templateLayout, undefined);
  } finally {
    f.s.close();
  }
});
test('reopen and validation retain snapshot; general imported copies release it and legacy drafts remain unchanged', () => {
  const f = setup();
  try {
    const d = bound(f),
      p = f.s.save(f.owner.id, d)!,
      v = studioDraft(p);
    assert.deepEqual(v.templateLayout, p.templateLayout);
    assert.deepEqual(validateDraft(v), d);
    const copied = importDraft(p);
    assert.equal(copied.templateLayout, undefined);
    assert.equal(copied.postedUrl, '');
    assert.notEqual(copied.slides[0].id, p.slides[0].id);
    const legacy = validateDraft(applyTemplate(f.draft, f.t));
    assert.equal(legacy.templateLayout, undefined);
    assert.deepEqual(legacy, validateDraft({ ...legacy, templateLayout: undefined }));
    for (const value of [
      { ...d.templateLayout!, mode: 'auto' },
      { ...d.templateLayout!, version: 0 },
      { ...d.templateLayout!, clientId: randomUUID() },
      { ...d.templateLayout!, extra: true },
    ])
      assert.throws(() => validateDraft({ ...d, templateLayout: value }), /템플릿/);
  } finally {
    f.s.close();
  }
});
test('client-bound templates require current editor grant; client reassignment explicitly removes the old binding', () => {
  const f = setup();
  try {
    const input = {
        name: '고객사',
        audience: '독자',
        goal: '저장',
        voice: '담백',
        visualRules: '여백',
        pillars: '책',
        avoid: '과장',
        accent: '#205b4a',
      },
      a = f.s.clients.save(f.owner.id, input),
      b = f.s.clients.save(f.owner.id, input),
      t = f.lib
        .forClient(a.id)
        .saveFromDraft(f.owner.id, { ...f.draft, clientId: a.id }, '고객사 설정'),
      d = validateDraft({
        ...applyTemplate({ ...f.draft, clientId: a.id }, t),
        templateLayout: captureTemplateLayout(t, 'strict', a.id),
      });
    const m = f.s.team.invite(f.owner.id, f.other.email, 'editor', undefined, [a.id]);
    f.s.team.respond(f.other.id, m.id, true, m.version);
    const p = f.s.saveNewAccessible(f.other.id, d)!;
    assert.deepEqual(p.templateLayout, d.templateLayout);
    const active = f.s.team.overview(f.owner.id).members.find(x => x.id === m.id)!;
    f.s.team.update(f.owner.id, m.id, 'editor', [], [], active.version);
    const before = snapshot(f);
    assert.equal(f.s.saveAccessible(f.other.id, d, p.id, 1), null);
    assert.deepEqual(snapshot(f), before);
    const reassigned = f.s.save(
      f.owner.id,
      { ...p, clientId: b.id, templateLayout: undefined },
      p.id,
      1
    )!;
    assert.equal(reassigned.templateLayout, undefined);
    assert.equal(f.s.get(f.owner.id, p.id)?.clientId, b.id);
  } finally {
    f.s.close();
  }
});
test('optional route mode uses actual template/version; stale, wrong actor, scope, expiry and unknown mode do not initialize DDL', async () => {
  const s = store(),
    u = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    db = s.module('route-db', x => x),
    token = s.createSession(u.id),
    { NextRequest } = await import('next/server'),
    route = await import('@/app/api/cora/library/route');
  const origin = 'http://localhost:3212',
    headers = {
      origin,
      host: 'localhost:3212',
      'content-type': 'application/json',
      cookie: 'cora_session=' + token,
    },
    url = origin + '/api/cora/library';
  const payload = {
    action: 'apply-template',
    templateId: randomUUID(),
    templateVersion: 1,
    layoutMode: 'strict',
    actorId: u.id,
    draft: base(),
  };
  const post = (data: unknown) =>
    route.POST(
      new NextRequest(url, { method: 'POST', headers, body: JSON.stringify(data) }),
      noParams
    );
  const before = db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  assert.equal((await post({ ...payload, layoutMode: 'auto' })).status, 400);
  assert.equal((await post({ ...payload, actorId: randomUUID() })).status, 401);
  assert.equal((await post(payload)).status, 404);
  assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(), before);
  const lib = s.module('route-library', x => new LibraryStore(x)),
    t = lib.saveFromBuiltin(u.id, 'bold'),
    data = { ...payload, templateId: t.id },
    saved = lib.template(u.id, t.id),
    schema = db.prepare('SELECT * FROM sqlite_master ORDER BY name').all();
  assert.equal((await post({ ...data, templateVersion: 2 })).status, 409);
  const response = await post(data);
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.draft.templateLayout.mode, 'strict');
  assert.deepEqual(result.changes, []);
  assert.deepEqual(lib.template(u.id, t.id), saved);
  assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(), schema);
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const pending = route.POST(
    new NextRequest(url, {
      method: 'POST',
      headers,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]),
    noParams
  );
  s.logout(token);
  controller.enqueue(new TextEncoder().encode(JSON.stringify(data)));
  controller.close();
  assert.equal((await pending).status, 401);
  assert.deepEqual(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all(), schema);
  assert.deepEqual(lib.template(u.id, t.id), saved);
});

test('authorization loss after project insertion or update rolls back projects and revisions in the same transaction', () => {
  const f = setup();
  try {
    const d = bound(f),
      before = snapshot(f);
    let calls = 0;
    assert.throws(() => f.s.saveNewAccessible(f.owner.id, d, () => ++calls === 1), /UNAUTHORIZED/);
    assert.equal(calls, 2);
    assert.deepEqual(snapshot(f), before);
    const p = f.s.saveNewAccessible(f.owner.id, d)!,
      saved = snapshot(f);
    calls = 0;
    assert.throws(
      () =>
        f.s.saveAccessible(
          f.owner.id,
          { ...d, caption: '늦은 저장' },
          p.id,
          1,
          () => ++calls === 1
        ),
      /UNAUTHORIZED/
    );
    assert.equal(calls, 2);
    assert.deepEqual(snapshot(f), saved);
    assert.deepEqual(f.s.getAccessible(f.owner.id, p.id), p);
  } finally {
    f.s.close();
  }
});
test('direct project saves recheck session after body/params waits and preserve the bound historical project', async () => {
  const s = store(),
    u = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    lib = s.module('route-library', x => new LibraryStore(x)),
    t = lib.saveFromBuiltin(u.id, 'minimal'),
    draft = validateDraft({
      ...applyTemplate(base(), t),
      templateLayout: captureTemplateLayout(t, 'strict'),
    }),
    { NextRequest } = await import('next/server'),
    create = await import('@/app/api/cora/projects/route'),
    edit = await import('@/app/api/cora/projects/[id]/route');
  const origin = 'http://localhost:3212',
    token = s.createSession(u.id),
    headers = {
      origin,
      host: 'localhost:3212',
      'content-type': 'application/json',
      cookie: 'cora_session=' + token,
    };
  const ok = await create.POST(
    new NextRequest(origin + '/api/cora/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify(draft),
    }),
    noParams
  );
  assert.equal(ok.status, 201);
  const p = (await ok.json()).project;
  const saved = await edit.PUT(
    new NextRequest(origin + '/api/cora/projects/' + p.id, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...draft, caption: '명시 문안 수정', version: 1 }),
    }),
    { params: Promise.resolve({ id: p.id }) }
  );
  assert.equal(saved.status, 200);
  const current = (await saved.json()).project;
  assert.equal(current.caption, '명시 문안 수정');
  assert.deepEqual(current.templateLayout, draft.templateLayout);
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const pending = create.POST(
    new NextRequest(origin + '/api/cora/projects', {
      method: 'POST',
      headers,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]),
    noParams
  );
  s.logout(token);
  controller.enqueue(new TextEncoder().encode(JSON.stringify(draft)));
  controller.close();
  assert.equal((await pending).status, 401);
  assert.equal(s.list(u.id).length, 1);
  const token2 = s.createSession(u.id),
    h2 = { ...headers, cookie: 'cora_session=' + token2 };
  let bodyController!: ReadableStreamDefaultController<Uint8Array>;
  const bodyWait = edit.PUT(
    new NextRequest(origin + '/api/cora/projects/' + p.id, {
      method: 'PUT',
      headers: h2,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          bodyController = c;
        },
      }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]),
    { params: Promise.resolve({ id: p.id }) }
  );
  s.logout(token2);
  bodyController.enqueue(
    new TextEncoder().encode(JSON.stringify({ ...current, version: 2, caption: '만료된 문안' }))
  );
  bodyController.close();
  assert.equal((await bodyWait).status, 401);
  const token3 = s.createSession(u.id);
  let resolveParams!: (v: { id: string }) => void;
  const paramsWait = edit.PUT(
    new NextRequest(origin + '/api/cora/projects/' + p.id, {
      method: 'PUT',
      headers: { ...headers, cookie: 'cora_session=' + token3 },
      body: JSON.stringify({ ...current, version: 2, caption: '늦은 주소 문안' }),
    }),
    {
      params: new Promise(r => {
        resolveParams = r;
      }),
    }
  );
  // Let the body stream finish so PUT is actually waiting on params.
  await new Promise(r => setImmediate(r));
  s.logout(token3);
  resolveParams({ id: p.id });
  assert.equal((await paramsWait).status, 401);
  assert.deepEqual(s.getAccessible(u.id, p.id), current);
  assert.equal(s.list(u.id).length, 1);
  assert.equal(lib.template(u.id, t.id)?.version, 1);
});
