import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  savedAudioBytes,
  savedAudioInfo,
  validateSavedAudio,
  MAX_SAVED_AUDIO_BYTES,
} from '@/features/card-editor/utils/saved-audio';
import { validateDraft, outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { CoraStore } from '@/lib/db/store';
import {
  productionVideoSource,
  productionVideoPackage,
} from '@/features/library/services/production-export';
import {
  renderSavedVideo,
  assertSavedVideoCurrent,
  savedVideoInput,
} from '@/features/video/services/production-video';
import { run, ffmpegBin, probe } from '@/features/video/services/ffmpeg';
const tmp = mkdtempSync(path.join(os.tmpdir(), 'cora-saved-audio-'));
process.env.CORA_DATA_DIR = tmp;
after(() => rmSync(tmp, { recursive: true, force: true }));
// Synthetic one-second 440Hz PCM. No real user file or third-party music.
function wav() {
  const rate = 8000,
    b = Buffer.alloc(44 + rate * 2);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(rate * 2, 40);
  for (let i = 0; i < rate; i++)
    b.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  return b;
}
const audio = () => ({
  name: '합성 톤',
  license: '직접 만든 합성 시험음',
  data: 'data:audio/wav;base64,' + wav().toString('base64'),
  volume: 0.25,
  fadeOut: 1,
});
function fixture() {
  const s = new CoraStore(':memory:'),
    u = s.signup('owner@audio.test', 'synthetic-password'),
    c = s.clients.save(u.id, {
      name: '소리 합성',
      audience: '담당',
      goal: '검토',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    }),
    draft = {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      backgroundAudio: audio(),
      slides: [
        { id: 'one', headline: '첫 장', body: '합성 내용', seconds: 1, subtitle: '합성 자막' },
        { id: 'two', headline: '둘째 장', body: '합성 내용', seconds: 2, subtitle: '' },
      ],
    },
    p = s.save(u.id, draft)!;
  return { s, u, c, draft, p, source: productionVideoSource(s, u.id, c.id, p.id, p.version) };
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
  return files;
}
test('saved audio is exact canonical PCM with explicit name, license, volume and fade; old drafts remain silent', () => {
  const a = audio();
  assert.deepEqual(validateSavedAudio(a), a);
  assert.deepEqual(Buffer.from(savedAudioBytes(a.data)), wav());
  assert.deepEqual(savedAudioInfo(wav()), {
    channels: 1,
    sampleRate: 8000,
    duration: 1,
    bytes: 16044,
  });
  const draft = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  assert.equal(validateDraft(draft).backgroundAudio, undefined);
  assert.deepEqual(validateDraft({ ...draft, backgroundAudio: a }).backgroundAudio, a);
  for (const patch of [
    { license: '' },
    { volume: NaN },
    { volume: 1.01 },
    { fadeOut: 11 },
    { url: 'https://example.invalid' },
    { file: '/tmp/audio.wav' },
    { data: a.data + '=' },
    { data: a.data.replace('audio/wav', 'audio/mp3') },
    { name: '../audio' },
  ])
    assert.throws(() => validateSavedAudio({ ...a, ...patch }), /INVALID_SAVED_AUDIO/);
  assert.throws(
    () =>
      savedAudioBytes(
        'data:audio/wav;base64,' + 'A'.repeat(Math.ceil(MAX_SAVED_AUDIO_BYTES / 3) * 4 + 4)
      ),
    /INVALID_SAVED_AUDIO/
  );
});
test('PCM header mismatches, partial data, unsupported compression and duplicate chunks fail before rendering', () => {
  for (const [offset, value, width] of [
    [4, 1, 4],
    [20, 3, 2],
    [22, 3, 2],
    [24, 192000, 4],
    [28, 1, 4],
    [32, 1, 2],
    [34, 24, 2],
    [40, 1, 4],
  ]) {
    const b = wav();
    width === 2 ? b.writeUInt16LE(value, offset) : b.writeUInt32LE(value, offset);
    assert.throws(() => savedAudioInfo(b), /INVALID_SAVED_AUDIO/);
  }
  assert.throws(() => savedAudioInfo(wav().subarray(0, 60)), /INVALID_SAVED_AUDIO/);
  const duplicate = Buffer.concat([wav(), wav().subarray(36)]);
  duplicate.writeUInt32LE(duplicate.length - 8, 4);
  assert.throws(() => savedAudioInfo(duplicate), /INVALID_SAVED_AUDIO/);
});
test('saved version hash binds audio bytes and mixing settings; caller audio cannot override current saved source', () => {
  const f = fixture();
  try {
    const input = {
      action: 'render-saved-scenes',
      confirm: true,
      actorId: f.u.id,
      clientId: f.c.id,
      projectId: f.p.id,
      version: 1,
      snapshotHash: f.source.snapshotHash,
    };
    assert.deepEqual(savedVideoInput(f.s, f.u.id, input), f.source);
    assert.throws(
      () => savedVideoInput(f.s, f.u.id, { ...input, bgm: audio() }),
      /INVALID_VIDEO_REQUEST/
    );
    const pack = productionVideoPackage(f.s, f.u.id, f.c.id, f.p.id, 1),
      files = unzip(pack.bytes);
    assert.deepEqual(files['background.wav'], wav());
    assert.equal(JSON.parse(files['audio.json'].toString()).volume, 0.25);
    f.s.module(
      'audio-change',
      db => () =>
        db
          .prepare('UPDATE projects SET body=? WHERE id=?')
          .run(JSON.stringify({ ...f.draft, backgroundAudio: { ...audio(), volume: 0.5 } }), f.p.id)
    )();
    assert.throws(() => assertSavedVideoCurrent(f.s, f.u.id, f.source, () => f.u.id), /CONFLICT/);
    assert.notEqual(
      productionVideoSource(f.s, f.u.id, f.c.id, f.p.id, 1).snapshotHash,
      f.source.snapshotHash
    );
  } finally {
    f.s.close();
  }
});
test('actual saved audio loops to scene length, mixes and fades in existing renderer; samples are nonzero then quieter, ZIP hashes hold, transient files disappear', async () => {
  const f = fixture();
  try {
    const before = JSON.stringify(f.s.get(f.u.id, f.p.id)),
      out = await renderSavedVideo(f.source, f.u.id),
      files = unzip(out.bytes),
      file = path.join(tmp, 'audio.mp4');
    writeFileSync(file, files['video.mp4']);
    const media = await probe(file);
    assert.equal(media.hasAudio, true);
    assert.equal(media.duration, 3);
    assert.deepEqual(media.subtitleLanguages, ['kor']);
    assert.equal(out.manifest.policy.audioIncluded, true);
    assert.equal(out.manifest.audio?.sha256, createHash('sha256').update(wav()).digest('hex'));
    for (const entry of out.manifest.files)
      assert.equal(createHash('sha256').update(files[entry.name]).digest('hex'), entry.sha256);
    const rms = async (start: number) => {
      const result = await run(
        ffmpegBin(),
        [
          '-v',
          'info',
          '-ss',
          String(start),
          '-i',
          file,
          '-t',
          '0.2',
          '-vn',
          '-af',
          'astats=metadata=1:reset=0',
          '-f',
          'null',
          '-',
        ],
        { failMessage: 'synthetic audio decode failed' }
      );
      const value = /RMS level dB:\s*(-?[\d.]+)/.exec(result.stderr);
      assert.ok(value);
      return Number(value[1]);
    };
    const first = await rms(0.2),
      middle = await rms(1.5),
      end = await rms(2.8);
    assert.ok(Number.isFinite(first) && first > -40);
    assert.ok(
      Math.abs(middle - first) < 2,
      'short saved clip loops through the middle of the video'
    );
    assert.ok(end < first - 10, `${first} → ${end}`);
    assert.equal(JSON.stringify(f.s.get(f.u.id, f.p.id)), before);
    assert.deepEqual(readdirSync(path.join(tmp, 'videos', f.u.id)), []);
  } finally {
    f.s.close();
  }
});
