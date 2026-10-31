import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
import { renderSavedVideo } from '@/features/video/services/production-video';
import {
  retainSavedVideoFile,
  savedVideoFiles,
  deleteSavedVideoFile,
  savedVideoFileReuse,
  savedVideoFileDeletionStatus,
  classifySavedVideoFile,
} from '@/features/video/services/saved-video-files';
import { zip } from '@/features/card-editor/services/export';
import { AccountService } from '@/features/auth/services/account';
import { releaseDenial } from '@/lib/http/release';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@files.test', 'synthetic-password'),
    editor = s.signup('editor@files.test', 'synthetic-password'),
    other = s.signup('other@files.test', 'synthetic-password');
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
  const draft = {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: c.id,
    slides: [
      { id: 'one', headline: '자료 확인', body: '합성 내용', seconds: 1, subtitle: '자막' },
      { id: 'two', headline: '다음 장면', body: '합성 내용', seconds: 2, subtitle: '' },
    ],
  };
  const p = s.save(owner.id, draft)!,
    source = productionVideoSource(s, owner.id, c.id, p.id, 1);
  const invitation = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]),
    grant = s.team.respond(editor.id, invitation.id, true, invitation.version);
  const b = {
    action: 'render-and-save',
    confirm: true,
    actorId: owner.id,
    clientId: c.id,
    projectId: p.id,
    version: 1,
    snapshotHash: source.snapshotHash,
    requestId: randomUUID(),
  };
  const bytes = zip([
    {
      name: 'unit-only.txt',
      bytes: new TextEncoder().encode('synthetic transport fixture; no real MP4'),
    },
  ]);
  let calls = 0;
  const render = async () => {
    calls++;
    return {
      bytes,
      filename: `cora-${p.id}-v1-video.zip`,
      manifest: { snapshotHash: source.snapshotHash },
    } as Awaited<ReturnType<typeof renderSavedVideo>>;
  };
  const inspect = s.module('file-test', db => ({
    db,
    snapshot: () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()),
    rows: () => db.prepare('SELECT * FROM saved_video_files').all(),
  }));
  return {
    s,
    owner,
    editor,
    other,
    c,
    draft,
    p,
    source,
    grant,
    b,
    bytes,
    render,
    inspect,
    calls: () => calls,
  };
}
test('file reads on an unused module are scoped and create no schema or marker', () => {
  const f = fixture();
  try {
    const before = f.inspect.snapshot();
    assert.deepEqual(savedVideoFiles(f.s, f.owner.id, f.c.id), { total: 0, items: [] });
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, 'absent'), /NOT_FOUND/);
    assert.throws(() => savedVideoFiles(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    assert.equal(f.inspect.snapshot(), before);
    assert.equal(releaseDenial('/api/cora/production-files', 'POST', f.b, 'focused'), null);
    assert.ok(releaseDenial('/api/cora/production-files', 'POST', { action: 'upload' }, 'focused'));
  } finally {
    f.s.close();
  }
});
test('explicit server render stores receipt and exact bytes durably; exact retry does not render after later edits', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-file-durable-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  let reopened: CoraStore | undefined;
  try {
    const a = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    assert.equal(a.reused, false);
    assert.deepEqual(f.s.get(f.owner.id, f.p.id), f.p);
    const b = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    assert.deepEqual(b.receipt, a.receipt);
    assert.equal(b.reused, true);
    assert.equal(f.calls(), 1);
    f.s.save(f.owner.id, { ...f.draft, caption: '다음 편집' }, f.p.id, 1);
    const reused = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    assert.equal(reused.receipt.currentProjectVersion, 2);
    assert.equal(reused.receipt.projectVersion, 1);
    assert.equal(f.calls(), 1);
    const exp = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.ok(exp.tables.saved_video_files);
    assert.equal('bytes' in (exp.tables.saved_video_files[0] as object), false);
    f.s.close();
    reopened = new CoraStore(file);
    const got = savedVideoFiles(reopened, f.editor.id, f.c.id, a.receipt.id);
    assert.ok('bytes' in got);
    assert.deepEqual(new Uint8Array(got.bytes!), f.bytes);
    assert.equal(got.receipt!.currentProjectVersion, 2);
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
test('caller files/settings, invalid request identity, stale source and absent grants fail before render', async () => {
  const f = fixture();
  try {
    const before = f.inspect.snapshot();
    for (const patch of [
      { bytes: 'forged' },
      { frames: [] },
      { manifest: {} },
      { confirm: false },
      { actorId: f.other.id },
      { version: 0 },
      { requestId: '' },
      { snapshotHash: '0'.repeat(64) },
      { version: 2 },
    ])
      await assert.rejects(
        retainSavedVideoFile(f.s, f.owner.id, { ...f.b, ...patch }, () => f.owner.id, f.render)
      );
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.other.id,
        { ...f.b, actorId: f.other.id },
        () => f.other.id,
        f.render
      )
    );
    assert.equal(f.calls(), 0);
    assert.equal(f.inspect.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('late session, version, same-version content, deletion and grant changes prevent both blob and first DDL', async () => {
  for (const mode of ['session', 'version', 'same-version', 'delete', 'grant']) {
    const f = fixture();
    try {
      let actor = f.editor.id;
      const b = { ...f.b, actorId: actor };
      const render = async () => {
        const out = await f.render();
        if (mode === 'session') actor = f.other.id;
        if (mode === 'version') f.s.save(f.owner.id, { ...f.draft, caption: 'changed' }, f.p.id, 1);
        if (mode === 'same-version')
          f.inspect.db
            .prepare('UPDATE projects SET body=? WHERE id=?')
            .run(JSON.stringify({ ...f.draft, caption: 'same version changed' }), f.p.id);
        if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
        if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
        return out;
      };
      await assert.rejects(retainSavedVideoFile(f.s, f.editor.id, b, () => actor, render));
      assert.equal(
        f.inspect.db.prepare("SELECT 1 FROM sqlite_master WHERE name='saved_video_files'").get(),
        undefined
      );
    } finally {
      f.s.close();
    }
  }
});
test('current grants and client identity gate old receipts; deletion preserves receipt but hides bytes and never regenerates', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(
      f.s,
      f.editor.id,
      { ...f.b, actorId: f.editor.id },
      () => f.editor.id,
      f.render
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 1);
    f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
    assert.throws(() => savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id), /NOT_FOUND/);
    assert.throws(() => savedVideoFiles(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    f.s.delete(f.owner.id, f.p.id, 1);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 0);
    assert.equal(f.inspect.rows().length, 1);
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id), /NOT_FOUND/);
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      ),
      /NOT_FOUND/
    );
    assert.equal(f.calls(), 1);
  } finally {
    f.s.close();
  }
});
test('conflicting retries do not render; corrupt stored bytes are blocked without repair or writes', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    for (const patch of [{ snapshotHash: '0'.repeat(64) }, { version: 2 }])
      await assert.rejects(
        retainSavedVideoFile(f.s, f.owner.id, { ...f.b, ...patch }, () => f.owner.id, f.render),
        /CONFLICT/
      );
    f.inspect.db
      .prepare('UPDATE saved_video_files SET bytes=? WHERE id=?')
      .run(new Uint8Array([1, 2, 3]), out.receipt.id);
    const before = JSON.stringify(f.inspect.rows());
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id), /FILE_CORRUPT/);
    assert.equal(JSON.stringify(f.inspect.rows()), before);
    assert.equal(f.calls(), 1);
  } finally {
    f.s.close();
  }
});
test('simultaneous identical completion stores one receipt and first bytes; storage limit/failed insert never changes content', async () => {
  const f = fixture();
  try {
    const [a, b] = await Promise.all([
      retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
    ]);
    assert.equal(a.receipt.id, b.receipt.id);
    assert.equal(Number(a.reused) + Number(b.reused), 1);
    assert.equal(f.inspect.rows().length, 1);
    const before = f.s.get(f.owner.id, f.p.id);
    f.inspect.db.prepare('UPDATE saved_video_files SET byte_length=200000000').run();
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      ),
      /FILE_STORAGE_LIMIT/
    );
    f.inspect.db.prepare('UPDATE saved_video_files SET byte_length=?').run(f.bytes.byteLength);
    f.inspect.db.exec(
      "CREATE TRIGGER fail_file BEFORE INSERT ON saved_video_files BEGIN SELECT RAISE(ABORT,'synthetic failure'); END"
    );
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      ),
      /synthetic failure/
    );
    assert.equal(f.inspect.rows().length, 1);
    assert.deepEqual(f.s.get(f.owner.id, f.p.id), before);
  } finally {
    f.s.close();
  }
});
test('latest30 is separate from total; project movement hides files and owner account deletion clears stored blobs', async () => {
  const f = fixture();
  try {
    for (let i = 0; i < 31; i++)
      await retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      );
    const all = savedVideoFiles(f.s, f.owner.id, f.c.id);
    assert.equal(all.total, 31);
    assert.equal(all.items!.length, 30);
    const other = f.s.clients.save(f.owner.id, { ...f.c, name: '다른 고객사' });
    f.s.save(f.owner.id, { ...f.draft, clientId: other.id }, f.p.id, 1);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 0);
    assert.equal(savedVideoFiles(f.s, f.owner.id, other.id).total, 0);
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, other.id, all.items![0].id), /NOT_FOUND/);
    await f.s.module('account', db => new AccountService(db)).delete(f.owner.id);
    assert.equal(f.inspect.rows().length, 0);
  } finally {
    f.s.close();
  }
});
test('project-scoped list and metadata remain read-only; metadata excludes bytes and current access gates old versions', async () => {
  const f = fixture();
  try {
    const before = f.inspect.snapshot();
    assert.deepEqual(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { projectId: f.p.id }), {
      total: 0,
      items: [],
    });
    assert.equal(f.inspect.snapshot(), before);
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      another = f.s.save(f.owner.id, f.draft)!;
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { projectId: another.id }).total,
      0
    );
    assert.throws(
      () =>
        savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, {
          metadata: true,
          projectId: another.id,
        }),
      /NOT_FOUND/
    );
    f.s.save(f.owner.id, { ...f.draft, caption: 'edited' }, f.p.id, 1);
    const row = savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id, {
      metadata: true,
      projectId: f.p.id,
    });
    assert.equal('bytes' in row, false);
    assert.equal(row.receipt!.projectVersion, 1);
    assert.equal(row.receipt!.currentProjectVersion, 2);
    f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
    assert.throws(
      () => savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id, { metadata: true }),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});

