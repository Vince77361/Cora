import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
import {
  saveRenderedVideoFile,
  deleteSavedVideoFile,
} from '@/features/video/services/saved-video-files';
import { renderSavedVideo } from '@/features/video/services/production-video';
import { reviewVideo } from '@/features/video/services/review-video';
import { zip } from '@/features/card-editor/services/export';
import { releaseDenial } from '@/lib/http/release';
const enc = new TextEncoder(),
  sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@review-video.test', 'synthetic-password'),
    reviewer = s.signup('reviewer@review-video.test', 'synthetic-password'),
    other = s.signup('other@review-video.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '합성 영상 검토',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const invite = s.team.invite(owner.id, reviewer.email, 'reviewer', undefined, [client.id]),
    grant = s.team.respond(reviewer.id, invite.id, true, invite.version);
  const draft = {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    clientId: client.id,
    slides: [
      {
        id: 'first',
        headline: '합성 검토',
        body: '실제 MP4 품질 증거 아님',
        seconds: 1,
        subtitle: '저장 자막',
      },
      { id: 'second', headline: '둘째 합성', body: '파일 전달만 확인', seconds: 1, subtitle: '' },
    ],
  };
  const p = s.save(owner.id, draft)!,
    r = s.requestReview(owner.id, p.id, p.version, reviewer.email)!,
    source = productionVideoSource(s, owner.id, client.id, p.id, p.version);
  // Structural transport fixture only. Actual FFmpeg/decoder evidence is recorded separately in HTTP verification.
  const video = Buffer.alloc(24);
  video.writeUInt32BE(24);
  video.write('ftypisom', 4);
  const entries = [
    { name: 'video.mp4', bytes: video },
    { name: 'subtitles.srt', bytes: enc.encode(source.subtitles) },
    { name: 'caption.txt', bytes: enc.encode(source.caption) },
  ];
  const manifest = {
    format: 'cora-saved-mp4-export-v1',
    clientId: client.id,
    projectId: p.id,
    projectVersion: 1,
    snapshotHash: source.snapshotHash,
    width: source.width,
    height: source.height,
    ratio: source.ratio,
    totalSeconds: source.totalSeconds,
    media: {
      hasVideo: true,
      hasAudio: false,
      width: source.width,
      height: source.height,
      duration: 2,
      subtitleLanguages: ['kor'],
    },
    frames: source.scenes.map(x => ({ sceneId: x.id, svgSha256: sha(x.svg) })),
    files: entries.map(e => ({ name: e.name, bytes: e.bytes.length, sha256: sha(e.bytes) })),
  };
  const pack = (m: unknown = manifest, e = entries) =>
    zip([
      ...e,
      { name: 'manifest.json', bytes: enc.encode(JSON.stringify(m)) },
      { name: 'README.txt', bytes: enc.encode('synthetic fixture') },
    ]);
  const out = (bytes = pack()) =>
    ({ bytes, manifest, filename: `cora-${p.id}-v1-video.zip` }) as Awaited<
      ReturnType<typeof renderSavedVideo>
    >;
  const save = (bytes = pack()) =>
    saveRenderedVideoFile(s, owner.id, source, out(bytes), randomUUID(), () => owner.id).receipt;
  const input = {
    actorId: reviewer.id,
    clientId: client.id,
    reviewId: r.id,
    version: 1,
    format: 'check',
  };
  const db = s.module('review-video-test', db => db),
    snapshot = () =>
      JSON.stringify(
        (
          db
            .prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name")
            .all() as { name: string; sql: string }[]
        ).map(row => ({
          ...row,
          rows: db.prepare('SELECT * FROM "' + row.name + '" ORDER BY rowid').all(),
        }))
      );
  const check = () => reviewVideo(s, reviewer.id, input, () => reviewer.id),
    read = (receipt: ReturnType<typeof save>, format = 'mp4') =>
      reviewVideo(
        s,
        reviewer.id,
        {
          ...input,
          format,
          fileId: receipt.id,
          sha256: receipt.sha256,
          snapshotHash: receipt.snapshotHash,
        },
        () => reviewer.id
      );
  return {
    s,
    owner,
    reviewer,
    other,
    client,
    grant,
    draft,
    p,
    r,
    source,
    video,
    entries,
    manifest,
    pack,
    save,
    input,
    db,
    snapshot,
    check,
    read,
  };
}
test('review video absence creates no optional table/marker and cannot render or widen focused methods', () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      out = f.check();
    assert.ok('file' in out);
    assert.equal(out.file, null);
    assert.equal(f.snapshot(), before);
    assert.equal(releaseDenial('/api/cora/review-video', 'GET', undefined, 'focused'), null);
    assert.ok(releaseDenial('/api/cora/review-video', 'POST', {}, 'focused'));
  } finally {
    f.s.close();
  }
});
test('exact review snapshot yields canonical retained ZIP and extracted MP4 without writes, even after a later edit', () => {
  const f = fixture();
  try {
    const receipt = f.save();
    f.s.save(f.owner.id, { ...f.draft, caption: '새 버전' }, f.p.id, 1);
    const before = f.snapshot(),
      out = f.check();
    assert.ok('file' in out);
    assert.equal(out.file?.id, receipt.id);
    assert.equal(out.currentProjectVersion, 2);
    assert.equal(out.projectVersion, 1);
    const mp4 = f.read(receipt),
      zipout = f.read(receipt, 'zip');
    assert.ok('bytes' in mp4 && 'bytes' in zipout);
    assert.deepEqual(mp4.bytes, new Uint8Array(f.video));
    assert.equal(mp4.sha256, sha(f.video));
    assert.deepEqual(zipout.bytes, f.pack());
    assert.equal(f.snapshot(), before);
    assert.throws(
      () => f.s.decideReview(f.reviewer.id, String(f.r.id), 'approved', ''),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('outsiders, wrong client/version/actor and forged caller file/hash/format fail without exposing bytes', () => {
  const f = fixture();
  try {
    const receipt = f.save(),
      before = f.snapshot();
    for (const patch of [
      { actorId: f.other.id },
      { clientId: 'foreign' },
      { version: 2 },
      { format: 'render' },
      { fileId: receipt.id },
      { version: 0 },
      { frames: [] },
      {
        format: 'mp4',
        fileId: receipt.id,
        sha256: '0'.repeat(64),
        snapshotHash: receipt.snapshotHash,
      },
    ])
      assert.throws(() =>
        reviewVideo(f.s, f.reviewer.id, { ...f.input, ...patch }, () => f.reviewer.id)
      );
    assert.throws(
      () => reviewVideo(f.s, f.other.id, { ...f.input, actorId: f.other.id }, () => f.other.id),
      /NOT_FOUND/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('current review grants, cancellation, project move/deletion and retained file deletion close access without repair', () => {
  for (const mode of ['grant', 'cancel', 'move', 'delete', 'file-delete']) {
    const f = fixture();
    try {
      const receipt = f.save();
      if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
      if (mode === 'cancel') f.s.cancelReview(f.owner.id, String(f.r.id));
      if (mode === 'move')
        f.db
          .prepare("UPDATE projects SET body=json_set(body,'$.clientId',NULL) WHERE id=?")
          .run(f.p.id);
      if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
      if (mode === 'file-delete')
        deleteSavedVideoFile(
          f.s,
          f.owner.id,
          {
            action: 'delete-stored-file',
            confirm: true,
            actorId: f.owner.id,
            clientId: f.client.id,
            projectId: f.p.id,
            fileId: receipt.id,
            sha256: receipt.sha256,
          },
          () => f.owner.id
        );
      const before = f.snapshot();
      assert.throws(() => f.read(receipt), /NOT_FOUND/);
      assert.equal(f.snapshot(), before);
      if (mode === 'cancel')
        assert.throws(
          () => reviewVideo(f.s, f.owner.id, { ...f.input, actorId: f.owner.id }, () => f.owner.id),
          /NOT_FOUND/
        );
    } finally {
      f.s.close();
    }
  }
});
test('damaged ZIP/CRC, declared hash, manifest source, captions, geometry and MP4 signature fail without fallback', () => {
  for (const mode of [
    'zip',
    'crc',
    'hash',
    'source',
    'caption',
    'geometry',
    'mp4',
    'duplicate',
    'compressed',
  ]) {
    const f = fixture();
    try {
      let bytes = f.pack();
      if (mode === 'zip') bytes = bytes.subarray(0, bytes.length - 1);
      if (mode === 'crc') {
        bytes = new Uint8Array(bytes);
        bytes[14] ^= 1;
      }
      if (mode === 'source') bytes = f.pack({ ...f.manifest, snapshotHash: '0'.repeat(64) });
      if (mode === 'geometry') bytes = f.pack({ ...f.manifest, width: 1 });
      if (mode === 'caption')
        bytes = f.pack(
          f.manifest,
          f.entries.map(e => (e.name === 'caption.txt' ? { ...e, bytes: enc.encode('forged') } : e))
        );
      if (mode === 'mp4') {
        const bad = Buffer.from(f.video);
        bad.write('junk', 4);
        bytes = f.pack(
          f.manifest,
          f.entries.map(e => (e.name === 'video.mp4' ? { ...e, bytes: bad } : e))
        );
      }
      if (mode === 'duplicate')
        bytes = zip([
          ...f.entries,
          f.entries[0],
          { name: 'manifest.json', bytes: enc.encode(JSON.stringify(f.manifest)) },
          { name: 'README.txt', bytes: enc.encode('synthetic') },
        ]);
      if (mode === 'compressed') {
        bytes = new Uint8Array(bytes);
        bytes[8] = 8;
      }
      const receipt = f.save(bytes);
      if (mode === 'hash')
        f.db
          .prepare('UPDATE saved_video_files SET sha256=? WHERE id=?')
          .run('0'.repeat(64), receipt.id);
      const before = f.snapshot();
      assert.throws(f.check, /FILE_CORRUPT/);
      assert.equal(f.snapshot(), before);
    } finally {
      f.s.close();
    }
  }
});
test('same-version mismatched snapshot never selects a different output; latest matching corruption does not use older file', () => {
  const f = fixture();
  try {
    f.save();
    f.db
      .prepare(
        "UPDATE reviews SET snapshot=json_set(snapshot,'$.caption','same version mismatch') WHERE id=?"
      )
      .run(f.r.id);
    assert.equal((f.check() as { file: unknown }).file, null);
    f.db.prepare('UPDATE reviews SET snapshot=? WHERE id=?').run(JSON.stringify(f.p), f.r.id);
    const latest = f.save();
    f.db
      .prepare("UPDATE saved_video_files SET created='2999-01-01T00:00:00Z',bytes=? WHERE id=?")
      .run(new Uint8Array([1, 2, 3]), latest.id);
    assert.throws(f.check, /FILE_CORRUPT/);
  } finally {
    f.s.close();
  }
});
test('fresh session is checked before access, in transaction and immediately before sending bytes', () => {
  const f = fixture();
  try {
    const receipt = f.save();
    for (const stage of [0, 1, 2]) {
      let calls = 0;
      const before = f.snapshot();
      assert.throws(
        () =>
          reviewVideo(
            f.s,
            f.reviewer.id,
            {
              ...f.input,
              format: 'mp4',
              fileId: receipt.id,
              sha256: receipt.sha256,
              snapshotHash: receipt.snapshotHash,
            },
            () => (calls++ === stage ? undefined : f.reviewer.id)
          ),
        /SESSION_CHANGED/
      );
      assert.equal(f.snapshot(), before);
    }
  } finally {
    f.s.close();
  }
});
