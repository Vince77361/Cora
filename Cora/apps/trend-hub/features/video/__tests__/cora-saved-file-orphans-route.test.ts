import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  productionVideoSource,
  productionSvgFileSource,
  productionPngSource,
} from '@/features/library/services/production-export';
import type { renderSavedPng } from '@/features/library/services/production-png';
import type { renderSavedVideo } from '@/features/video/services/production-video';
import {
  retainSavedVideoFile,
  retainSavedSvgFile,
  retainSavedPngFile,
  classifySavedVideoFile,
  savedVideoFiles,
  deleteSavedVideoFile,
} from '@/features/video/services/saved-video-files';
import { zip } from '@/features/card-editor/services/export';
import { releaseDenial } from '@/lib/http/release';
import { GET, POST } from '@/app/api/cora/production-files/route';
import { noParams } from '@/tests/support/route-params';
function fixture() {
  const s = new CoraStore(':memory:');
  (globalThis as { coraStore?: CoraStore }).coraStore = s;
  const owner = s.signup('owner@orphan-route.test', 'synthetic-password'),
    editor = s.signup('editor@orphan-route.test', 'synthetic-password'),
    other = s.signup('other@orphan-route.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '정리할 합성 자료',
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
      { id: 'one', headline: '자료', body: '원문', seconds: 1, subtitle: '보존' },
      { id: 'two', headline: '두 번째', body: '보존할 문안', seconds: 1, subtitle: '둘째 자막' },
    ],
  };
  const invite = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, invite.id, true, invite.version);
  const tokens = {
      owner: s.createSession(owner.id),
      editor: s.createSession(editor.id),
      other: s.createSession(other.id),
    },
    db = s.module('orphan-route-test', db => db);
  const bytes = zip([
    { name: 'fixture.txt', bytes: new TextEncoder().encode('synthetic zip, no renderer') },
  ]);
  const project = () => {
    const p = s.save(owner.id, draft)!,
      source = productionVideoSource(s, owner.id, c.id, p.id, 1);
    let renders = 0;
    const retain = () =>
      retainSavedVideoFile(
        s,
        owner.id,
        {
          action: 'render-and-save',
          confirm: true,
          actorId: owner.id,
          clientId: c.id,
          projectId: p.id,
          version: 1,
          snapshotHash: source.snapshotHash,
          requestId: randomUUID(),
        },
        () => owner.id,
        async () => {
          renders++;
          return {
            bytes,
            filename: `cora-${p.id}-v1-video.zip`,
            manifest: { snapshotHash: source.snapshotHash },
          } as Awaited<ReturnType<typeof renderSavedVideo>>;
        }
      );
    return { p, retain, renders: () => renders };
  };
  const get = (params: Record<string, string> = {}, token = tokens.owner) =>
    GET(
      new NextRequest(
        'http://localhost:3212/api/cora/production-files?' +
          new URLSearchParams({ actorId: owner.id, clientId: c.id, orphans: '1', ...params }),
        { headers: { cookie: 'cora_session=' + token } }
      ),
      noParams
    );
  const request = (body: BodyInit, token = tokens.owner, origin = 'http://localhost:3212') =>
    new NextRequest('http://localhost:3212/api/cora/production-files', {
      method: 'POST',
      headers: {
        host: 'localhost:3212',
        origin,
        'content-type': 'application/json',
        cookie: 'cora_session=' + token,
      },
      body,
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]);
  const post = (b: Record<string, unknown>, token = tokens.owner, origin?: string) =>
    POST(request(JSON.stringify(b), token, origin), noParams);
  const snapshot = () => {
    const schema = db
      .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
      .all();
    return JSON.stringify({
      schema,
      tables: (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
          name: string;
        }[]
      ).map(({ name }) => [
        name,
        db
          .prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"')
          .all()
          .map(row => JSON.stringify(row))
          .sort(),
      ]),
    });
  };
  const command = (r: { id: string; sha256: string }, projectId: string) => ({
    action: 'delete-orphan-file',
    confirm: true,
    actorId: owner.id,
    clientId: c.id,
    projectId,
    fileId: r.id,
    projectVersion: 1,
    sha256: r.sha256,
  });
  const close = () => {
    s.close();
    delete (globalThis as { coraStore?: CoraStore }).coraStore;
  };
  return {
    s,
    owner,
    editor,
    other,
    c,
    draft,
    tokens,
    db,
    bytes,
    project,
    get,
    post,
    request,
    snapshot,
    command,
    close,
  };
}
test('orphan GET requires owner and exact query; absent module reads and denials create no schema', async () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    assert.deepEqual(await (await f.get()).json(), {
      format: 'cora-orphan-files-v1',
      clientId: f.c.id,
      total: 0,
      items: [],
    });
    assert.equal((await f.get({ actorId: f.editor.id }, f.tokens.editor)).status, 404);
    assert.equal((await f.get({ actorId: f.other.id }, f.tokens.other)).status, 404);
    assert.equal((await f.get({}, f.tokens.editor)).status, 409);
    assert.equal((await f.get({ fileId: 'x' })).status, 400);
    assert.equal((await f.get({ orphans: '0' })).status, 400);
    assert.equal(f.snapshot(), before);
  } finally {
    f.close();
  }
});
test('deletion-route session loss after blob write rolls back first deletion DDL, tombstone and bytes; next explicit request succeeds', async () => {
  const f = fixture();
  try {
    const p = f.project(),
      r = (await p.retain()).receipt;
    f.s.delete(f.owner.id, p.p.id, 1);
    f.db.exec(
      'CREATE TRIGGER lose_session AFTER UPDATE OF bytes ON saved_video_files BEGIN DELETE FROM sessions; END'
    );
    const before = f.snapshot(),
      body = f.command(r, p.p.id);
    assert.equal((await f.post(body)).status, 409);
    assert.equal(f.snapshot(), before);
    assert.equal(
      f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='saved_video_file_deletions'").get(),
      undefined
    );
    f.db.exec('DROP TRIGGER lose_session');
    const result = await f.post(body);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).reused, false);
    assert.equal(
      (
        f.db.prepare('SELECT bytes FROM saved_video_files WHERE id=?').get(r.id) as {
          bytes: Uint8Array;
        }
      ).bytes.byteLength,
      0
    );
  } finally {
    f.close();
  }
});
test('all 100 hidden blobs still count until owner explicitly deletes exactly one; immutable receipts and other 99 blobs stay exact', async () => {
  const f = fixture();
  try {
    const p = f.project();
    const receipts = [];
    for (let i = 0; i < 100; i++) receipts.push((await p.retain()).receipt);
    f.s.delete(f.owner.id, p.p.id, 1);
    const next = f.project();
    await assert.rejects(next.retain(), /FILE_STORAGE_LIMIT/);
    const beforeRead = f.snapshot(),
      listed = await (await f.get()).json();
    assert.equal(f.snapshot(), beforeRead);
    assert.equal(listed.total, 100);
    assert.equal(listed.items.length, 100);
    assert.ok(listed.items.every((x: { reason: string }) => x.reason === 'project-deleted'));
    assert.equal('bytes' in listed.items[0], true);
    assert.equal(typeof listed.items[0].bytes, 'number');
    const before = f.db.prepare('SELECT * FROM saved_video_files ORDER BY id').all() as Record<
        string,
        unknown
      >[],
      body = f.command(receipts[0], p.p.id);
    const result = await f.post(body);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).reused, false);
    const after = f.db.prepare('SELECT * FROM saved_video_files ORDER BY id').all() as Record<
      string,
      unknown
    >[];
    for (let i = 0; i < before.length; i++) {
      if (before[i].id === receipts[0].id) {
        assert.deepEqual({ ...after[i], bytes: before[i].bytes }, { ...before[i] });
        assert.equal((after[i].bytes as Uint8Array).byteLength, 0);
      } else assert.deepEqual(after[i], before[i]);
    }
    const stable = f.snapshot(),
      replay = await f.post(body);
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).reused, true);
    assert.equal(f.snapshot(), stable);
    assert.equal((await next.retain()).reused, false);
    await assert.rejects(next.retain(), /FILE_STORAGE_LIMIT/);
    assert.equal((await (await f.get()).json()).total, 99);
    assert.equal(releaseDenial('/api/cora/production-files', 'POST', body, 'focused'), null);
    assert.ok(
      releaseDenial(
        '/api/cora/production-files',
        'POST',
        { ...body, action: 'purge-all' },
        'focused'
      )
    );
  } finally {
    f.close();
  }
});
test('moved file is owner-only cleanup metadata; moved-back and stale receipt reject before any deletion DDL while legacy gates stay closed', async () => {
  const f = fixture();
  try {
    const p = f.project(),
      r = (await p.retain()).receipt,
      otherClient = f.s.clients.save(f.owner.id, { ...f.c, name: '새 고객사' });
    f.s.save(f.owner.id, { ...f.draft, clientId: otherClient.id }, p.p.id, 1);
    const body = f.command(r, p.p.id),
      listed = await (await f.get()).json();
    assert.equal(listed.items[0].reason, 'project-moved');
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 0);
    const { projectVersion: unusedVersion, ...legacyBody } = body;
    assert.throws(
      () =>
        deleteSavedVideoFile(
          f.s,
          f.owner.id,
          { ...legacyBody, action: 'delete-stored-file' },
          () => f.owner.id
        ),
      /NOT_FOUND/
    );
    const before = f.snapshot();
    for (const bad of [
      { sha256: 'a'.repeat(64) },
      { projectVersion: 2 },
      { projectId: 'absent' },
      { confirm: false },
    ])
      assert.ok((await f.post({ ...body, ...bad })).status >= 400);
    assert.equal((await f.post({ ...body, actorId: f.editor.id }, f.tokens.editor)).status, 404);
    assert.equal((await f.post(body, f.tokens.editor)).status, 401);
    assert.equal((await f.post(body, f.tokens.owner, 'http://foreign.test')).status, 403);
    assert.equal(f.snapshot(), before);
    f.s.save(f.owner.id, f.draft, p.p.id, 2);
    const returned = f.snapshot();
    assert.equal((await f.get()).status, 200);
    assert.equal((await (await f.get()).json()).total, 0);
    assert.equal((await f.post(body)).status, 409);
    assert.equal(f.snapshot(), returned);
  } finally {
    f.close();
  }
});
test('body-await logout rejects orphan deletion without metadata, row or DDL writes', async () => {
  const f = fixture();
  try {
    const p = f.project(),
      r = (await p.retain()).receipt;
    f.s.delete(f.owner.id, p.p.id, 1);
    const body = f.command(r, p.p.id);
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        controller = c;
      },
    });
    const pending = POST(f.request(stream), noParams);
    f.s.logout(f.tokens.owner);
    const before = f.snapshot();
    controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
    controller.close();
    assert.equal((await pending).status, 401);
    assert.equal(f.snapshot(), before);
    assert.equal(
      f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='saved_video_file_deletions'").get(),
      undefined
    );
  } finally {
    f.close();
  }
});

