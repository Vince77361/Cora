import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  productionSvgExport,
  productionPngSource,
} from '@/features/library/services/production-export';
import { releaseDenial } from '@/lib/http/release';
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@export.test', 'synthetic-password'),
    editor = s.signup('editor@export.test', 'synthetic-password'),
    other = s.signup('other@export.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '합성 자료',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const draft = {
    ...outline({ ...sampleBrief, material: 'PRIVATE_SOURCE_ONLY' }, ideasFor(sampleBrief)[0]),
    clientId: client.id,
    caption: '한글 캡션 & <검토>',
    slides: [
      {
        id: 'one',
        headline: '한글 & <첫장>',
        body: '원문 내용',
        layers: [
          {
            id: 'shape',
            type: 'shape' as const,
            x: 10,
            y: 10,
            w: 20,
            h: 20,
            z: 0,
            fill: '#205b4a',
            radius: 2,
          },
        ],
      },
      { id: 'two', headline: '다음 장', body: '참고 내용' },
    ],
  };
  const p = s.save(owner.id, draft)!;
  const snapshot = () =>
    s.module(
      'export-inspector',
      db => () =>
        JSON.stringify(
          (
            db.prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name').all() as {
              name: string;
              type: string;
              sql: string;
            }[]
          ).map(t => ({
            schema: t,
            rows:
              t.type !== 'table' || String(t.name).startsWith('sqlite_')
                ? []
                : db.prepare('SELECT * FROM "' + String(t.name) + '" ORDER BY rowid').all(),
          }))
        )
    )();
  return { s, owner, editor, other, client, p, draft, snapshot };
}
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    files: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    assert.equal(b.readUInt16LE(i + 8), 0);
    const n = b.readUInt16LE(i + 26),
      extra = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      name = b.subarray(i + 30, i + 30 + n).toString('utf8'),
      start = i + 30 + n + extra;
    files[name] = b.subarray(start, start + size);
    i = start + size;
  }
  assert.equal(b.readUInt32LE(i), 0x02014b50);
  return files;
}
test('saved SVG files have exact version, Korean escaped text, dimensions, layers and independently checkable byte hashes', () => {
  const f = fixture();
  try {
    const out = productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1),
      files = unzip(out.bytes);
    assert.equal(out.manifest.projectVersion, 1);
    assert.equal(out.manifest.cardCount, 2);
    assert.equal(out.manifest.height, 1350);
    assert.equal(out.manifest.width, 1080);
    assert.match(files['cards/card-01.svg'].toString(), /한글 &amp; &lt;첫장&gt;/);
    assert.match(files['cards/card-01.svg'].toString(), /data-layer-id="shape"/);
    assert.equal(files['caption.txt'].toString(), f.draft.caption);
    assert.deepEqual(JSON.parse(files['manifest.json'].toString()), out.manifest);
    for (const e of out.manifest.files) {
      assert.equal(files[e.name].length, e.bytes);
      assert.equal(createHash('sha256').update(files[e.name]).digest('hex'), e.sha256);
    }
    assert.doesNotMatch(
      Buffer.concat(Object.values(files)).toString(),
      /PRIVATE_SOURCE_ONLY|owner@|editor@|synthetic-password/
    );
    assert.deepEqual(out.manifest.policy, {
      publishing: false,
      approvalCopied: false,
      hosted: false,
      pngVerified: false,
      videoVerified: false,
    });
  } finally {
    f.s.close();
  }
});
test('repeat export is byte-identical and reads do not initialize modules, change drafts, revisions, approval, posted URL or DDL', () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      first = productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1);
    assert.deepEqual(
      productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1).bytes,
      first.bytes
    );
    assert.equal(f.snapshot(), before);
    assert.equal(releaseDenial('/api/cora/production-export', 'GET', undefined, 'focused'), null);
    for (const method of ['POST', 'PUT', 'DELETE'])
      assert.ok(releaseDenial('/api/cora/production-export', method, {}, 'focused'));
  } finally {
    f.s.close();
  }
});
test('only current matching version can export; malformed or forged scope and unassigned old projects are refused', () => {
  const f = fixture();
  try {
    for (const v of [0, NaN, Infinity, '1', 1.5, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(
        () => productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, v),
        /INVALID_EXPORT/
      );
    for (const x of ['', null, '../file', 'space id'])
      assert.throws(
        () => productionSvgExport(f.s, f.owner.id, f.client.id, x, 1),
        /INVALID_EXPORT/
      );
    assert.throws(() => productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 2), /CONFLICT/);
    const old = f.s.save(f.owner.id, outline(sampleBrief, ideasFor(sampleBrief)[0]))!;
    assert.throws(() => productionSvgExport(f.s, f.owner.id, f.client.id, old.id, 1), /NOT_FOUND/);
    f.s.save(f.owner.id, { ...f.draft, caption: 'new caption' }, f.p.id, 1);
    assert.throws(() => productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1), /CONFLICT/);
    assert.equal(
      unzip(productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 2).bytes)[
        'caption.txt'
      ].toString(),
      'new caption'
    );
  } finally {
    f.s.close();
  }
});
test('active scoped editor can export; pending/reviewer/other client and revoked grants cannot read owner files', () => {
  const f = fixture();
  try {
    assert.throws(() => productionSvgExport(f.s, f.other.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
    const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.client.id]);
    assert.throws(() => productionSvgExport(f.s, f.editor.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
    const active = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
    assert.deepEqual(
      productionSvgExport(f.s, f.editor.id, f.client.id, f.p.id, 1).bytes,
      productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1).bytes
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(() => productionSvgExport(f.s, f.editor.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
    const review = f.s.team.invite(f.owner.id, f.other.email, 'reviewer', [], [f.client.id]);
    f.s.team.respond(f.other.id, review.id, true, review.version);
    assert.throws(() => productionSvgExport(f.s, f.other.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('moved or deleted projects never export through an old client or get recreated', () => {
  const f = fixture();
  try {
    const c = f.s.clients.save(f.owner.id, {
      name: '別品牌',
      audience: '別',
      goal: '別',
      voice: '簡',
      visualRules: '空',
      pillars: '字',
      avoid: '假',
      accent: '#205b4a',
    });
    f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
    assert.throws(() => productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 2), /NOT_FOUND/);
    assert.equal(productionSvgExport(f.s, f.owner.id, c.id, f.p.id, 2).manifest.clientId, c.id);
    f.s.delete(f.owner.id, f.p.id, 2);
    const before = f.snapshot();
    assert.throws(() => productionSvgExport(f.s, f.owner.id, c.id, f.p.id, 2), /NOT_FOUND/);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('overflow blocks the whole export and invalid stored remote media is rejected before creating a ZIP', () => {
  const f = fixture();
  try {
    const p = f.s.save(f.owner.id, {
      ...f.draft,
      design: { ratio: '1:1', template: 'minimal', font: 'sans', textScale: 1.15 },
      slides: f.draft.slides.map(s => ({
        ...s,
        body: '가'.repeat(500),
        headline: '한'.repeat(80),
      })),
    })!;
    const before = f.snapshot();
    assert.throws(
      () => productionSvgExport(f.s, f.owner.id, f.client.id, p.id, 1),
      /EXPORT_OVERFLOW/
    );
    assert.equal(f.snapshot(), before);
    f.s.module('bad-old-media', db => () => {
      const bad = {
        ...f.draft,
        slides: f.draft.slides.map(s => ({
          ...s,
          image: 'https://example.invalid/forbidden.png',
        })),
      };
      db.prepare('UPDATE projects SET body=? WHERE id=?').run(JSON.stringify(bad), f.p.id);
    })();
    assert.throws(() => productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1), /사진/);
  } finally {
    f.s.close();
  }
});

test('PNG source snapshot is bounded, exact saved version and hash; repeated reads preserve all tables', () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      source = productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1),
      { snapshotHash, ...body } = source;
    assert.equal(snapshotHash, createHash('sha256').update(JSON.stringify(body)).digest('hex'));
    assert.equal(source.height, 1350);
    assert.equal(source.cards.length, 2);
    assert.match(source.cards[0], /한글 &amp; &lt;첫장&gt;/);
    assert.doesNotMatch(
      JSON.stringify(source),
      /PRIVATE_SOURCE_ONLY|owner@|editor@|synthetic-password/
    );
    assert.deepEqual(productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1), source);
    assert.equal(f.snapshot(), before);
    for (const [ratio, height] of [
      ['1:1', 1080],
      ['4:5', 1350],
      ['9:16', 1920],
    ] as const) {
      const p = f.s.save(f.owner.id, {
        ...f.draft,
        design: { ratio, template: 'minimal', font: 'sans', textScale: 1 },
      })!;
      assert.equal(productionPngSource(f.s, f.owner.id, f.client.id, p.id, 1).height, height);
    }
  } finally {
    f.s.close();
  }
});
test('PNG final source check rechecks current grants, exact version, same-version content hash, deletion and move', () => {
  const f = fixture();
  try {
    const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.client.id]),
      grant = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
    const first = productionPngSource(f.s, f.editor.id, f.client.id, f.p.id, 1);
    f.s.module(
      'same-version-mutation',
      db => () =>
        db
          .prepare('UPDATE projects SET body=? WHERE id=?')
          .run(JSON.stringify({ ...f.draft, caption: 'changed' }), f.p.id)
    )();
    assert.notEqual(
      productionPngSource(f.s, f.editor.id, f.client.id, f.p.id, 1).snapshotHash,
      first.snapshotHash
    );
    f.s.team.remove(f.owner.id, invite.id, grant.version);
    assert.throws(() => productionPngSource(f.s, f.editor.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
    f.s.save(f.owner.id, f.draft, f.p.id, 1);
    assert.throws(() => productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1), /CONFLICT/);
    const other = f.s.clients.save(f.owner.id, {
      name: '別',
      audience: '別',
      goal: '別',
      voice: '簡',
      visualRules: '空',
      pillars: '字',
      avoid: '假',
      accent: '#205b4a',
    });
    f.s.save(f.owner.id, { ...f.draft, clientId: other.id }, f.p.id, 2);
    assert.throws(() => productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 3), /NOT_FOUND/);
    f.s.delete(f.owner.id, f.p.id, 3);
    const before = f.snapshot();
    assert.throws(() => productionPngSource(f.s, f.owner.id, other.id, f.p.id, 3), /NOT_FOUND/);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('PNG source shares overflow, old stored media and malformed scope guards', () => {
  const f = fixture();
  try {
    for (const v of [0, '1', 1.5, NaN])
      assert.throws(
        () => productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, v),
        /INVALID_EXPORT/
      );
    assert.throws(() => productionPngSource(f.s, f.other.id, f.client.id, f.p.id, 1), /NOT_FOUND/);
    const p = f.s.save(f.owner.id, {
      ...f.draft,
      design: { ratio: '1:1', template: 'minimal', font: 'sans', textScale: 1.15 },
      slides: f.draft.slides.map(s => ({
        ...s,
        body: '가'.repeat(500),
        headline: '한'.repeat(80),
      })),
    })!;
    assert.throws(
      () => productionPngSource(f.s, f.owner.id, f.client.id, p.id, 1),
      /EXPORT_OVERFLOW/
    );
    f.s.module(
      'bad-png-media',
      db => () =>
        db.prepare('UPDATE projects SET body=? WHERE id=?').run(
          JSON.stringify({
            ...f.draft,
            slides: f.draft.slides.map(s => ({
              ...s,
              image: 'https://example.invalid/photo.png',
            })),
          }),
          f.p.id
        )
    )();
    assert.throws(() => productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1), /사진/);
  } finally {
    f.s.close();
  }
});
