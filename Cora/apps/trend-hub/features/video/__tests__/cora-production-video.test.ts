import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionVideoSource } from '@/features/library/services/production-export';
import {
  savedVideoInput,
  renderSavedVideo,
  assertSavedVideoCurrent,
} from '@/features/video/services/production-video';
import { withUserLock, BusyError } from '@/features/video/services/lock';
import { probe } from '@/features/video/services/ffmpeg';
import { releaseDenial } from '@/lib/http/release';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'cora-saved-video-'));
process.env.CORA_DATA_DIR = tmp;
after(() => rmSync(tmp, { recursive: true, force: true }));
let photo = '';
before(async () => {
  photo =
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 16, height: 16, channels: 3, background: '#d44535' } })
        .png()
        .toBuffer()
    ).toString('base64');
});
function fixture(ratio: '4:5' | '9:16' = '4:5', silent = false) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@mp4.test', 'synthetic-password'),
    editor = s.signup('editor@mp4.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '합성 영상',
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
    caption: '한글 & <캡션>',
    design: { ratio, template: 'minimal' as const, font: 'sans' as const, textScale: 1 },
    slides: [
      {
        id: 'one',
        headline: '한글 & <첫장>',
        body: '검토 내용',
        image: photo,
        seconds: 1,
        subtitle: silent ? '' : ' 한글 자막 ',
        keyword: silent ? '' : '한글',
      },
      { id: 'two', headline: '다음 장', body: '참고 내용', seconds: 2, subtitle: '' },
    ],
  };
  const p = s.save(owner.id, draft)!,
    token = s.createSession(owner.id);
  const source = productionVideoSource(s, owner.id, client.id, p.id, 1);
  const input = {
    action: 'render-saved-scenes',
    confirm: true,
    actorId: owner.id,
    clientId: client.id,
    projectId: p.id,
    version: 1,
    snapshotHash: source.snapshotHash,
  };
  const snapshot = () =>
    s.module(
      'mp4-inspector',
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
              t.type !== 'table' || t.name.startsWith('sqlite_')
                ? []
                : db.prepare('SELECT * FROM "' + t.name + '" ORDER BY rowid').all(),
          }))
        )
    )();
  return { s, owner, editor, client, draft, p, token, source, input, snapshot };
}
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    files: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const n = b.readUInt16LE(i + 26),
      e = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      name = b.subarray(i + 30, i + 30 + n).toString(),
      start = i + 30 + n + e;
    files[name] = b.subarray(start, start + size);
    i = start + size;
  }
  assert.equal(b.readUInt32LE(i), 0x02014b50);
  return files;
}
test('only explicitly confirmed current saved source renders; frames, URLs, audio and caller settings fail before raster', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    assert.deepEqual(savedVideoInput(f.s, f.owner.id, f.input), f.source);
    for (const patch of [
      { confirm: false },
      { action: 'render' },
      { actorId: f.editor.id },
      { snapshotHash: '0'.repeat(64) },
      { version: 0 },
      { frames: [photo] },
      { ratio: '1:1' },
      { bgm: 'x' },
      { seconds: 3 },
      { url: 'https://example.invalid' },
      { caption: 'forged' },
    ])
      assert.throws(() => savedVideoInput(f.s, f.owner.id, { ...f.input, ...patch }));
    assert.equal(f.snapshot(), before);
    assert.equal(releaseDenial('/api/cora/production-video', 'POST', f.input, 'focused'), null);
    for (const [p, m, b] of [
      ['/api/cora/production-video', 'GET', {}],
      ['/api/cora/production-video', 'POST', { action: 'render' }],
      ['/api/cora/video', 'POST', {}],
      ['/api/cora/video/x', 'GET', {}],
    ])
      assert.ok(releaseDenial(String(p), String(m), b, 'focused'));
  } finally {
    f.s.close();
  }
});
test('actual saved SVG/photo → server PNG → existing FFmpeg yields current MP4/SRT/caption hashes, with no database writes or hosted files', async () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      out = await renderSavedVideo(f.source, f.owner.id),
      files = unzip(out.bytes),
      file = path.join(tmp, 'inspection.mp4');
    assert.deepEqual(Object.keys(files), [
      'video.mp4',
      'subtitles.srt',
      'caption.txt',
      'manifest.json',
      'README.txt',
    ]);
    writeFileSync(file, files['video.mp4']);
    const media = await probe(file);
    assert.equal(media.width, 1080);
    assert.equal(media.height, 1350);
    assert.equal(media.duration, 3);
    assert.equal(media.hasAudio, false);
    assert.deepEqual(media.subtitleLanguages, ['kor']);
    assert.equal(files['subtitles.srt'].toString(), f.source.subtitles);
    assert.equal(files['caption.txt'].toString(), f.source.caption);
    for (const e of out.manifest.files) {
      assert.equal(files[e.name].length, e.bytes);
      assert.equal(createHash('sha256').update(files[e.name]).digest('hex'), e.sha256);
    }
    assert.equal(out.manifest.snapshotHash, f.source.snapshotHash);
    assert.equal(out.manifest.frames.length, 2);
    assert.equal(
      out.manifest.frames[0].svgSha256,
      createHash('sha256').update(f.source.scenes[0].svg).digest('hex')
    );
    assert.equal(out.manifest.policy.fontPixelQualityVerified, false);
    assert.equal(out.manifest.policy.hosted, false);
    assert.doesNotMatch(
      files['manifest.json'].toString(),
      /PRIVATE_SOURCE_ONLY|owner@|synthetic-password/
    );
    assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.s.user(f.token)?.id);
    assert.equal(f.snapshot(), before);
    assert.deepEqual(readdirSync(path.join(tmp, 'videos', f.owner.id)), []);
  } finally {
    f.s.close();
  }
});
test('actual silent stored scenes retain their unequal durations and 9:16 geometry, without phantom audio/subtitle tracks', async () => {
  const f = fixture('9:16', true);
  try {
    const out = await renderSavedVideo(f.source, f.owner.id),
      files = unzip(out.bytes);
    assert.equal(out.manifest.media.height, 1920);
    assert.equal(out.manifest.media.duration, 3);
    assert.equal(out.manifest.media.hasAudio, false);
    assert.deepEqual(out.manifest.media.subtitleLanguages, []);
    assert.equal(files['subtitles.srt'].length, 0);
    assert.equal(f.source.scenes[1].start, 1);
    assert.deepEqual(readdirSync(path.join(tmp, 'videos', f.owner.id)), []);
  } finally {
    f.s.close();
  }
});
test('final session recheck rejects logout, expired session and a changed actor without content writes', () => {
  const f = fixture();
  try {
    const actor = () => f.s.user(f.token)?.id;
    f.s.logout(f.token);
    let before = f.snapshot();
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, actor),
      /SESSION_CHANGED/
    );
    assert.equal(f.snapshot(), before);
    const t = f.s.createSession(f.owner.id);
    f.s.module('expire-session', db => () => db.prepare('UPDATE sessions SET expires=0').run())();
    before = f.snapshot();
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.s.user(t)?.id),
      /SESSION_CHANGED/
    );
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.editor.id),
      /SESSION_CHANGED/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('final saved checks reject both new versions and same-version content mutation; no old-version bytes become approved', () => {
  const f = fixture();
  try {
    f.s.module(
      'same-version',
      db => () =>
        db
          .prepare('UPDATE projects SET body=? WHERE id=?')
          .run(JSON.stringify({ ...f.draft, caption: 'changed' }), f.p.id)
    )();
    let before = f.snapshot();
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.owner.id),
      /CONFLICT/
    );
    assert.equal(f.snapshot(), before);
    f.s.save(f.owner.id, f.draft, f.p.id, 1);
    before = f.snapshot();
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.owner.id),
      /CONFLICT/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('final scope check refuses revoked editors, moved/deleted content, without recreating files or results', () => {
  const f = fixture();
  try {
    const i = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.client.id]),
      a = f.s.team.respond(f.editor.id, i.id, true, i.version);
    assertSavedVideoCurrent(f.s, f.editor.id, f.source, () => f.editor.id);
    f.s.team.remove(f.owner.id, i.id, a.version);
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.editor.id, f.source, () => f.editor.id),
      /NOT_FOUND/
    );
    const c = f.s.clients.save(f.owner.id, {
      name: '다른 범위',
      audience: '담당',
      goal: '검토',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
    f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.owner.id),
      /NOT_FOUND/
    );
    f.s.delete(f.owner.id, f.p.id, 2);
    const before = f.snapshot();
    assert.throws(
      () => assertSavedVideoCurrent(f.s, f.owner.id, f.source, () => f.owner.id),
      /NOT_FOUND/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('busy account and failed server raster release the process lock and remove transient render directories', async () => {
  const f = fixture();
  try {
    let resume!: () => void;
    const held = withUserLock(
      f.owner.id,
      () =>
        new Promise<void>(r => {
          resume = r;
        })
    );
    await assert.rejects(renderSavedVideo(f.source, f.owner.id), BusyError);
    resume();
    await held;
    await assert.rejects(
      renderSavedVideo(
        { ...f.source, scenes: f.source.scenes.map(s => ({ ...s, svg: '<broken' })) },
        f.owner.id
      )
    );
    await assert.rejects(
      renderSavedVideo(
        {
          ...f.source,
          scenes: f.source.scenes.map(s => ({
            ...s,
            svg: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>',
          })),
        },
        f.owner.id
      ),
      /VIDEO_GEOMETRY/
    );
    await withUserLock(f.owner.id, async () => {});
  } finally {
    f.s.close();
  }
});
