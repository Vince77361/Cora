import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
import { renderSavedVideo } from '@/features/video/services/production-video';
import { retainSavedVideoFile, savedVideoFiles } from '@/features/video/services/saved-video-files';
import {
  orphanSavedFiles,
  deleteOrphanSavedFile,
} from '@/features/library/services/saved-file-orphans';
import { zip } from '@/features/card-editor/services/export';
// RF056 independent service checks (Claude E) of the owner-only orphan list/cleanup contract (Codex S159 helper bytes).
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@orphan-clean.test', 'synthetic-password'),
    editor = s.signup('editor@orphan-clean.test', 'synthetic-password'),
    other = s.signup('other@orphan-clean.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 파일',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const c2 = s.clients.save(owner.id, {
    name: '다른 고객사',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const inv = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, inv.id, true, inv.version);
  const draft = {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: c.id,
    slides: [
      { id: 'one', headline: '자료 확인', body: '합성 내용', seconds: 1, subtitle: '자막' },
      { id: 'two', headline: '다음 장면', body: '합성 내용', seconds: 2, subtitle: '' },
    ],
  };
  const bytes = zip([
    {
      name: 'unit-only.txt',
      bytes: new TextEncoder().encode('synthetic transport fixture; no real MP4'),
    },
  ]);
  const project = () => {
    const p = s.save(owner.id, draft)!,
      source = productionVideoSource(s, owner.id, c.id, p.id, 1);
    const render = async () =>
      ({
        bytes,
        filename: `cora-${p.id}-v1-video.zip`,
        manifest: { snapshotHash: source.snapshotHash },
      }) as Awaited<ReturnType<typeof renderSavedVideo>>;
    const request = (requestId = randomUUID()) => ({
      action: 'render-and-save',
      confirm: true,
      actorId: owner.id,
      clientId: c.id,
      projectId: p.id,
      version: 1,
      snapshotHash: source.snapshotHash,
      requestId,
    });
    const retain = (b = request()) => retainSavedVideoFile(s, owner.id, b, () => owner.id, render);
    return { p, retain, request };
  };
  const raw = s.module('orphan-clean-test', db => db);
  const rows = () =>
    raw.prepare('SELECT id,length(bytes) n FROM saved_video_files ORDER BY id').all();
  const tables = () =>
    JSON.stringify(raw.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all());
  const cleanup = (
    f: { id: string; projectId: string; projectVersion: number; sha256: string },
    patch: Record<string, unknown> = {},
    actor = owner.id,
    current: () => string | undefined = () => actor
  ) =>
    deleteOrphanSavedFile(
      s,
      actor,
      {
        action: 'delete-orphan-file',
        confirm: true,
        actorId: actor,
        clientId: c.id,
        projectId: f.projectId,
        fileId: f.id,
        projectVersion: f.projectVersion,
        sha256: f.sha256,
        ...patch,
      },
      current
    );
  return { s, owner, editor, other, c, c2, draft, project, rows, tables, cleanup, raw };
}
const own = (f: ReturnType<typeof fixture>) => () => f.owner.id;
test('quota stays full after project deletion until the owner explicitly cleans one orphan; then exactly one new file fits', async () => {
  const f = fixture();
  try {
    const a = f.project();
    for (let i = 0; i < 100; i++) await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    await assert.rejects(f.project().retain(), /FILE_STORAGE_LIMIT/);
    const list = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f));
    assert.equal(list.total, 100);
    assert.ok(
      list.items.every(
        x => x.reason === 'project-deleted' && x.projectId === a.p.id && typeof x.bytes === 'number'
      )
    );
    const r = f.cleanup(list.items[0]);
    assert.equal(r.reused, false);
    assert.equal(orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).total, 99);
    const b = f.project();
    await b.retain();
    await assert.rejects(b.retain(), /FILE_STORAGE_LIMIT/);
    const again = f.cleanup(list.items[0]);
    assert.equal(again.reused, true);
    assert.equal(again.deletedAt, r.deletedAt);
  } finally {
    f.s.close();
  }
});
test('moved project: orphan list/cleanup work; moving back keeps the cleaned file deleted and the normal library hides it', async () => {
  const f = fixture();
  try {
    const a = f.project();
    const kept = await a.retain(),
      gone = await a.retain();
    f.s.save(f.owner.id, { ...f.draft, clientId: f.c2.id }, a.p.id, 1);
    const list = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f));
    assert.equal(list.total, 2);
    assert.ok(list.items.every(x => x.reason === 'project-moved'));
    f.cleanup(list.items.find(x => x.id === gone.receipt.id)!);
    f.s.save(f.owner.id, { ...f.draft, clientId: f.c.id }, a.p.id, 2);
    const visible = savedVideoFiles(f.s, f.owner.id, f.c.id);
    assert.equal(visible.total, 1);
    assert.equal(visible.items![0].id, kept.receipt.id);
    assert.equal(orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).total, 0);
    // A file whose project is visible again is no longer an orphan and cannot be cleaned through this path.
    assert.throws(
      () =>
        f.cleanup({
          id: kept.receipt.id,
          projectId: a.p.id,
          projectVersion: 1,
          sha256: kept.receipt.sha256,
        }),
      /CONFLICT/
    );
    // Retrying the cleaned file now that its project is back is refused, not reported as a fresh cleanup.
    assert.throws(
      () =>
        f.cleanup({
          id: gone.receipt.id,
          projectId: a.p.id,
          projectVersion: 1,
          sha256: gone.receipt.sha256,
        }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('the original request id of a cleaned orphan cannot regenerate or restore the file', async () => {
  const f = fixture();
  try {
    const a = f.project(),
      b = a.request(),
      out = await a.retain(b);
    f.s.save(f.owner.id, { ...f.draft, clientId: f.c2.id }, a.p.id, 1);
    f.cleanup({
      id: out.receipt.id,
      projectId: a.p.id,
      projectVersion: 1,
      sha256: out.receipt.sha256,
    });
    f.s.save(f.owner.id, { ...f.draft, clientId: f.c.id }, a.p.id, 2);
    await assert.rejects(a.retain(b), /^Error: FILE_DELETED$/);
    assert.equal(JSON.stringify(f.rows()), JSON.stringify([{ id: out.receipt.id, n: 0 }]));
  } finally {
    f.s.close();
  }
});
test('editor, outsider and visible-project files are refused without any write', async () => {
  const f = fixture();
  try {
    const a = f.project(),
      out = await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    const item = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).items[0],
      before = f.tables(),
      rows = JSON.stringify(f.rows());
    assert.throws(() => orphanSavedFiles(f.s, f.editor.id, f.c.id, () => f.editor.id), /NOT_FOUND/);
    assert.throws(() => orphanSavedFiles(f.s, f.other.id, f.c.id, () => f.other.id), /NOT_FOUND/);
    assert.throws(() => f.cleanup(item, {}, f.editor.id), /NOT_FOUND/);
    assert.throws(() => f.cleanup(item, {}, f.other.id), /NOT_FOUND/);
    assert.throws(() => f.cleanup(item, { clientId: f.c2.id }), /NOT_FOUND/);
    const b = f.project(),
      live = await b.retain();
    assert.throws(
      () =>
        f.cleanup({
          id: live.receipt.id,
          projectId: b.p.id,
          projectVersion: 1,
          sha256: live.receipt.sha256,
        }),
      /CONFLICT/
    );
    assert.equal(f.tables(), before);
    assert.equal(
      JSON.stringify(f.rows().filter(r => (r as { id: string }).id !== live.receipt.id)),
      rows
    );
    assert.ok(f.rows().some(r => (r as { id: string }).id === out.receipt.id));
  } finally {
    f.s.close();
  }
});
test('wrong receipt hash, wrong project version and malformed requests change nothing', async () => {
  const f = fixture();
  try {
    const a = f.project();
    await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    const item = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).items[0],
      before = f.tables(),
      rows = JSON.stringify(f.rows());
    assert.throws(() => f.cleanup(item, { sha256: '0'.repeat(64) }), /CONFLICT/);
    assert.throws(() => f.cleanup(item, { projectVersion: 2 }), /CONFLICT/);
    for (const patch of [
      { confirm: false },
      { action: 'delete-stored-file' },
      { sha256: 'x' },
      { projectVersion: 0 },
      { extra: 1 },
      { fileId: '../x' },
    ])
      assert.throws(() => f.cleanup(item, patch), /INVALID_FILE_REQUEST/);
    assert.equal(f.tables(), before);
    assert.equal(JSON.stringify(f.rows()), rows);
    assert.equal(orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).total, 1);
  } finally {
    f.s.close();
  }
});
test('a session change before or after the write rolls back the deletion record, blob clearing and first deletion table', async () => {
  const f = fixture();
  try {
    const a = f.project();
    await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    const item = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).items[0],
      before = f.tables(),
      rows = JSON.stringify(f.rows());
    assert.ok(!before.includes('saved_video_file_deletions'));
    for (const changeAt of [1, 2, 3]) {
      let n = 0;
      const current = () => (++n >= changeAt ? f.other.id : f.owner.id);
      assert.throws(
        () => f.cleanup(item, {}, f.owner.id, current),
        /SESSION_CHANGED/,
        'change at call ' + changeAt
      );
      assert.equal(f.tables(), before, 'schema at ' + changeAt);
      assert.equal(JSON.stringify(f.rows()), rows, 'blob at ' + changeAt);
    }
    assert.throws(
      () => orphanSavedFiles(f.s, f.owner.id, f.c.id, () => f.other.id),
      /SESSION_CHANGED/
    );
    assert.equal(f.cleanup(item).reused, false);
  } finally {
    f.s.close();
  }
});
test('a failing blob update rolls back the deletion record and the first deletion table', async () => {
  const f = fixture();
  try {
    const a = f.project();
    await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    const item = orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).items[0];
    f.raw.exec(
      "CREATE TRIGGER fail_clear BEFORE UPDATE OF bytes ON saved_video_files BEGIN SELECT RAISE(ABORT,'synthetic failure'); END"
    );
    const before = f.tables(),
      rows = JSON.stringify(f.rows());
    assert.throws(() => f.cleanup(item), /synthetic failure/);
    assert.equal(f.tables(), before);
    assert.equal(JSON.stringify(f.rows()), rows);
    f.raw.exec('DROP TRIGGER fail_clear');
    assert.equal(f.cleanup(item).reused, false);
  } finally {
    f.s.close();
  }
});
test('the orphan list is read-only: no schema, marker or row change, including before any file table exists', async () => {
  const f = fixture();
  try {
    const empty = f.tables();
    assert.deepEqual(orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f)).items, []);
    assert.equal(f.tables(), empty);
    const a = f.project();
    await a.retain();
    f.s.delete(f.owner.id, a.p.id, 1);
    const before = f.tables(),
      rows = JSON.stringify(f.rows()),
      steps = JSON.stringify(f.raw.prepare('SELECT * FROM cora_schema_steps ORDER BY id').all());
    orphanSavedFiles(f.s, f.owner.id, f.c.id, own(f));
    assert.equal(f.tables(), before);
    assert.equal(JSON.stringify(f.rows()), rows);
    assert.equal(
      JSON.stringify(f.raw.prepare('SELECT * FROM cora_schema_steps ORDER BY id').all()),
      steps
    );
  } finally {
    f.s.close();
  }
});