test('legacy video and mixed SVG/PNG cleanup preserve kind, classification and receipts without regenerating files', async () => {
  const f = fixture();
  try {
    const p = f.project(),
      v = (await p.retain()).receipt;
    f.s.delete(f.owner.id, p.p.id, 1);
    const legacy = f.snapshot();
    assert.equal((await (await f.get()).json()).items[0].fileKind, 'video');
    assert.equal(f.snapshot(), legacy);
    assert.equal(
      (f.db.prepare('PRAGMA table_info(saved_video_files)').all() as { name: string }[]).some(
        x => x.name === 'file_kind'
      ),
      false
    );
    const q = f.project(),
      base = {
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: q.p.id,
        version: 1,
      };
    const svg = productionSvgFileSource(f.s, f.owner.id, f.c.id, q.p.id, 1),
      png = productionPngSource(f.s, f.owner.id, f.c.id, q.p.id, 1);
    const sr = (
      await retainSavedSvgFile(
        f.s,
        f.owner.id,
        {
          ...base,
          action: 'save-saved-svg',
          snapshotHash: svg.snapshotHash,
          requestId: randomUUID(),
        },
        () => f.owner.id
      )
    ).receipt;
    let rasterCalls = 0;
    const mock: typeof renderSavedPng = async src => {
      rasterCalls++;
      return {
        bytes: f.bytes,
        filename: `cora-${src.projectId}-v${src.projectVersion}-png.zip`,
        manifest: { snapshotHash: src.snapshotHash },
      } as Awaited<ReturnType<typeof renderSavedPng>>;
    };
    const pr = (
      await retainSavedPngFile(
        f.s,
        f.owner.id,
        {
          ...base,
          action: 'render-and-save-png',
          snapshotHash: png.snapshotHash,
          requestId: randomUUID(),
        },
        () => f.owner.id,
        mock
      )
    ).receipt;
    classifySavedVideoFile(
      f.s,
      f.owner.id,
      {
        action: 'classify-stored-file',
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: q.p.id,
        fileId: sr.id,
        sha256: sr.sha256,
        expectedVersion: 0,
        organization: { folder: '역사', tags: ['보존'] },
      },
      () => f.owner.id
    );
    f.s.delete(f.owner.id, q.p.id, 1);
    const organizations = f.db.prepare('SELECT * FROM saved_video_file_organizations').all(),
      before = f.db.prepare('SELECT * FROM saved_video_files ORDER BY id').all() as Record<
        string,
        unknown
      >[];
    const list = await (await f.get()).json();
    assert.deepEqual(list.items.map((x: { fileKind: string }) => x.fileKind).sort(), [
      'png',
      'svg',
      'video',
    ]);
    for (const r of [v, sr, pr])
      assert.equal((await f.post(f.command(r, r.projectId))).status, 200);
    const after = f.db.prepare('SELECT * FROM saved_video_files ORDER BY id').all() as Record<
      string,
      unknown
    >[];
    for (let i = 0; i < before.length; i++) {
      assert.equal((after[i].bytes as Uint8Array).byteLength, 0);
      assert.deepEqual({ ...after[i], bytes: before[i].bytes }, { ...before[i] });
    }
    assert.deepEqual(
      f.db.prepare('SELECT * FROM saved_video_file_organizations').all(),
      organizations
    );
    assert.equal(rasterCalls, 1);
    assert.equal((await (await f.get()).json()).total, 0);
  } finally {
    f.close();
  }
});

test('source returning to its original client during blob clearing rolls back the entire cleanup transaction', async () => {
  const f = fixture();
  try {
    const p = f.project(),
      r = (await p.retain()).receipt,
      c2 = f.s.clients.save(f.owner.id, { ...f.c, name: '이동 고객사' });
    f.s.save(f.owner.id, { ...f.draft, clientId: c2.id }, p.p.id, 1);
    f.db.exec(
      `CREATE TRIGGER move_back AFTER UPDATE OF bytes ON saved_video_files BEGIN UPDATE projects SET body=json_set(body,'$.clientId',NEW.client_id) WHERE id=NEW.project_id; END`
    );
    const before = f.snapshot();
    assert.equal((await f.post(f.command(r, p.p.id))).status, 409);
    assert.equal(f.snapshot(), before);
    f.db.exec('DROP TRIGGER move_back');
    assert.equal((await f.post(f.command(r, p.p.id))).status, 200);
  } finally {
    f.close();
  }
});
