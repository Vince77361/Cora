import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionSvgFileSource } from '@/features/library/services/production-export';
import {
  retainSavedSvgFile,
  savedVideoFiles,
  savedVideoFileReuse,
  classifySavedVideoFile,
  deleteSavedVideoFile,
} from '@/features/video/services/saved-video-files';
import {
  listBrandRetainedFiles,
  storedFileKind,
  storedFileScope,
  type FileReceipt,
} from '@/features/library/services/saved-file-library';
async function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@mixed.test', 'synthetic-password'),
    editor = s.signup('editor@mixed.test', 'synthetic-password'),
    other = s.signup('other@mixed.test', 'synthetic-password'),
    c = s.clients.save(owner.id, {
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
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      idea: '원문 확인 %_ 기획',
      clientId: c.id,
    },
    p = s.save(owner.id, draft)!,
    grant = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  const accepted = s.team.respond(editor.id, grant.id, true, grant.version),
    db = s.module('mixed-test', db => db),
    schema = () =>
      JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all());
  async function add(kind: string, created: string) {
    const source = productionSvgFileSource(s, owner.id, c.id, p.id, 1),
      r = await retainSavedSvgFile(
        s,
        owner.id,
        {
          action: 'save-saved-svg',
          confirm: true,
          actorId: owner.id,
          clientId: c.id,
          projectId: p.id,
          version: 1,
          snapshotHash: source.snapshotHash,
          requestId: randomUUID(),
        },
        () => owner.id
      );
    db.prepare('UPDATE saved_video_files SET file_kind=?,filename=?,created=? WHERE id=?').run(
      kind,
      `cora-${p.id}-v1-${kind}.zip`,
      created,
      r.receipt.id
    );
    return r.receipt;
  }
  return { s, owner, editor, other, c, p, draft, accepted, db, schema, add };
}
test('mixed list has no read migration and supports legacy default video without changing original rows', async () => {
  const f = await fixture();
  try {
    const before = f.schema();
    assert.deepEqual(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all' }), {
      total: 0,
      items: [],
    });
    assert.equal(f.schema(), before);
    const r = await f.add('video', '2026-10-12T01:00:00Z');
    f.db.exec('ALTER TABLE saved_video_files DROP COLUMN file_kind');
    const rows = f.db.prepare('SELECT * FROM saved_video_files').all(),
      schema = f.schema();
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all' }).items![0].format,
      'cora-saved-video-file-v1'
    );
    assert.equal(f.schema(), schema);
    assert.deepEqual(f.db.prepare('SELECT * FROM saved_video_files').all(), rows);
  } finally {
    f.s.close();
  }
});
test('all kinds share one latest30 order and full total, while default video and exact kind remain separate', async () => {
  const f = await fixture();
  try {
    for (let i = 0; i < 35; i++)
      await f.add(
        ['video', 'svg', 'png'][i % 3],
        `2026-10-12T01:00:${String(i).padStart(2, '0')}Z`
      );
    const before = f.schema(),
      rows = f.db.prepare('SELECT * FROM saved_video_files').all();
    const all = savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all' });
    assert.equal(all.total, 35);
    assert.equal(all.items!.length, 30);
    assert.equal(all.items![0].createdAt, '2026-10-12T01:00:34Z');
    assert.equal(all.items![29].createdAt, '2026-10-12T01:00:05Z');
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id).total, 12);
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'png' }).total,
      11
    );
    assert.equal(f.schema(), before);
    assert.deepEqual(f.db.prepare('SELECT * FROM saved_video_files').all(), rows);
    f.db
      .prepare(
        "UPDATE saved_video_files SET file_kind='unknown' WHERE created='2026-10-12T01:00:00Z'"
      )
      .run();
    assert.throws(
      () =>
        savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, {
          fileKind: 'all',
          search: 'not-present',
        }),
      /FILE_CORRUPT/
    );
  } finally {
    f.s.close();
  }
});
test('literal title/filename search intersects exact folder/tag/kind; percent and underscore are not wildcards', async () => {
  const f = await fixture();
  try {
    const a = await f.add('png', '2026-10-12T01:00:00Z');
    await f.add('svg', '2026-10-12T01:00:01Z');
    classifySavedVideoFile(
      f.s,
      f.owner.id,
      {
        action: 'classify-stored-file',
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: f.p.id,
        fileId: a.id,
        sha256: a.sha256,
        expectedVersion: 0,
        organization: { folder: '확인', tags: ['검토'] },
      },
      () => f.owner.id
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all', search: '%_' }).total,
      2
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, {
        fileKind: 'all',
        search: '확인',
        folder: '확인',
        tag: '검토',
      }).total,
      1
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all', search: '-png.zip' })
        .total,
      1
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'svg', folder: '확인' })
        .total,
      0
    );
    assert.equal(
      savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all', search: '없는' })
        .total,
      0
    );
  } finally {
    f.s.close();
  }
});
test('mixed list respects current team, project client/deletion and never broadens download or exact request kind', async () => {
  const f = await fixture();
  try {
    const a = await f.add('png', '2026-10-12T01:00:00Z');
    assert.equal(
      savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, { fileKind: 'all' }).total,
      1
    );
    assert.throws(
      () => savedVideoFiles(f.s, f.other.id, f.c.id, undefined, { fileKind: 'all' }),
      /NOT_FOUND/
    );
    assert.throws(
      () => savedVideoFiles(f.s, f.owner.id, f.c.id, a.id, { fileKind: 'all' }),
      /INVALID_FILE_REQUEST/
    );
    assert.throws(
      () =>
        savedVideoFileReuse(f.s, f.owner.id, {
          fileKind: 'all',
          clientId: f.c.id,
          projectId: f.p.id,
          requestId: 'test',
        }),
      /INVALID_FILE_REQUEST/
    );
    for (const patch of [
      { fileKind: 'all', search: '' },
      { fileKind: 'all', search: 'x'.repeat(81) },
      { fileKind: "all' OR 1=1" },
    ])
      assert.throws(() => savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, patch));
    f.s.team.remove(f.owner.id, f.accepted.id, f.accepted.version);
    assert.throws(
      () => savedVideoFiles(f.s, f.editor.id, f.c.id, undefined, { fileKind: 'all' }),
      /NOT_FOUND/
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
        fileId: a.id,
        sha256: a.sha256,
      },
      () => f.owner.id
    );
    assert.equal(savedVideoFiles(f.s, f.owner.id, f.c.id, undefined, { fileKind: 'all' }).total, 0);
    assert.equal(
      (f.db.prepare('SELECT bytes FROM saved_video_files').get() as any).bytes.byteLength,
      0
    );
  } finally {
    f.s.close();
  }
});
const scope = { actorId: 'owner', clientId: 'client' },
  receipt = (kind: 'video' | 'svg' | 'png', id = kind) =>
    ({
      id,
      actorId: 'owner',
      clientId: 'client',
      projectId: 'project',
      projectVersion: 1,
      currentProjectVersion: 2,
      createdAt: '2026-10-12T00:00:00Z',
      filename: `cora-project-v1-${kind}.zip`,
      bytes: 20,
      sha256: 'a'.repeat(64),
      snapshotHash: 'b'.repeat(64),
      format: `cora-saved-${kind}-file-v1`,
    }) as FileReceipt;
