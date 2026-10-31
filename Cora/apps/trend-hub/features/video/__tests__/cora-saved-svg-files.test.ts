import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  productionSvgFileSource,
  productionVideoSource,
} from '@/features/library/services/production-export';
import {
  retainSavedSvgFile,
  retainSavedVideoFile,
  savedVideoFiles,
  savedVideoFileReuse,
  classifySavedVideoFile,
  deleteSavedVideoFile,
} from '@/features/video/services/saved-video-files';
import { renderSavedVideo } from '@/features/video/services/production-video';
import { AccountService } from '@/features/auth/services/account';
import { zip } from '@/features/card-editor/services/export';
import { releaseDenial } from '@/lib/http/release';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@svg.test', 'synthetic-password'),
    editor = s.signup('editor@svg.test', 'synthetic-password'),
    other = s.signup('other@svg.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 SVG',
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
      caption: '합성 & 캡션',
      slides: [
        { id: 'one', headline: '한글 & 첫 장', body: '저장 내용' },
        { id: 'two', headline: '다음 장', body: '시간 없는 카드' },
      ],
    },
    p = s.save(owner.id, draft)!;
  const invitation = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]),
    grant = s.team.respond(editor.id, invitation.id, true, invitation.version);
  const db = s.module('svg-test', db => db),
    schema = () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()),
    rows = () => db.prepare('SELECT * FROM saved_video_files').all();
  const source = productionSvgFileSource(s, owner.id, c.id, p.id, 1),
    b = {
      action: 'save-saved-svg',
      confirm: true,
      actorId: owner.id,
      clientId: c.id,
      projectId: p.id,
      version: 1,
      snapshotHash: source.snapshotHash,
      requestId: randomUUID(),
    };
  const video = async () => {
    const p2 = s.save(owner.id, {
        ...draft,
        slides: draft.slides.map(x => ({ ...x, seconds: 1, subtitle: '' })),
      })!,
      v = productionVideoSource(s, owner.id, c.id, p2.id, 1),
      bytes = zip([
        { name: 'mock.txt', bytes: new TextEncoder().encode('unit transport fixture only') },
      ]);
    return retainSavedVideoFile(
      s,
      owner.id,
      {
        ...b,
        action: 'render-and-save',
        projectId: p2.id,
        snapshotHash: v.snapshotHash,
        requestId: randomUUID(),
      },
      () => owner.id,
      async () =>
        ({
          bytes,
          filename: `cora-${p2.id}-v1-video.zip`,
          manifest: { snapshotHash: v.snapshotHash },
        }) as Awaited<ReturnType<typeof renderSavedVideo>>
    );
  };
  return { s, owner, editor, other, c, draft, p, grant, db, schema, rows, source, b, video };
}
const svg = { fileKind: 'svg' };
test('untimed saved cards retain exact SVG bytes only after explicit request; reads are optional and kinds stay separate', async () => {
  const f = fixture();
  try {
    const schema = f.schema(),
      before = f.s.get(f.owner.id, f.p.id),
      revisions = f.db.prepare('SELECT * FROM revisions').all();
    assert.deepEqual(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, svg), {
      total: 0,
      items: [],
    });
    assert.equal(f.schema(), schema);
    assert.equal(releaseDenial('/api/cora/production-files', 'POST', f.b, 'focused'), null);
    const out = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id);
    assert.equal(out.reused, false);
    assert.equal(out.receipt.format, 'cora-saved-svg-file-v1');
    assert.equal(out.receipt.sha256, createHash('sha256').update(f.source.bytes).digest('hex'));
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 0);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, svg).total, 1);
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id), /NOT_FOUND/);
    const download = savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id, svg);
    assert.deepEqual(new Uint8Array(download.bytes!), f.source.bytes);
    assert.equal(
      'bytes' in
        savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, { ...svg, metadata: true }),
      false
    );
    assert.deepEqual(f.s.get(f.owner.id, f.p.id), before);
    assert.deepEqual(f.db.prepare('SELECT * FROM revisions').all(), revisions);
    assert.ok(f.draft.slides.every(x => !('seconds' in x)));
  } finally {
    f.s.close();
  }
});
test('legacy video reads cause no migration; first SVG adds default video kind without changing prior identities/bytes', async () => {
  const f = fixture();
  try {
    const video = await f.video(),
      prior = f.rows(),
      schema = f.schema();
    assert.ok(
      !f.db
        .prepare('PRAGMA table_info(saved_video_files)')
        .all()
        .some((r: any) => r.name === 'file_kind')
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, svg).total, 0);
    assert.equal(f.schema(), schema);
    const out = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id),
      old = f.rows().find((r: any) => r.id === video.receipt.id) as any;
    const { file_kind, ...original } = old;
    assert.equal(file_kind, 'video');
    assert.deepEqual(original, { ...(prior[0] as Record<string, unknown>) });
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 1);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, svg).total, 1);
    assert.equal(
      savedVideoFileReuse(f.s, f.owner.id, { ...f.b, fileKind: 'svg' })!.id,
      out.receipt.id
    );
    assert.throws(() => savedVideoFileReuse(f.s, f.owner.id, f.b), /CONFLICT/);
  } finally {
    f.s.close();
  }
});
test('failed first SVG insertion rolls back kind DDL/marker and preserves existing video row', async () => {
  const f = fixture();
  try {
    await f.video();
    f.db.exec(
      "CREATE TRIGGER fail_svg BEFORE INSERT ON saved_video_files BEGIN SELECT RAISE(ABORT,'svg-insert-failure'); END"
    );
    const schema = f.schema(),
      rows = f.rows();
    await assert.rejects(
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id),
      /svg-insert-failure/
    );
    assert.equal(f.schema(), schema);
    assert.deepEqual(f.rows(), rows);
    assert.equal(
      f.db.prepare("SELECT 1 FROM cora_schema_steps WHERE id='saved-file-kinds-v1'").get(),
      undefined
    );
  } finally {
    f.s.close();
  }
});
test('caller bytes/settings, stale version/hash, wrong actor/session and absent grants never create file schema', async () => {
  const f = fixture();
  try {
    const schema = f.schema();
    for (const patch of [
      { bytes: [] },
      { format: 'svg' },
      { url: 'https://invalid.test' },
      { seconds: 3 },
      { confirm: false },
      { actorId: f.other.id },
      { requestId: '' },
      { version: 2 },
      { snapshotHash: '0'.repeat(64) },
    ])
      await assert.rejects(
        retainSavedSvgFile(f.s, f.owner.id, { ...f.b, ...patch }, () => f.owner.id)
      );
    await assert.rejects(
      retainSavedSvgFile(f.s, f.other.id, { ...f.b, actorId: f.other.id }, () => f.other.id),
      /NOT_FOUND/
    );
    await assert.rejects(
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.other.id),
      /SESSION_CHANGED/
    );
    assert.equal(f.schema(), schema);
    assert.throws(
      () => savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: "svg' OR 1=1" }),
      /INVALID_FILE_REQUEST/
    );
  } finally {
    f.s.close();
  }
});
test('late source change, session, grant, movement or deletion blocks SVG bytes and first DDL', async () => {
  for (const mode of ['version', 'same-version', 'session', 'grant', 'move', 'delete']) {
    const f = fixture();
    try {
      let actor = f.editor.id;
      const prepare: typeof productionSvgFileSource = (...args) => {
        const out = productionSvgFileSource(...args);
        if (mode === 'version') f.s.save(f.owner.id, { ...f.draft, caption: 'new' }, f.p.id, 1);
        if (mode === 'same-version')
          f.db
            .prepare('UPDATE projects SET body=? WHERE id=?')
            .run(JSON.stringify({ ...f.draft, caption: 'same version changed' }), f.p.id);
        if (mode === 'session') actor = f.other.id;
        if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
        if (mode === 'move') {
          const c = f.s.clients.save(f.owner.id, { ...f.c, name: '이동' });
          f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
        }
        if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
        return out;
      };
      await assert.rejects(
        retainSavedSvgFile(f.s, f.editor.id, { ...f.b, actorId: actor }, () => actor, prepare)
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
test('exact request reuses original SVG after editing with no preparation; deleted request never regenerates', async () => {
  const f = fixture();
  try {
    const out = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id);
    f.s.save(f.owner.id, { ...f.draft, caption: 'edited' }, f.p.id, 1);
    const fail: typeof productionSvgFileSource = () => {
      throw new Error('must not prepare');
    };
    const reused = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id, fail);
    assert.equal(reused.reused, true);
    assert.equal(reused.receipt.projectVersion, 1);
    assert.equal(reused.receipt.currentProjectVersion, 2);
    const c = {
      action: 'classify-stored-file',
      confirm: true,
      actorId: f.owner.id,
      clientId: f.c.id,
      projectId: f.p.id,
      fileId: out.receipt.id,
      sha256: out.receipt.sha256,
      expectedVersion: 0,
      organization: { folder: '교육', tags: ['검토'] },
    };
    classifySavedVideoFile(f.s, f.owner.id, c, () => f.owner.id);
    assert.equal(
      savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, { ...svg, folder: '교육', tag: '검토' })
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
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id, fail),
      /FILE_DELETED/
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, svg).total, 0);
    assert.equal((f.rows()[0] as any).bytes.byteLength, 0);
  } finally {
    f.s.close();
  }
});
test('combined video/SVG capacity applies before migration; corrupted SVG bytes fail without repair', async () => {
  const f = fixture();
  try {
    await f.video();
    f.db.prepare('UPDATE saved_video_files SET byte_length=200000000').run();
    const schema = f.schema();
    await assert.rejects(
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id),
      /FILE_STORAGE_LIMIT/
    );
    assert.equal(f.schema(), schema);
    f.db.prepare('UPDATE saved_video_files SET byte_length=100').run();
    const out = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id);
    f.db
      .prepare('UPDATE saved_video_files SET bytes=? WHERE id=?')
      .run(new Uint8Array([1, 2, 3]), out.receipt.id);
    const rows = f.rows();
    assert.throws(
      () => savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id, svg),
      /FILE_CORRUPT/
    );
    assert.deepEqual(f.rows(), rows);
    f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
    assert.throws(() => savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, svg), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('SVG bytes and kind survive restart; account JSON omits bytes and owner deletion clears files', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-svg-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  let reopened: CoraStore | undefined;
  try {
    const out = await retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id);
    f.s.close();
    reopened = new CoraStore(file);
    assert.deepEqual(
      new Uint8Array(savedVideoFiles(reopened, f.owner.id, f.c.id, out.receipt.id, svg).bytes!),
      f.source.bytes
    );
    const account = reopened.module('account', db => new AccountService(db)),
      exported = account.export(f.owner.id);
    assert.equal((exported.tables.saved_video_files[0] as any).file_kind, 'svg');
    assert.equal('bytes' in (exported.tables.saved_video_files[0] as object), false);
    await account.delete(f.owner.id);
    assert.equal(
      (
        reopened
          .module('inspect', db => db)
          .prepare('SELECT count(*) n FROM saved_video_files')
          .get() as any
      ).n,
      0
    );
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
test('simultaneous same SVG request commits one immutable receipt and distinct request remains explicit', async () => {
  const f = fixture();
  try {
    const [a, b] = await Promise.all([
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id),
      retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id),
    ]);
    assert.equal(a.receipt.id, b.receipt.id);
    assert.equal(Number(a.reused) + Number(b.reused), 1);
    assert.equal(f.rows().length, 1);
    const other = await retainSavedSvgFile(
      f.s,
      f.owner.id,
      { ...f.b, requestId: randomUUID() },
      () => f.owner.id
    );
    assert.notEqual(other.receipt.id, a.receipt.id);
    assert.equal(f.rows().length, 2);
  } finally {
    f.s.close();
  }
});
test('overflow and remote image in current stored source block SVG retention before file DDL', async () => {
  for (const mode of ['overflow', 'remote']) {
    const f = fixture();
    try {
      const bad =
        mode === 'overflow'
          ? {
              ...f.draft,
              design: { ratio: '1:1', template: 'minimal', font: 'sans', textScale: 1.15 },
              slides: f.draft.slides.map(x => ({
                ...x,
                headline: '한'.repeat(80),
                body: '가'.repeat(500),
              })),
            }
          : {
              ...f.draft,
              slides: f.draft.slides.map(x => ({
                ...x,
                image: 'https://invalid.test/photo.png',
              })),
            };
      f.db.prepare('UPDATE projects SET body=? WHERE id=?').run(JSON.stringify(bad), f.p.id);
      await assert.rejects(retainSavedSvgFile(f.s, f.owner.id, f.b, () => f.owner.id));
      assert.equal(
        f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='saved_video_files'").get(),
        undefined
      );
    } finally {
      f.s.close();
    }
  }
});
