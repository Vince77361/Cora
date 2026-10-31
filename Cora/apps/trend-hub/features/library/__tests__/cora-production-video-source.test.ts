import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  productionSvgExport,
  productionPngSource,
  productionVideoSource,
  productionVideoPackage,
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
function timed(f: ReturnType<typeof fixture>) {
  const draft = {
    ...f.draft,
    design: {
      ratio: '9:16' as const,
      template: 'minimal' as const,
      font: 'sans' as const,
      textScale: 1,
    },
    slides: f.draft.slides.map((s, i) => ({
      ...s,
      seconds: i ? 5 : 2,
      subtitle: i ? '' : '  한글 자막\r\n두 줄  ',
      ...(i ? {} : { keyword: '한글' }),
    })),
  };
  const p = f.s.save(f.owner.id, draft)!;
  return { draft, p };
}
test('video source binds exact scene order/timing/text, renderer normalization and silent spans to a saved hash', () => {
  const f = fixture();
  try {
    const { draft, p } = timed(f),
      before = f.snapshot(),
      source = productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1),
      { snapshotHash, ...data } = source;
    assert.equal(snapshotHash, createHash('sha256').update(JSON.stringify(data)).digest('hex'));
    assert.equal(source.totalSeconds, 7);
    assert.equal(source.height, 1920);
    assert.equal(source.ratio, '9:16');
    assert.deepEqual(
      source.scenes.map(({ svg, ...s }) => s),
      draft.slides.map((s, i) => ({
        id: s.id,
        seconds: s.seconds,
        subtitle: s.subtitle,
        ...(s.keyword ? { keyword: s.keyword } : {}),
        start: i ? 2 : 0,
        end: i ? 7 : 2,
      }))
    );
    assert.deepEqual(source.rendererTimeline, [
      { seconds: 2, subtitle: '한글 자막\n두 줄', keyword: '한글' },
      { seconds: 5, subtitle: '' },
    ]);
    assert.equal(source.subtitles, '1\n00:00:00,000 --> 00:00:02,000\n한글 자막\n두 줄\n\n');
    assert.match(source.scenes[0].svg, /한글 &amp; &lt;첫장&gt;/);
    assert.deepEqual(productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1), source);
    assert.equal(f.snapshot(), before);
    assert.doesNotMatch(JSON.stringify(source), /PRIVATE_SOURCE_ONLY|owner@|synthetic-password/);
    assert.equal(source.policy.rendered, false);
  } finally {
    f.s.close();
  }
});
test('video source package preserves independently hashed SVG/timing/SRT/caption bytes without writes or MP4', () => {
  const f = fixture();
  try {
    const { p } = timed(f),
      before = f.snapshot(),
      out = productionVideoPackage(f.s, f.owner.id, f.client.id, p.id, 1),
      files = unzip(out.bytes);
    assert.equal(Object.keys(files).length, 7);
    for (const e of out.manifest.files) {
      assert.equal(files[e.name].length, e.bytes);
      assert.equal(createHash('sha256').update(files[e.name]).digest('hex'), e.sha256);
    }
    const source = productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1),
      t = JSON.parse(files['timeline.json'].toString());
    assert.equal(t.scenes[0].file, 'scenes/scene-01.svg');
    assert.equal(t.scenes[1].end, 7);
    assert.equal(t.scenes[0].subtitle, source.scenes[0].subtitle);
    assert.equal(files['subtitles.srt'].toString(), source.subtitles);
    assert.equal(out.manifest.snapshotHash, source.snapshotHash);
    assert.deepEqual(
      productionVideoPackage(f.s, f.owner.id, f.client.id, p.id, 1).bytes,
      out.bytes
    );
    assert.equal(f.snapshot(), before);
    assert.ok(!Object.keys(files).some(n => /mp4|project.json/i.test(n)));
    assert.doesNotMatch(
      Buffer.concat(Object.values(files)).toString(),
      /PRIVATE_SOURCE_ONLY|owner@|synthetic-password/
    );
  } finally {
    f.s.close();
  }
});
test('legacy cards without explicit timing or subtitle fail video handoff while existing SVG/PNG still work', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    assert.throws(
      () => productionVideoSource(f.s, f.owner.id, f.client.id, f.p.id, 1),
      /EXPORT_TIMING_REQUIRED/
    );
    assert.throws(
      () => productionVideoPackage(f.s, f.owner.id, f.client.id, f.p.id, 1),
      /EXPORT_TIMING_REQUIRED/
    );
    productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1);
    productionSvgExport(f.s, f.owner.id, f.client.id, f.p.id, 1);
    assert.equal(f.snapshot(), before);
    const p = f.s.save(f.owner.id, {
      ...f.draft,
      slides: f.draft.slides.map(s => ({ ...s, seconds: 3 })),
    })!;
    assert.throws(
      () => productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1),
      /EXPORT_TIMING_REQUIRED/
    );
  } finally {
    f.s.close();
  }
});
test('video checks detect same-version timing/subtitle mutation and newer versions without changing content', () => {
  const f = fixture();
  try {
    const { draft, p } = timed(f),
      a = productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1);
    f.s.module(
      'same-version-video',
      db => () =>
        db.prepare('UPDATE projects SET body=? WHERE id=?').run(
          JSON.stringify({
            ...draft,
            slides: draft.slides.map(s => ({ ...s, seconds: 4, subtitle: '바뀐 한글' })),
          }),
          p.id
        )
    )();
    const b = productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1);
    assert.notEqual(b.snapshotHash, a.snapshotHash);
    assert.equal(b.totalSeconds, 8);
    f.s.save(f.owner.id, draft, p.id, 1);
    assert.throws(() => productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1), /CONFLICT/);
    assert.equal(productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 2).projectVersion, 2);
  } finally {
    f.s.close();
  }
});
test('video sources and packages require current accepted editor scope; revoke, pending and reviewer block', () => {
  const f = fixture();
  try {
    const { p } = timed(f);
    const i = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.client.id]);
    assert.throws(() => productionVideoSource(f.s, f.editor.id, f.client.id, p.id, 1), /NOT_FOUND/);
    const a = f.s.team.respond(f.editor.id, i.id, true, i.version);
    assert.deepEqual(
      productionVideoPackage(f.s, f.editor.id, f.client.id, p.id, 1).bytes,
      productionVideoPackage(f.s, f.owner.id, f.client.id, p.id, 1).bytes
    );
    f.s.team.remove(f.owner.id, i.id, a.version);
    assert.throws(() => productionVideoSource(f.s, f.editor.id, f.client.id, p.id, 1), /NOT_FOUND/);
    assert.throws(
      () => productionVideoPackage(f.s, f.editor.id, f.client.id, p.id, 1),
      /NOT_FOUND/
    );
    const i2 = f.s.team.invite(f.owner.id, f.other.email, 'reviewer', [], [f.client.id]);
    f.s.team.respond(f.other.id, i2.id, true, i2.version);
    assert.throws(() => productionVideoSource(f.s, f.other.id, f.client.id, p.id, 1), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('video handoff rejects stale client, moved/deleted projects and never recreates result files', () => {
  const f = fixture();
  try {
    const { draft, p } = timed(f),
      c = f.s.clients.save(f.owner.id, {
        name: '別',
        audience: '別',
        goal: '別',
        voice: '簡',
        visualRules: '空',
        pillars: '字',
        avoid: '假',
        accent: '#205b4a',
      });
    f.s.save(f.owner.id, { ...draft, clientId: c.id }, p.id, 1);
    assert.throws(() => productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 2), /NOT_FOUND/);
    productionVideoSource(f.s, f.owner.id, c.id, p.id, 2);
    f.s.delete(f.owner.id, p.id, 2);
    const before = f.snapshot();
    assert.throws(() => productionVideoPackage(f.s, f.owner.id, c.id, p.id, 2), /NOT_FOUND/);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('invalid old timings/media/overflow and malformed IDs fail closed; deferred rendering routes stay gated', () => {
  const f = fixture();
  try {
    const { draft, p } = timed(f);
    for (const v of [0, '1', NaN, 1.5])
      assert.throws(
        () => productionVideoSource(f.s, f.owner.id, f.client.id, p.id, v),
        /INVALID_EXPORT/
      );
    assert.throws(
      () => productionVideoSource(f.s, f.owner.id, '../client', p.id, 1),
      /INVALID_EXPORT/
    );
    for (const change of [
      { seconds: 0 },
      { subtitle: 'bad\u0001' },
      { image: 'https://example.invalid/image.png' },
    ]) {
      f.s.module(
        'bad-old-video',
        db => () =>
          db
            .prepare('UPDATE projects SET body=? WHERE id=?')
            .run(
              JSON.stringify({ ...draft, slides: draft.slides.map(s => ({ ...s, ...change })) }),
              p.id
            )
      )();
      assert.throws(() => productionVideoSource(f.s, f.owner.id, f.client.id, p.id, 1));
    }
    const overflow = f.s.save(f.owner.id, {
      ...draft,
      design: { ratio: '1:1', template: 'minimal', font: 'sans', textScale: 1.15 },
      slides: draft.slides.map(s => ({
        ...s,
        body: '가'.repeat(500),
        headline: '한'.repeat(80),
      })),
    })!;
    assert.throws(
      () => productionVideoSource(f.s, f.owner.id, f.client.id, overflow.id, 1),
      /EXPORT_OVERFLOW/
    );
    assert.equal(releaseDenial('/api/cora/production-export', 'GET', undefined, 'focused'), null);
    for (const [path, method] of [
      ['/api/cora/video', 'POST'],
      ['/api/cora/video/x', 'GET'],
      ['/api/cora/production-export', 'POST'],
    ])
      assert.ok(releaseDenial(path, method, {}, 'focused'));
  } finally {
    f.s.close();
  }
});