const response = (v: any) =>
  new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } });
test('mixed client validates each concrete receipt and sends one explicit list with literal filters', async () => {
  const calls: string[] = [],
    files = [receipt('png'), receipt('video'), receipt('svg')];
  const out = await listBrandRetainedFiles(
    scope,
    {
      current: () => true,
      signal: new AbortController().signal,
      fetcher: async u => {
        calls.push(String(u));
        return response(
          String(u) === '/api/cora/session' ? { user: { id: 'owner' } } : { total: 3, items: files }
        );
      },
    },
    { fileKind: 'all', folder: '검토', tag: '정확', search: '%_' }
  );
  assert.equal(out!.items.length, 3);
  assert.equal(calls.length, 2);
  const q = new URL(calls[0], 'http://localhost').searchParams;
  assert.equal(q.get('fileKind'), 'all');
  assert.equal(q.get('search'), '%_');
  for (const f of out!.items)
    assert.equal(
      storedFileScope({ ...scope, fileKind: storedFileKind(f) }, f).fileKind,
      storedFileKind(f)
    );
});
test('mixed client discards delayed scope/session change and rejects duplicate, unknown or filtered wrong kind', async () => {
  for (const items of [
    [receipt('png'), receipt('png')],
    [{ ...receipt('svg'), format: 'unknown' }],
    [receipt('svg')],
  ]) {
    await assert.rejects(
      listBrandRetainedFiles(
        scope,
        {
          current: () => true,
          signal: new AbortController().signal,
          fetcher: async () => response({ total: items.length, items }),
        },
        { fileKind: 'png' }
      )
    );
  }
  let current = true;
  assert.equal(
    await listBrandRetainedFiles(scope, {
      current: () => current,
      signal: new AbortController().signal,
      fetcher: async () => {
        current = false;
        return response({ total: 1, items: [receipt('png')] });
      },
    }),
    null
  );
  await assert.rejects(
    listBrandRetainedFiles(scope, {
      current: () => true,
      signal: new AbortController().signal,
      fetcher: async u =>
        response(
          String(u) === '/api/cora/session'
            ? { user: { id: 'other' } }
            : { total: 1, items: [receipt('png')] }
        ),
    }),
    /로그인 사용자가 바뀌/
  );
});
