import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionImageAssets } from '@/features/library/services/production-image-assets';
const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
    'base64'
  ),
  src = 'data:image/png;base64,' + png.toString('base64');
function fixture() {
  const s = new CoraStore(':memory:'),
    o = s.signup('owner@images.test', 'synthetic-password'),
    e = s.signup('editor@images.test', 'synthetic-password'),
    x = s.signup('other@images.test', 'synthetic-password'),
    c = s.clients.save(o.id, {
      name: '합성',
      audience: '팀',
      goal: '검수',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    }),
    draft = {
      ...outline({ ...sampleBrief, material: 'PRIVATE_SOURCE_ONLY' }, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      slides: [
        {
          id: '../card-one',
          headline: '한글',
          body: '이미지',
          image: src,
          layers: [
            {
              id: '../logo',
              type: 'logo' as const,
              src,
              x: 0,
              y: 0,
              w: 30,
              h: 30,
              z: 0,
              hidden: true,
            },
          ],
        },
        { id: 'two', headline: '다음', body: '본문', image: src },
      ],
    },
    p = s.save(o.id, draft)!,
    db = s.module('inspector', db => db);
  const snap = () =>
    JSON.stringify(
      db
        .prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name')
        .all()
        .map((t: any) => ({
          t,
          rows: t.type !== 'table' ? [] : db.prepare('SELECT * FROM "' + t.name + '"').all(),
        }))
    );
  return { s, o, e, x, c, draft, p, db, snap };
}
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    out: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const n = b.readUInt16LE(i + 26),
      ex = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      name = b.subarray(i + 30, i + 30 + n).toString(),
      start = i + 30 + n + ex;
    out[name] = b.subarray(start, start + size);
    i = start + size;
  }
  return out;
}
test('saved embedded images are byte exact, deduplicated with photo/logo/hidden references and safe fixed filenames', () => {
  const f = fixture();
  try {
    const before = f.snap(),
      out = productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1, true),
      files = unzip(out.bytes!);
    assert.equal(out.source.assets.length, 1);
    assert.equal(out.source.assets[0].references.length, 3);
    assert.equal(out.source.assets[0].references[1].hidden, true);
    assert.equal(out.source.assets[0].references[1].slot, 'logo');
    assert.deepEqual(files['images/image-001.png'], png);
    assert.equal(out.source.assets[0].sha256, createHash('sha256').update(png).digest('hex'));
    assert.deepEqual(JSON.parse(files['manifest.json'].toString()), out.source);
    assert.equal(out.source.policy.originalUploadRecovered, false);
    assert.doesNotMatch(
      Buffer.concat(Object.values(files)).toString(),
      /PRIVATE_SOURCE_ONLY|owner@|synthetic-password/
    );
    assert.deepEqual(productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1, true).bytes, out.bytes);
    assert.equal(f.snap(), before);
  } finally {
    f.s.close();
  }
});
test('empty saved images return metadata and refuse a misleading empty package, without DDL or writes', () => {
  const f = fixture();
  try {
    const p = f.s.save(
        f.o.id,
        { ...f.draft, slides: f.draft.slides.map(({ image, layers, ...s }) => s) },
        f.p.id,
        1
      )!,
      before = f.snap();
    assert.equal(productionImageAssets(f.s, f.o.id, f.c.id, p.id, 2).source.assets.length, 0);
    assert.throws(
      () => productionImageAssets(f.s, f.o.id, f.c.id, p.id, 2, true),
      /EXPORT_IMAGES_EMPTY/
    );
    assert.equal(f.snap(), before);
  } finally {
    f.s.close();
  }
});
test('current owner/scoped accepted editor only; old versions/move/delete/revocation never recover prior images', () => {
  const f = fixture();
  try {
    assert.throws(() => productionImageAssets(f.s, f.x.id, f.c.id, f.p.id, 1), /NOT_FOUND/);
    const inv = f.s.team.invite(f.o.id, f.e.email, 'editor', [], [f.c.id]);
    assert.throws(() => productionImageAssets(f.s, f.e.id, f.c.id, f.p.id, 1), /NOT_FOUND/);
    const active = f.s.team.respond(f.e.id, inv.id, true, inv.version);
    assert.equal(productionImageAssets(f.s, f.e.id, f.c.id, f.p.id, 1).source.assets.length, 1);
    f.s.team.remove(f.o.id, active.id, active.version);
    assert.throws(() => productionImageAssets(f.s, f.e.id, f.c.id, f.p.id, 1), /NOT_FOUND/);
    const p = f.s.save(f.o.id, { ...f.draft, caption: 'edited' }, f.p.id, 1)!;
    assert.throws(() => productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1), /CONFLICT/);
    f.s.delete(f.o.id, p.id, 2);
    assert.throws(() => productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 2), /NOT_FOUND/);
    for (const v of [0, '1', 1.1, NaN])
      assert.throws(() => productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, v), /INVALID_EXPORT/);
  } finally {
    f.s.close();
  }
});
test('headers/canonical base64/MIME mismatch/external URLs are rejected without repairs or partial package', () => {
  const f = fixture();
  try {
    for (const bad of [
      'data:image/png;base64,eA==',
      'data:image/jpeg;base64,' + png.toString('base64'),
      src.replace(/==$/, '='),
      'https://example.invalid/image.png',
    ]) {
      f.db.prepare('UPDATE projects SET body=? WHERE id=?').run(
        JSON.stringify({
          ...f.draft,
          slides: [f.draft.slides[0], { ...f.draft.slides[1], image: bad }],
        }),
        f.p.id
      );
      assert.throws(() => productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1, true));
    }
  } finally {
    f.s.close();
  }
});
test('saved JPEG and WebP headers preserve bytes without conversion; source hash changes with saved asset references', () => {
  const f = fixture();
  try {
    const jpg = Buffer.from([255, 216, 255, 217]),
      webp = Buffer.alloc(12);
    webp.write('RIFF');
    webp.writeUInt32LE(4, 4);
    webp.write('WEBP', 8);
    const old = productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1).source.snapshotHash,
      p = f.s.save(
        f.o.id,
        {
          ...f.draft,
          slides: [
            {
              id: 'a',
              headline: 'a',
              body: 'a',
              image: 'data:image/jpeg;base64,' + jpg.toString('base64'),
            },
            {
              id: 'b',
              headline: 'b',
              body: 'b',
              image: 'data:image/webp;base64,' + webp.toString('base64'),
            },
          ],
        },
        f.p.id,
        1
      )!,
      out = productionImageAssets(f.s, f.o.id, f.c.id, p.id, 2, true),
      files = unzip(out.bytes!);
    assert.notEqual(out.source.snapshotHash, old);
    assert.deepEqual(files['images/image-001.jpg'], jpg);
    assert.deepEqual(files['images/image-002.webp'], webp);
    assert.equal(out.source.policy.imageDecodeQualityVerified, false);
  } finally {
    f.s.close();
  }
});
