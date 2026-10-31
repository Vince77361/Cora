import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionPngSource } from '@/features/library/services/production-export';
import {
  retainSavedPngFile,
  retainSavedSvgFile,
  savedVideoFiles,
  deleteSavedVideoFile,
  classifySavedVideoFile,
} from '@/features/video/services/saved-video-files';
import { productionSvgFileSource } from '@/features/library/services/production-export';
import { renderSavedPng } from '@/features/library/services/production-png';
import { zip } from '@/features/card-editor/services/export';
const png = { fileKind: 'png' };
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@png.test', 'synthetic-password'),
    editor = s.signup('editor@png.test', 'synthetic-password'),
    other = s.signup('other@png.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 PNG',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const draft = {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      caption: '합성 PNG & 캡션',
      slides: [
        { id: 'one', headline: '한글 첫 카드', body: '정확 저장본' },
        { id: 'two', headline: '다음 카드', body: '명시 시간 없는 카드' },
      ],
    },
    p = s.save(owner.id, draft)!;
  const invitation = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]),
    grant = s.team.respond(editor.id, invitation.id, true, invitation.version),
    db = s.module('png-test', db => db);
  const source = productionPngSource(s, owner.id, c.id, p.id, 1),
    b = {
      action: 'render-and-save-png',
      confirm: true,
      actorId: owner.id,
      clientId: c.id,
      projectId: p.id,
      version: 1,
      snapshotHash: source.snapshotHash,
      requestId: randomUUID(),
    };
  const schema = () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()),
    mock: typeof renderSavedPng = async src =>
      ({
        bytes: zip([
          { name: 'transport.txt', bytes: new TextEncoder().encode('unit fixture; not PNG proof') },
        ]),
        filename: `cora-${src.projectId}-v${src.projectVersion}-png.zip`,
        manifest: { snapshotHash: src.snapshotHash },
      }) as Awaited<ReturnType<typeof renderSavedPng>>;
  return { s, owner, editor, other, c, draft, p, grant, db, source, b, schema, mock };
}
test('real server PNG raster preserves card count/order/geometry and explicitly differs from browser quality proof', async () => {
  const f = fixture();
  try {
    const out = await renderSavedPng(f.source, f.owner.id);
    assert.equal(out.manifest.rasterizer, 'sharp-server-svg');
    assert.equal(out.manifest.cards.length, 2);
    assert.deepEqual(
      out.manifest.cards.map(c => [c.name, c.width, c.height]),
      [
        ['cards/card-01.png', 1080, 1350],
        ['cards/card-02.png', 1080, 1350],
      ]
    );
    assert.ok(out.manifest.files.every(x => x.bytes > 0 && /^[a-f0-9]{64}$/.test(x.sha256)));
    assert.equal(out.manifest.policy.fontPixelQualityVerified, false);
    assert.equal(out.manifest.policy.browserPNGBytesEquivalentVerified, false);
  } finally {
    f.s.close();
  }
});
test('explicit PNG retention has optional no-DDL reads, kind isolation, immutable reuse and no project/revision writes', async () => {
  const f = fixture();
  try {
    const before = f.schema(),
      p = f.s.get(f.owner.id, f.p.id),
      revs = f.db.prepare('SELECT * FROM revisions').all();
    assert.deepEqual(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, png), {
      total: 0,
      items: [],
    });
    assert.equal(f.schema(), before);
    const out = await retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, f.mock);
    assert.equal(out.receipt.format, 'cora-saved-png-file-v1');
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 0);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'svg' }).total, 0);
    assert.equal(savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, png).total, 1);
    assert.throws(() => savedVideoFiles(f.s, f.other.id, f.c.id, undefined, png), /NOT_FOUND/);
    assert.deepEqual(f.s.get(f.owner.id, f.p.id), p);
    assert.deepEqual(f.db.prepare('SELECT * FROM revisions').all(), revs);
    f.s.save(f.owner.id, { ...f.draft, caption: 'edited' }, f.p.id, 1);
    const fail: typeof renderSavedPng = async () => {
      throw new Error('must not rasterize');
    };
    const reused = await retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, fail);
    assert.equal(reused.reused, true);
    assert.equal(reused.receipt.projectVersion, 1);
    assert.equal(reused.receipt.currentProjectVersion, 2);
    classifySavedVideoFile(
      f.s,
      f.owner.id,
      {
        action: 'classify-stored-file',
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: f.p.id,
        fileId: out.receipt.id,
        sha256: out.receipt.sha256,
        expectedVersion: 0,
        organization: { folder: '카드', tags: ['검토'] },
      },
      () => f.owner.id
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { ...png, folder: '카드', tag: '검토' })
        .total,
      1
    );
    deleteSavedVideoFile(
      f.s,
      f.owner.id,
      {
        action: 'delete-stored-file',
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: f.p.id,
        fileId: out.receipt.id,
        sha256: out.receipt.sha256,
      },
      () => f.owner.id
    );
    await assert.rejects(
      retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, fail),
      /FILE_DELETED/
    );
  } finally {
    f.s.close();
  }
});
test('PNG rejects uploaded bytes/settings/confirm/hash/actor and raster failure before first DDL', async () => {
  const f = fixture();
  try {
    const schema = f.schema();
    for (const patch of [
      { bytes: [] },
      { url: 'https://invalid.test' },
      { ratio: '9:16' },
      { confirm: false },
      { actorId: f.other.id },
      { version: 2 },
      { snapshotHash: '0'.repeat(64) },
    ])
      await assert.rejects(
        retainSavedPngFile(f.s, f.owner.id, { ...f.b, ...patch }, () => f.owner.id, f.mock)
      );
    await assert.rejects(
      retainSavedPngFile(
        f.s,
        f.owner.id,
        f.b,
        () => f.owner.id,
        async () => {
          throw new Error('raster-failed');
        }
      ),
      /raster-failed/
    );
    assert.equal(f.schema(), schema);
  } finally {
    f.s.close();
  }
});
test('late raster edits/same-v mutation/session/revoked grant/deletion/movement discard output and first DDL', async () => {
  for (const mode of ['version', 'same-version', 'session', 'grant', 'delete', 'move']) {
    const f = fixture();
    try {
      let actor = f.editor.id;
      const render: typeof renderSavedPng = async (src, id) => {
        const out = await f.mock(src, id);
        if (mode === 'version') f.s.save(f.owner.id, { ...f.draft, caption: 'new' }, f.p.id, 1);
        if (mode === 'same-version')
          f.db
            .prepare('UPDATE projects SET body=? WHERE id=?')
            .run(JSON.stringify({ ...f.draft, caption: 'same-v changed' }), f.p.id);
        if (mode === 'session') actor = f.other.id;
        if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
        if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
        if (mode === 'move') {
          const c = f.s.clients.save(f.owner.id, { ...f.c, name: '다른' });
          f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
        }
        return out;
      };
      await assert.rejects(
        retainSavedPngFile(f.s, f.editor.id, { ...f.b, actorId: actor }, () => actor, render)
      );
      assert.equal(
        f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='saved_video_files'").get(),
        undefined
      );
    } finally {
      f.s.close();
    }
  }
});
test('PNG/SVG retain separate identities and same request kind conflicts without raster retry; old SVG bytes remain identical', async () => {
  const f = fixture();
  try {
    const src = productionSvgFileSource(f.s, f.owner.id, f.c.id, f.p.id, 1),
      out = await retainSavedSvgFile(
        f.s,
        f.owner.id,
        { ...f.b, action: 'save-saved-svg', snapshotHash: src.snapshotHash },
        () => f.owner.id
      ),
      row = f.db.prepare('SELECT * FROM saved_video_files WHERE id=?').get(out.receipt.id);
    await assert.rejects(
      retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, f.mock),
      /CONFLICT/
    );
    await retainSavedPngFile(
      f.s,
      f.owner.id,
      { ...f.b, requestId: randomUUID() },
      () => f.owner.id,
      f.mock
    );
    assert.deepEqual(
      f.db.prepare('SELECT * FROM saved_video_files WHERE id=?').get(out.receipt.id),
      row
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, png).total, 1);
  } finally {
    f.s.close();
  }
});
test('simultaneous explicit PNG request commits once; insertion failure rolls back kind migration and technical cap includes PNG', async () => {
  const f = fixture();
  try {
    const [a, b] = await Promise.all([
      retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, f.mock),
      retainSavedPngFile(f.s, f.owner.id, f.b, () => f.owner.id, f.mock),
    ]);
    assert.equal(a.receipt.id, b.receipt.id);
    assert.equal(Number(a.reused) + Number(b.reused), 1);
    f.db.prepare('UPDATE saved_video_files SET byte_length=200000000').run();
    await assert.rejects(
      retainSavedPngFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.mock
      ),
      /FILE_STORAGE_LIMIT/
    );
  } finally {
    f.s.close();
  }
  const g = fixture();
  try {
    const schema = g.schema();
    g.db.exec(
      "CREATE TABLE saved_video_files(id TEXT PRIMARY KEY,user_id TEXT,client_id TEXT,project_id TEXT,project_version INTEGER,actor_id TEXT,request_id TEXT,snapshot_hash TEXT,sha256 TEXT,byte_length INTEGER,filename TEXT,created TEXT,bytes BLOB);CREATE TRIGGER fail_png BEFORE INSERT ON saved_video_files BEGIN SELECT RAISE(ABORT,'png-insert-failure'); END"
    );
    const before = g.schema();
    await assert.rejects(
      retainSavedPngFile(g.s, g.owner.id, g.b, () => g.owner.id, g.mock),
      /png-insert-failure/
    );
    assert.equal(g.schema(), before);
    assert.equal(
      g.db.prepare("SELECT 1 FROM cora_schema_steps WHERE id='saved-file-kinds-v1'").get(),
      undefined
    );
  } finally {
    g.s.close();
  }
});