function deletion(
  f: ReturnType<typeof fixture>,
  r: { id: string; sha256: string },
  actor = f.owner.id
) {
  return {
    action: 'delete-stored-file',
    confirm: true,
    actorId: actor,
    clientId: f.c.id,
    projectId: f.p.id,
    fileId: r.id,
    sha256: r.sha256,
  };
}
test('file deletion is explicit and invalid/absent requests neither migrate nor mutate old receipts', async () => {
  const f = fixture();
  try {
    const missing = deletion(f, { id: 'absent', sha256: '0'.repeat(64) }),
      before = f.inspect.snapshot();
    assert.throws(
      () => deleteSavedVideoFile(f.s, f.owner.id, missing, () => f.owner.id),
      /NOT_FOUND/
    );
    assert.equal(f.inspect.snapshot(), before);
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = deletion(f, out.receipt),
      schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    for (const patch of [
      { confirm: false },
      { actorId: f.other.id },
      { fileId: '' },
      { sha256: 'invalid' },
      { sha256: '0'.repeat(64) },
      { bytes: [] },
      { projectId: 'absent' },
      { clientId: 'absent' },
    ])
      assert.throws(() =>
        deleteSavedVideoFile(f.s, f.owner.id, { ...b, ...patch }, () => f.owner.id)
      );
    assert.throws(
      () => deleteSavedVideoFile(f.s, f.owner.id, b, () => f.other.id),
      /SESSION_CHANGED/
    );
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    assert.equal(releaseDenial('/api/cora/production-files', 'POST', b, 'focused'), null);
  } finally {
    f.s.close();
  }
});
test('creator or current owner may delete; another accepted editor and revoked creator cannot', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = deletion(f, out.receipt, f.editor.id),
      schema = f.inspect.snapshot();
    assert.throws(() => deleteSavedVideoFile(f.s, f.editor.id, b, () => f.editor.id), /NOT_FOUND/);
    assert.equal(f.inspect.snapshot(), schema);
    const edited = await retainSavedVideoFile(
      f.s,
      f.editor.id,
      { ...f.b, actorId: f.editor.id, requestId: randomUUID() },
      () => f.editor.id,
      f.render
    );
    assert.equal(
      deleteSavedVideoFile(
        f.s,
        f.editor.id,
        deletion(f, edited.receipt, f.editor.id),
        () => f.editor.id
      ).deleted,
      true
    );
    f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
    assert.throws(
      () =>
        deleteSavedVideoFile(
          f.s,
          f.editor.id,
          deletion(f, edited.receipt, f.editor.id),
          () => f.editor.id
        ),
      /NOT_FOUND/
    );
    assert.equal(
      deleteSavedVideoFile(f.s, f.owner.id, deletion(f, out.receipt), () => f.owner.id).deleted,
      true
    );
  } finally {
    f.s.close();
  }
});
test('deletion atomically clears only selected BLOB and preserves original receipt/request/content/revision', async () => {
  const f = fixture();
  try {
    const one = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      two = await retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      );
    const before = f.inspect.rows().find((r: any) => r.id === one.receipt.id) as Record<
        string,
        unknown
      >,
      project = f.s.get(f.owner.id, f.p.id),
      revisions = f.inspect.db.prepare('SELECT * FROM revisions').all();
    f.s.save(f.owner.id, { ...f.draft, caption: 'edited after stored' }, f.p.id, 1);
    const current = f.s.get(f.owner.id, f.p.id),
      newRevisions = f.inspect.db.prepare('SELECT * FROM revisions').all();
    const b = deletion(f, one.receipt),
      out = deleteSavedVideoFile(f.s, f.owner.id, b, () => f.owner.id);
    assert.equal(out.reused, false);
    const after = f.inspect.rows().find((r: any) => r.id === one.receipt.id) as Record<
      string,
      unknown
    >;
    assert.deepEqual({ ...after, bytes: undefined }, { ...before, bytes: undefined });
    assert.equal((after.bytes as Uint8Array).byteLength, 0);
    assert.deepEqual(f.s.get(f.owner.id, f.p.id), current);
    assert.deepEqual(f.inspect.db.prepare('SELECT * FROM revisions').all(), newRevisions);
    assert.ok(project);
    assert.ok(revisions.length);
    const again = deleteSavedVideoFile(f.s, f.owner.id, b, () => f.owner.id);
    assert.deepEqual({ ...again, reused: false }, out);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 1);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).items![0].id, two.receipt.id);
    for (const metadata of [false, true])
      assert.throws(
        () => savedVideoFiles(f.s, f.owner.id, f.c.id, one.receipt.id, { metadata }),
        /NOT_FOUND/
      );
    assert.throws(() => savedVideoFileReuse(f.s, f.owner.id, f.b), /FILE_DELETED/);
    await assert.rejects(
      retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      /FILE_DELETED/
    );
    assert.equal(f.calls(), 2);
    assert.deepEqual(
      new Uint8Array(savedVideoFiles(f.s, f.owner.id, f.c.id, two.receipt.id).bytes!),
      f.bytes
    );
  } finally {
    f.s.close();
  }
});
test('first deletion schema/marker and BLOB roll back together on a storage failure', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    f.inspect.db.exec(
      "CREATE TRIGGER fail_clear BEFORE UPDATE OF bytes ON saved_video_files BEGIN SELECT RAISE(ABORT,'injected-delete-failure'); END"
    );
    const schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    assert.throws(
      () => deleteSavedVideoFile(f.s, f.owner.id, deletion(f, out.receipt), () => f.owner.id),
      /injected-delete-failure/
    );
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    assert.equal(
      f.inspect.db
        .prepare("SELECT 1 FROM cora_schema_steps WHERE id='saved-video-file-deletions-v1'")
        .get(),
      undefined
    );
    f.inspect.db.exec('DROP TRIGGER fail_clear');
    assert.equal(
      deleteSavedVideoFile(f.s, f.owner.id, deletion(f, out.receipt), () => f.owner.id).reused,
      false
    );
  } finally {
    f.s.close();
  }
});
test('deleted bytes release active storage capacity while immutable request identity still blocks delayed persistence', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    f.inspect.db
      .prepare('UPDATE saved_video_files SET byte_length=? WHERE id=?')
      .run(200_000_000, out.receipt.id);
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      ),
      /FILE_STORAGE_LIMIT/
    );
    deleteSavedVideoFile(f.s, f.owner.id, deletion(f, out.receipt), () => f.owner.id);
    const newFile = await retainSavedVideoFile(
      f.s,
      f.owner.id,
      { ...f.b, requestId: randomUUID() },
      () => f.owner.id,
      f.render
    );
    assert.equal(newFile.reused, false);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 1);
    // A render that began before another process committed the same request must not resurrect its tombstone.
    let calls = 0;
    const render = async () => {
      calls++;
      const stored = await retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: 'race-request' },
        () => f.owner.id,
        f.render
      );
      deleteSavedVideoFile(f.s, f.owner.id, deletion(f, stored.receipt), () => f.owner.id);
      return f.render();
    };
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: 'race-request' },
        () => f.owner.id,
        render
      ),
      /FILE_DELETED/
    );
    assert.equal(calls, 1);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 1);
  } finally {
    f.s.close();
  }
});
test('deletion is scoped to original client/project and does not erase moved or deleted project history', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = deletion(f, out.receipt),
      other = f.s.clients.save(f.owner.id, { ...f.c, name: 'other' });
    f.s.save(f.owner.id, { ...f.draft, clientId: other.id }, f.p.id, 1);
    const schema = f.inspect.snapshot();
    assert.throws(() => deleteSavedVideoFile(f.s, f.owner.id, b, () => f.owner.id), /NOT_FOUND/);
    assert.throws(
      () => deleteSavedVideoFile(f.s, f.owner.id, { ...b, clientId: other.id }, () => f.owner.id),
      /NOT_FOUND/
    );
    assert.equal(f.inspect.snapshot(), schema);
    f.s.delete(f.owner.id, f.p.id, 2);
    assert.throws(() => deleteSavedVideoFile(f.s, f.owner.id, b, () => f.owner.id), /NOT_FOUND/);
    assert.equal(f.inspect.rows().length, 1);
    assert.ok((f.inspect.rows()[0] as any).bytes.byteLength);
  } finally {
    f.s.close();
  }
});
test('deleted files remain deleted after reopen; account export excludes bytes and owner deletion clears tombstones', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-file-delete-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  let reopened: CoraStore | undefined;
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    const b = deletion(f, out.receipt),
      gone = deleteSavedVideoFile(f.s, f.owner.id, b, () => f.owner.id);
    f.s.close();
    reopened = new CoraStore(file);
    assert.equal(savedVideoFiles(reopened, f.owner.id, f.c.id).total, 0);
    assert.throws(() => savedVideoFileReuse(reopened!, f.owner.id, f.b), /FILE_DELETED/);
    assert.equal(
      deleteSavedVideoFile(reopened, f.owner.id, b, () => f.owner.id).deletedAt,
      gone.deletedAt
    );
    const acc = reopened.module('account', db => new AccountService(db)),
      exp = acc.export(f.owner.id);
    assert.equal(exp.tables.saved_video_file_deletions.length, 1);
    assert.equal('bytes' in (exp.tables.saved_video_files[0] as object), false);
    await acc.delete(f.owner.id);
    const db = reopened.module('delete-check', db => db);
    assert.equal(
      (db.prepare('SELECT count(*) n FROM saved_video_file_deletions').get() as any).n,
      0
    );
    assert.equal((db.prepare('SELECT count(*) n FROM saved_video_files').get() as any).n, 0);
  } finally {
    reopened?.close();
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

test('positive deletion status is scoped and hash-bound; absent modules/denials never migrate and 404 is not deletion', async () => {
  const f = fixture();
  try {
    const read = (actor: string, file: string, hash: string) =>
        savedVideoFileDeletionStatus(f.s, actor, f.c.id, f.p.id, file, hash),
      before = f.inspect.snapshot();
    assert.throws(() => read(f.owner.id, 'absent', 'a'.repeat(64)), /NOT_FOUND/);
    assert.equal(f.inspect.snapshot(), before);
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    const saved = read(f.owner.id, out.receipt.id, out.receipt.sha256);
    assert.equal(saved.deleted, false);
    assert.equal(saved.deletedAt, null);
    assert.equal(saved.deletedBy, null);
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    assert.throws(() => read(f.editor.id, out.receipt.id, out.receipt.sha256), /NOT_FOUND/);
    assert.throws(() => read(f.other.id, out.receipt.id, out.receipt.sha256), /NOT_FOUND/);
    assert.throws(() => read(f.owner.id, out.receipt.id, 'b'.repeat(64)), /CONFLICT/);
    const deleted = deleteSavedVideoFile(
        f.s,
        f.owner.id,
        deletion(f, out.receipt),
        () => f.owner.id
      ),
      after = f.inspect.snapshot(),
      afterRows = JSON.stringify(f.inspect.rows());
    f.s.save(f.owner.id, { ...f.draft, caption: 'later edit' }, f.p.id, 1);
    const status = read(f.owner.id, out.receipt.id, out.receipt.sha256);
    assert.equal(status.deleted, true);
    assert.equal(status.deletedAt, deleted.deletedAt);
    assert.equal(status.deletedBy, f.owner.id);
    assert.equal('bytes' in status, false);
    assert.equal(f.inspect.snapshot(), after);
    assert.equal(JSON.stringify(f.inspect.rows()), afterRows);
    assert.equal(f.calls(), 1);
    f.s.delete(f.owner.id, f.p.id, 2);
    assert.throws(() => read(f.owner.id, out.receipt.id, out.receipt.sha256), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});

function readOrganization(out: ReturnType<typeof savedVideoFiles>) {
  assert.ok(out.receipt && 'organization' in out.receipt);
  return out.receipt.organization;
}
function classification(
  f: ReturnType<typeof fixture>,
  r: { id: string; sha256: string },
  actor = f.owner.id,
  expectedVersion = 0,
  organization = { folder: '캠페인', tags: ['검토'] }
) {
  return {
    ...deletion(f, r, actor),
    action: 'classify-stored-file',
    expectedVersion,
    organization,
  };
}
test('file classification defaults and explicit empty no-op do not create schema; invalid writes preserve receipts', async () => {
  const f = fixture();
  try {
    const empty = savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { folder: '' });
    assert.equal(empty.total, 0);
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = classification(f, out.receipt),
      schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    const meta = savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, { metadata: true });
    assert.deepEqual(readOrganization(meta), {
      version: 0,
      folder: '',
      tags: [],
      updatedAt: null,
      updatedBy: null,
    });
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { folder: '없음' }).total, 0);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { tag: '검토' }).total, 0);
    const noop = classifySavedVideoFile(
      f.s,
      f.owner.id,
      { ...b, organization: { folder: '', tags: [] } },
      () => f.owner.id
    );
    assert.equal(noop.changed, false);
    for (const patch of [
      { confirm: false },
      { actorId: f.other.id },
      { expectedVersion: -1 },
      { expectedVersion: 0.5 },
      { expectedVersion: 1 },
      { sha256: '0'.repeat(64) },
      { organization: { folder: 'x', tags: [''] } },
      { organization: { folder: 'x'.repeat(81), tags: [] } },
      { organization: { folder: 'x', tags: Array(9).fill('a') } },
      { organization: { folder: 'x', tags: ['a\nb'] } },
      { organization: { folder: 'x', tags: [], extra: true } },
      { version: 1 },
    ])
      assert.throws(() =>
        classifySavedVideoFile(f.s, f.owner.id, { ...b, ...patch }, () => f.owner.id)
      );
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { tag: '' }));
    assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, { folder: '' }));
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    assert.equal(f.calls(), 1);
    assert.equal(releaseDenial('/api/cora/production-files', 'POST', b, 'focused'), null);
  } finally {
    f.s.close();
  }
});
test('classification CAS is separate from immutable file bytes, stored/current project versions and revisions', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      rows = JSON.stringify(f.inspect.rows()),
      revs = f.inspect.db.prepare('SELECT * FROM revisions').all(),
      p = f.s.get(f.owner.id, f.p.id),
      b = classification(f, out.receipt);
    const first = classifySavedVideoFile(
      f.s,
      f.owner.id,
      { ...b, organization: { folder: '  가  ', tags: [' 검토 ', '검토', '완료'] } },
      () => f.owner.id
    );
    assert.equal(first.organization.folder, '가');
    assert.deepEqual(first.organization.tags, ['검토', '완료']);
    assert.equal(first.organization.version, 1);
    assert.throws(() => classifySavedVideoFile(f.s, f.owner.id, b, () => f.owner.id), /CONFLICT/);
    const same = classifySavedVideoFile(
      f.s,
      f.owner.id,
      { ...b, expectedVersion: 1, organization: { folder: '가', tags: ['검토', '완료'] } },
      () => f.owner.id
    );
    assert.equal(same.changed, false);
    assert.deepEqual(same.organization, first.organization);
    f.s.save(f.owner.id, { ...f.draft, caption: 'new edit' }, f.p.id, 1);
    const cleared = classifySavedVideoFile(
      f.s,
      f.owner.id,
      { ...b, expectedVersion: 1, organization: { folder: '', tags: [] } },
      () => f.owner.id
    );
    assert.equal(cleared.organization.version, 2);
    const meta = savedVideoFiles(f.s, f.editor.id, f.c.id, out.receipt.id, { metadata: true });
    assert.equal(meta.receipt!.projectVersion, 1);
    assert.equal(meta.receipt!.currentProjectVersion, 2);
    assert.equal(readOrganization(meta).version, 2);
    assert.ok(meta.receipt && 'canManage' in meta.receipt);
    assert.equal(meta.receipt.canManage, false);
    const own = savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, { metadata: true });
    assert.ok(own.receipt && 'canManage' in own.receipt);
    assert.equal(own.receipt.canManage, true);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    assert.deepEqual(
      new Uint8Array(savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id).bytes!),
      f.bytes
    );
    assert.deepEqual(
      f.inspect.db.prepare('SELECT * FROM revisions').all().slice(0, revs.length),
      revs
    );
    assert.equal(p!.version, 1);
    assert.equal(f.calls(), 1);
  } finally {
    f.s.close();
  }
});
test('only current creator or owner classifies; changed session, grants, deletion and project movement block mutation', async () => {
  const f = fixture();
  try {
    const own = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = classification(f, own.receipt),
      schema = f.inspect.snapshot();
    assert.throws(
      () =>
        classifySavedVideoFile(
          f.s,
          f.editor.id,
          classification(f, own.receipt, f.editor.id),
          () => f.editor.id
        ),
      /NOT_FOUND/
    );
    assert.throws(
      () =>
        classifySavedVideoFile(
          f.s,
          f.other.id,
          classification(f, own.receipt, f.other.id),
          () => f.other.id
        ),
      /NOT_FOUND/
    );
    assert.throws(
      () => classifySavedVideoFile(f.s, f.owner.id, b, () => f.other.id),
      /SESSION_CHANGED/
    );
    assert.equal(f.inspect.snapshot(), schema);
    const created = await retainSavedVideoFile(
      f.s,
      f.editor.id,
      { ...f.b, actorId: f.editor.id, requestId: randomUUID() },
      () => f.editor.id,
      f.render
    );
    classifySavedVideoFile(
      f.s,
      f.editor.id,
      classification(f, created.receipt, f.editor.id),
      () => f.editor.id
    );
    f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
    assert.throws(
      () =>
        classifySavedVideoFile(
          f.s,
          f.editor.id,
          classification(f, created.receipt, f.editor.id, 1),
          () => f.editor.id
        ),
      /NOT_FOUND/
    );
    classifySavedVideoFile(
      f.s,
      f.owner.id,
      classification(f, created.receipt, f.owner.id, 1, { folder: '소유자', tags: [] }),
      () => f.owner.id
    );
    deleteSavedVideoFile(f.s, f.owner.id, deletion(f, created.receipt), () => f.owner.id);
    assert.throws(
      () =>
        classifySavedVideoFile(
          f.s,
          f.owner.id,
          classification(f, created.receipt, f.owner.id, 2),
          () => f.owner.id
        ),
      /NOT_FOUND/
    );
    const other = f.s.clients.save(f.owner.id, { ...f.c, name: '이동' });
    f.s.save(f.owner.id, { ...f.draft, clientId: other.id }, f.p.id, 1);
    assert.throws(() => classifySavedVideoFile(f.s, f.owner.id, b, () => f.owner.id), /NOT_FOUND/);
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { folder: '소유자' }).total,
      0
    );
  } finally {
    f.s.close();
  }
});
test('folder/tag filters precede latest30 and total, use exact bound values, preserve unclassified defaults', async () => {
  const f = fixture();
  try {
    const ids = [] as string[];
    for (let i = 0; i < 33; i++) {
      const r = await retainSavedVideoFile(
        f.s,
        f.owner.id,
        { ...f.b, requestId: randomUUID() },
        () => f.owner.id,
        f.render
      );
      ids.push(r.receipt.id);
      if (i < 31)
        classifySavedVideoFile(
          f.s,
          f.owner.id,
          classification(f, r.receipt, f.owner.id, 0, {
            folder: "교육' OR 1=1 --",
            tags: ['a', '가'],
          }),
          () => f.owner.id
        );
    }
    const all = savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, {
      folder: "교육' OR 1=1 --",
      tag: '가',
    });
    assert.equal(all.total, 31);
    assert.equal(all.items!.length, 30);
    assert.ok(all.items!.every(r => ids.slice(0, 31).includes(r.id)));
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { folder: '' }).total, 2);
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { tag: 'aa' }).total, 0);
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { folder: 'wrong', tag: '가' }).total,
      0
    );
    const schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, { tag: '가' });
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    deleteSavedVideoFile(
      f.s,
      f.owner.id,
      deletion(f, { id: ids[0], sha256: all.items![0].sha256 }),
      () => f.owner.id
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { tag: '가' }).total, 30);
  } finally {
    f.s.close();
  }
});
test('classification insert failure rolls back optional schema and marker; update failure preserves previous CAS', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = classification(f, out.receipt);
    f.inspect.db.exec(
      "CREATE TRIGGER fail_class_marker BEFORE INSERT ON cora_schema_steps WHEN NEW.id='saved-video-file-organizations-v1' BEGIN SELECT RAISE(ABORT,'classification-failure'); END"
    );
    const schema = f.inspect.snapshot(),
      rows = JSON.stringify(f.inspect.rows());
    assert.throws(
      () => classifySavedVideoFile(f.s, f.owner.id, b, () => f.owner.id),
      /classification-failure/
    );
    assert.equal(f.inspect.snapshot(), schema);
    assert.equal(JSON.stringify(f.inspect.rows()), rows);
    f.inspect.db.exec('DROP TRIGGER fail_class_marker');
    const one = classifySavedVideoFile(f.s, f.owner.id, b, () => f.owner.id);
    f.inspect.db.exec(
      "CREATE TRIGGER fail_class_update BEFORE UPDATE ON saved_video_file_organizations BEGIN SELECT RAISE(ABORT,'update-failure'); END"
    );
    assert.throws(
      () =>
        classifySavedVideoFile(
          f.s,
          f.owner.id,
          { ...b, expectedVersion: 1, organization: { folder: '새 분류', tags: [] } },
          () => f.owner.id
        ),
      /update-failure/
    );
    assert.deepEqual(
      readOrganization(
        savedVideoFiles(f.s, f.owner.id, f.c.id, out.receipt.id, { metadata: true })
      ),
      one.organization
    );
  } finally {
    f.s.close();
  }
});
test('damaged classification fails scoped reads including filters and writes without repair', async () => {
  const f = fixture();
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render),
      b = classification(f, out.receipt);
    classifySavedVideoFile(f.s, f.owner.id, b, () => f.owner.id);
    for (const patch of [
      { tags: 'invalid' },
      { tags: '{}' },
      { tags: '["a", "a"]' },
      { version: 0 },
      { folder: ' x ' },
      { user_id: f.other.id },
    ]) {
      f.inspect.db
        .prepare(
          'UPDATE saved_video_file_organizations SET version=1,folder=?,tags=?,user_id=? WHERE file_id=?'
        )
        .run('캠페인', '["검토"]', f.owner.id, out.receipt.id);
      const [key, value] = Object.entries(patch)[0];
      f.inspect.db
        .prepare(`UPDATE saved_video_file_organizations SET ${key}=? WHERE file_id=?`)
        .run(value, out.receipt.id);
      const before = JSON.stringify(
        f.inspect.db.prepare('SELECT * FROM saved_video_file_organizations').all()
      );
      for (const options of [
        {},
        { folder: 'elsewhere' },
        { tag: 'missing' },
        { folder: '', tag: '검토' },
      ])
        assert.throws(
          () => savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, options),
          /FILE_CLASSIFICATION_CORRUPT/
        );
      assert.throws(
        () =>
          classifySavedVideoFile(f.s, f.owner.id, { ...b, expectedVersion: 1 }, () => f.owner.id),
        /FILE_CLASSIFICATION_CORRUPT/
      );
      assert.equal(
        JSON.stringify(f.inspect.db.prepare('SELECT * FROM saved_video_file_organizations').all()),
        before
      );
    }
  } finally {
    f.s.close();
  }
});
test('classification persists across restart; account JSON omits file bytes and owner deletion cleans classification', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-classification-')),
    f = fixture(path.join(dir, 'studio.sqlite'));
  let reopened: CoraStore | undefined;
  try {
    const out = await retainSavedVideoFile(f.s, f.owner.id, f.b, () => f.owner.id, f.render);
    const org = classifySavedVideoFile(
      f.s,
      f.owner.id,
      classification(f, out.receipt),
      () => f.owner.id
    );
    f.s.close();
    reopened = new CoraStore(path.join(dir, 'studio.sqlite'));
    assert.deepEqual(
      readOrganization(
        savedVideoFiles(reopened, f.owner.id, f.c.id, out.receipt.id, { metadata: true })
      ),
      org.organization
    );
    const acc = reopened.module('account', db => new AccountService(db)),
      exp = acc.export(f.owner.id);
    assert.equal(exp.tables.saved_video_file_organizations.length, 1);
    assert.equal('bytes' in (exp.tables.saved_video_files[0] as object), false);
    await acc.delete(f.owner.id);
    const db = reopened.module('inspect', db => db);
    assert.equal(
      (db.prepare('SELECT count(*) n FROM saved_video_file_organizations').get() as any).n,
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
