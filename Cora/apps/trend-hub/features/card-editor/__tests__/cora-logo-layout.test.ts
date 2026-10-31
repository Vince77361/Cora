import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CoraStore, store } from '@/lib/db/store';
import {
  outline,
  sampleBrief,
  ideasFor,
  type Layer,
  type Draft,
} from '@/features/card-editor/utils/model';
import { inspectLogoLayout } from '@/features/card-editor/utils/logo-layout';
import {
  savedLogoLayout,
  logoLayoutProjectHash,
} from '@/features/card-editor/utils/saved-logo-layout';
const dir = mkdtempSync(join(tmpdir(), 'cora-logo-layout-'));
process.env.CORA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const logo = (id = 'logo', extra: Partial<Layer> = {}): Layer => ({
  id,
  type: 'logo',
  x: 100,
  y: 100,
  w: 100,
  h: 100,
  z: 2,
  src: 'data:image/png;base64,AAAA',
  ...extra,
});
const shape = (id: string, extra: Partial<Layer> = {}): Layer => ({
  id,
  type: 'shape',
  x: 120,
  y: 120,
  w: 20,
  h: 20,
  z: 0,
  fill: '#123456',
  radius: 0,
  ...extra,
});
const base = (layers: Layer[] = []): Draft => {
  const d = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  d.slides[0].layers = layers;
  return d;
};
const snapshot = (db: DatabaseSync) => ({
  schema: db.prepare('SELECT * FROM sqlite_master ORDER BY type,name').all(),
  rows: Object.fromEntries(
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map(({ name }) => [name, db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()])
  ),
});
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    other = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    db = s.module('db', x => x);
  return { s, owner, other, db };
}
test('every card/logo uses stored order and declared rectangles; text, other logo and locked layer overlaps are read only', () => {
  const d = base([
    logo(),
    shape('locked', { locked: true }),
    logo('second', { x: 150 }),
    {
      id: 'text',
      type: 'text',
      x: 90,
      y: 90,
      w: 20,
      h: 20,
      z: 1,
      text: '한글',
      fontSize: 20,
      color: '#123456',
      weight: 600,
      align: 'left',
    },
  ]);
  d.slides[1].layers = [logo('elsewhere', { x: 400 })];
  const before = clone(d),
    out = inspectLogoLayout(d);
  assert.equal(out.scope, 'declared-custom-layer-rectangles');
  assert.equal(out.canvas.height, 1350);
  assert.deepEqual(
    out.cards.map(x => [x.index, x.slideId]),
    d.slides.map((x, i) => [i, x.id])
  );
  assert.deepEqual(out.cards[0].logos[0].overlapIds, ['locked', 'second', 'text']);
  assert.deepEqual(out.cards[1].logos[0].overlapIds, []);
  assert.deepEqual(d, before);
  assert.equal(out.cards[0].logos[0].canvasOverflow, false);
});
test('hidden/zero-opacity logos have no warnings; invisible and empty-text targets are omitted but locked logos remain inspected', () => {
  const d = base([
    logo('hidden', { hidden: true }),
    logo('transparent', { opacity: 0 }),
    logo('locked', { locked: true }),
    shape('hidden-target', { hidden: true }),
    shape('transparent-target', { opacity: 0 }),
    {
      id: 'empty',
      type: 'text',
      x: 100,
      y: 100,
      w: 30,
      h: 30,
      z: 0,
      text: '',
      fontSize: 20,
      color: '#123456',
      weight: 600,
      align: 'left',
    },
  ]);
  const logos = inspectLogoLayout(d).cards[0].logos;
  assert.deepEqual(
    logos.map(x => [x.layerId, x.visible, x.locked, x.overlapIds, x.canvasOverflow]),
    [
      ['hidden', false, false, [], false],
      ['transparent', false, false, [], false],
      ['locked', true, true, [], false],
    ]
  );
});
test('rotation affects both logos and targets; touching rectangles are not collisions and conservative bounding boxes are explicit', () => {
  const d = base([
    logo('rotated', { x: 100, y: 100, w: 100, h: 20, rotation: 90 }),
    shape('rotated-target', { x: 190, y: 70, w: 20, h: 100, rotation: 90 }),
    shape('edge', { x: 160, y: 0, w: 20, h: 300 }),
  ]);
  const l = inspectLogoLayout(d).cards[0].logos[0];
  assert.deepEqual(l.overlapIds, ['rotated-target']);
  assert.ok(Math.abs(l.bounds.x - 140) < 1e-8);
  assert.ok(Math.abs(l.bounds.y - 60) < 1e-8);
  assert.ok(Math.abs(l.bounds.width - 20) < 1e-8);
  assert.ok(Math.abs(l.bounds.height - 100) < 1e-8);
  const diagonal = inspectLogoLayout(
    base([logo('diagonal', { rotation: 45 }), shape('corner', { x: 81, y: 81, w: 2, h: 2 })])
  );
  assert.deepEqual(diagonal.cards[0].logos[0].overlapIds, ['corner']); // AABB warning, not actual polygon/pixel collision.
});
test('all three ratio canvases inspect negative/outside/rotated boxes and keep per-card exceptions separate', () => {
  for (const [ratio, height] of [
    ['1:1', 1080],
    ['4:5', 1350],
    ['9:16', 1920],
  ] as const) {
    const d = base([
      logo('outside', { y: height - 50 }),
      logo('negative', { x: -1 }),
      logo('inside', { x: 800, y: height - 100 }),
      logo('rotated', { x: 0, y: 300, w: 20, h: 100, rotation: 90 }),
    ]);
    d.design = { ratio, template: 'minimal', font: 'sans', textScale: 1 };
    d.slides[1].layers = [logo('safe')];
    const out = inspectLogoLayout(d);
    assert.equal(out.canvas.height, height);
    assert.deepEqual(
      out.cards[0].logos.map(x => x.canvasOverflow),
      [true, true, false, true]
    );
    assert.equal(out.cards[1].logos[0].canvasOverflow, false);
  }
});
test('invalid layer geometry, duplicates and unknown ratio reject; no-logo legacy cards get empty reports without text measurements', () => {
  const d = base();
  assert.ok(inspectLogoLayout(d).cards.every(x => x.logos.length === 0));
  for (const bad of [
    base([logo('bad', { w: NaN })]),
    base([logo(), logo()]),
    { ...d, design: { ratio: 'auto' } },
  ])
    assert.throws(() => inspectLogoLayout(bad as Draft));
  const duplicate = clone(d);
  duplicate.slides[1].id = duplicate.slides[0].id;
  assert.throws(() => inspectLogoLayout(duplicate));
});
test('saved read requires whole project hash/version/client and current access; all initialized rows/schema remain exact', () => {
  const f = setup();
  try {
    const p = f.s.save(f.owner.id, base([logo(), shape('target')]))!,
      hash = logoLayoutProjectHash(p),
      before = snapshot(f.db);
    const out = savedLogoLayout(f.s, f.owner.id, p.id, null, 1, hash, () => true);
    assert.equal(out.snapshotHash, hash);
    assert.equal(out.actorId, f.owner.id);
    assert.deepEqual(out.inspection.cards[0].logos[0].overlapIds, ['target']);
    for (const run of [
      () => savedLogoLayout(f.s, f.other.id, p.id, null, 1, hash, () => true),
      () => savedLogoLayout(f.s, f.owner.id, p.id, randomUUID(), 1, hash, () => true),
      () => savedLogoLayout(f.s, f.owner.id, p.id, null, 2, hash, () => true),
      () => savedLogoLayout(f.s, f.owner.id, p.id, null, 1, '0'.repeat(64), () => true),
      () => savedLogoLayout(f.s, f.owner.id, p.id, null, 1, hash, () => false),
    ])
      assert.throws(run);
    assert.deepEqual(snapshot(f.db), before);
    assert.equal(logoLayoutProjectHash(f.s.getAccessible(f.owner.id, p.id)!), hash);
  } finally {
    f.s.close();
  }
});
test('late session or same-version full body change discards inspection; old revision is preserved', () => {
  const f = setup();
  try {
    const p = f.s.save(f.owner.id, base([logo()]))!,
      hash = logoLayoutProjectHash(p),
      before = snapshot(f.db),
      old = f.db.prepare('SELECT * FROM revisions WHERE project_id=?').all(p.id);
    let calls = 0;
    assert.throws(
      () => savedLogoLayout(f.s, f.owner.id, p.id, null, 1, hash, () => ++calls === 1),
      /UNAUTHORIZED/
    );
    assert.deepEqual(snapshot(f.db), before);
    calls = 0;
    assert.throws(
      () =>
        savedLogoLayout(f.s, f.owner.id, p.id, null, 1, hash, () => {
          if (++calls === 2) {
            const row = f.db.prepare('SELECT body FROM projects WHERE id=?').get(p.id) as {
              body: string;
            };
            const d = JSON.parse(row.body);
            d.caption = '같은 버전의 다른 원문';
            f.db.prepare('UPDATE projects SET body=? WHERE id=?').run(JSON.stringify(d), p.id);
          }
          return true;
        }),
      /CONFLICT/
    );
    assert.deepEqual(f.db.prepare('SELECT * FROM revisions WHERE project_id=?').all(p.id), old);
  } finally {
    f.s.close();
  }
});
test('editor grant revoked after first read is denied; empty foreign lookup does not initialize feature DDL', () => {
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
      c = f.s.clients.save(f.owner.id, input),
      p = f.s.save(f.owner.id, { ...base([logo()]), clientId: c.id })!,
      m = f.s.team.invite(f.owner.id, f.other.email, 'editor', undefined, [c.id]);
    f.s.team.respond(f.other.id, m.id, true, m.version);
    let calls = 0;
    assert.throws(
      () =>
        savedLogoLayout(f.s, f.other.id, p.id, c.id, 1, logoLayoutProjectHash(p), () => {
          if (++calls === 2) {
            const active = f.s.team.overview(f.owner.id).members.find(x => x.id === m.id)!;
            f.s.team.update(f.owner.id, m.id, 'editor', [], [], active.version);
          }
          return true;
        }),
      /NOT_FOUND/
    );
    const before = snapshot(f.db);
    assert.throws(
      () => savedLogoLayout(f.s, f.other.id, randomUUID(), null, 1, '0'.repeat(64), () => true),
      /NOT_FOUND/
    );
    assert.deepEqual(snapshot(f.db), before);
  } finally {
    f.s.close();
  }
});
test('explicit GET query rejects unknown/duplicate/currentness mismatch; legacy GET and all rows/schema stay exact', async () => {
  const s = store(),
    u = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    other = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    p = s.save(u.id, base([logo()]))!,
    token = s.createSession(u.id),
    otherToken = s.createSession(other.id),
    db = s.module('route-db', x => x),
    { NextRequest } = await import('next/server'),
    route = await import('@/app/api/cora/projects/[id]/route'),
    origin = 'http://localhost:3212',
    url = origin + '/api/cora/projects/' + p.id,
    q = new URLSearchParams({
      format: 'logo-layout',
      actorId: u.id,
      clientId: '',
      version: '1',
      snapshotHash: logoLayoutProjectHash(p),
    }),
    before = snapshot(db);
  const get = (query: string, t = token) =>
    route.GET(new NextRequest(url + query, { headers: { cookie: 'cora_session=' + t } }), {
      params: Promise.resolve({ id: p.id }),
    });
  const ok = await get('?' + q);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('cache-control')!, /no-store/);
  assert.equal((await ok.json()).inspection.cards[0].logos[0].layerId, 'logo');
  assert.deepEqual((await (await get('')).json()).project, s.getAccessible(u.id, p.id));
  for (const query of [
    '?' + q + '&version=1',
    '?' + q + '&extra=1',
    '?' + new URLSearchParams({ ...Object.fromEntries(q), actorId: other.id }),
    '?' + new URLSearchParams({ ...Object.fromEntries(q), version: '0' }),
  ])
    assert.equal((await get(query)).status, 400);
  assert.equal(
    (await get('?' + new URLSearchParams({ ...Object.fromEntries(q), version: '2' }))).status,
    409
  );
  assert.equal(
    (
      await get(
        '?' + new URLSearchParams({ ...Object.fromEntries(q), actorId: other.id }),
        otherToken
      )
    ).status,
    404
  );
  assert.equal((await get('?' + q, 'absent')).status, 401);
  assert.deepEqual(snapshot(db), before);
});
test('params-await session expiry and new saved version discard direct GET; prior full revision remains exact', async () => {
  const s = store(),
    u = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    p = s.save(u.id, base([logo()]))!,
    db = s.module('route-db', x => x),
    old = db.prepare('SELECT * FROM revisions WHERE project_id=? AND version=1').get(p.id),
    { NextRequest } = await import('next/server'),
    route = await import('@/app/api/cora/projects/[id]/route'),
    url = 'http://localhost:3212/api/cora/projects/' + p.id,
    q = new URLSearchParams({
      format: 'logo-layout',
      actorId: u.id,
      clientId: '',
      version: '1',
      snapshotHash: logoLayoutProjectHash(p),
    });
  let resolve!: (v: { id: string }) => void;
  const token = s.createSession(u.id),
    pending = route.GET(
      new NextRequest(url + '?' + q, { headers: { cookie: 'cora_session=' + token } }),
      {
        params: new Promise(r => {
          resolve = r;
        }),
      }
    );
  s.logout(token);
  const afterLogout = snapshot(db);
  resolve({ id: p.id });
  assert.equal((await pending).status, 401);
  assert.deepEqual(snapshot(db), afterLogout);
  const t2 = s.createSession(u.id),
    late = route.GET(
      new NextRequest(url + '?' + q, { headers: { cookie: 'cora_session=' + t2 } }),
      {
        params: new Promise(r => {
          resolve = r;
        }),
      }
    );
  s.save(u.id, { ...p, caption: '사람이 새 버전 저장' }, p.id, 1);
  const afterSave = snapshot(db);
  resolve({ id: p.id });
  assert.equal((await late).status, 409);
  assert.deepEqual(snapshot(db), afterSave);
  assert.deepEqual(
    db.prepare('SELECT * FROM revisions WHERE project_id=? AND version=1').get(p.id),
    old
  );
});
