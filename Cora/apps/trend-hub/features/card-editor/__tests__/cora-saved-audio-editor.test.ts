import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeSavedAudioUpload } from '@/features/card-editor/utils/saved-audio-upload';
import { studioDraft } from '@/features/card-editor/utils/studio-draft';
import { MAX_SAVED_AUDIO_BYTES, savedAudioBytes } from '@/features/card-editor/utils/saved-audio';
import { outline, sampleBrief, ideasFor, type Project } from '@/features/card-editor/utils/model';
function wav(size = 16044) {
  const b = new Uint8Array(size),
    v = new DataView(b.buffer),
    text = (o: number, s: string) => b.set(new TextEncoder().encode(s), o);
  text(0, 'RIFF');
  v.setUint32(4, size - 8, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 48000, true);
  v.setUint32(28, 96000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  text(36, 'data');
  v.setUint32(40, size - 44, true);
  return b;
}
const bytes = wav(96044),
  file = { name: '직접 만든 합성.wav', size: bytes.length };
function deferred() {
  let resolve!: (data: ArrayBuffer) => void, reject!: (e: Error) => void;
  const promise = new Promise<ArrayBuffer>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
test('explicit WAV selection keeps exact bytes and chosen mix settings', async () => {
  const a = await completeSavedAudioUpload(
    file,
    '직접 만든 합성 시험음',
    async () => bytes.buffer,
    () => true,
    { volume: 0.3, fadeOut: 2 }
  );
  assert.ok(a);
  assert.deepEqual(savedAudioBytes(a.data), bytes);
  assert.equal(a.name, file.name);
  assert.equal(a.volume, 0.3);
  assert.equal(a.fadeOut, 2);
});
test('maximum 2MiB canonical WAV includes URI prefix without rejecting supported size', async () => {
  const b = wav(MAX_SAVED_AUDIO_BYTES),
    a = await completeSavedAudioUpload(
      { ...file, size: b.length },
      '합성',
      async () => b.buffer,
      () => true
    );
  assert.ok(a);
  assert.equal(savedAudioBytes(a.data).length, MAX_SAVED_AUDIO_BYTES);
});
test('late read after edit, client/actor change, undo, newer selection or unmount cannot overwrite input', async () => {
  for (const reason of ['edit', 'client', 'actor', 'undo', 'newer', 'unmount']) {
    let current = true;
    const d = deferred(),
      out = completeSavedAudioUpload(
        file,
        '합성',
        () => d.promise,
        () => current
      );
    current = false;
    d.resolve(bytes.buffer);
    assert.equal(await out, null, reason);
  }
});
test('late read error is discarded while current error remains visible; invalid scope does not read', async () => {
  let current = true;
  const d = deferred(),
    out = completeSavedAudioUpload(
      file,
      '합성',
      () => d.promise,
      () => current
    );
  current = false;
  d.reject(new Error('old read'));
  assert.equal(await out, null);
  await assert.rejects(
    completeSavedAudioUpload(
      file,
      '합성',
      async () => {
        throw new Error('current read');
      },
      () => true
    ),
    /current read/
  );
  let reads = 0;
  assert.equal(
    await completeSavedAudioUpload(
      file,
      '합성',
      async () => {
        reads++;
        return bytes.buffer;
      },
      () => false
    ),
    null
  );
  assert.equal(reads, 0);
});
test('missing license, truncated bytes and unsupported data cannot become the draft audio', async () => {
  await assert.rejects(
    completeSavedAudioUpload(
      file,
      '',
      async () => bytes.buffer,
      () => true
    ),
    /INVALID_SAVED_AUDIO/
  );
  await assert.rejects(
    completeSavedAudioUpload(
      file,
      '합성',
      async () => new ArrayBuffer(44),
      () => true
    ),
    /모두 읽지/
  );
  const bad = bytes.slice();
  bad[20] = 3;
  await assert.rejects(
    completeSavedAudioUpload(
      file,
      '합성',
      async () => bad.buffer,
      () => true
    ),
    /INVALID_SAVED_AUDIO/
  );
});
test('opening and saving other content fields retains embedded audio and excludes project metadata', async () => {
  const a = await completeSavedAudioUpload(
    file,
    '합성',
    async () => bytes.buffer,
    () => true
  );
  const p: Project = {
    ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
    backgroundAudio: a!,
    id: 'p',
    version: 3,
    createdAt: 'old',
    updatedAt: 'new',
  };
  const d = studioDraft(p);
  assert.deepEqual(d.backgroundAudio, a);
  assert.equal('id' in d, false);
  assert.equal('version' in d, false);
  assert.equal(studioDraft({ ...p, backgroundAudio: undefined }).backgroundAudio, undefined);
  assert.equal(JSON.stringify(p.backgroundAudio), JSON.stringify(a));
});
