import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReviewVideoResources } from '@/features/video/services/review-video-resources';
function fixture() {
  let allowed = true;
  const events: string[] = [],
    blobs: Blob[] = [];
  const r = new ReviewVideoResources(
    () => allowed,
    () => events.push('pause'),
    {
      createObjectURL(b) {
        blobs.push(b as Blob);
        events.push('create');
        return 'blob:' + blobs.length;
      },
      revokeObjectURL(url) {
        events.push('revoke ' + url);
      },
    }
  );
  return { r, events, blobs, block: () => (allowed = false) };
}
test('close aborts an in-flight read and rejects its late bytes while a later explicit read remains usable', () => {
  const f = fixture(),
    old = f.r.begin()!;
  f.r.clear();
  assert.equal(old.signal.aborted, true);
  assert.equal(f.r.preview(old, new ArrayBuffer(4)), null);
  const next = f.r.begin()!;
  assert.equal(f.r.finish(old), false);
  assert.equal(f.r.current(next), true);
  assert.equal(f.r.preview(next, new ArrayBuffer(4)), 'blob:1');
  assert.equal(f.r.finish(next), true);
  assert.equal(f.r.current(next), false);
});
test('received private MP4 remains owned after completion; close pauses before revocation exactly once', async () => {
  const f = fixture(),
    t = f.r.begin()!,
    data = new Uint8Array([1, 2, 3]).buffer;
  assert.equal(f.r.preview(t, data), 'blob:1');
  f.r.finish(t);
  assert.equal(f.blobs[0].type, 'video/mp4');
  assert.deepEqual(new Uint8Array(await f.blobs[0].arrayBuffer()), new Uint8Array(data));
  f.r.clear();
  f.r.clear();
  assert.deepEqual(f.events, ['pause', 'create', 'pause', 'revoke blob:1', 'pause']);
});
test('new explicit preview pauses and revokes the previous player before creating its replacement', () => {
  const f = fixture(),
    a = f.r.begin()!;
  f.r.preview(a, new ArrayBuffer(4));
  f.r.finish(a);
  const b = f.r.begin()!;
  f.r.preview(b, new ArrayBuffer(5));
  assert.deepEqual(f.events, ['pause', 'create', 'pause', 'revoke blob:1', 'create']);
  f.r.clear();
  assert.equal(b.signal.aborted, true);
  assert.equal(f.events.at(-1), 'revoke blob:2');
});
test('render-time actor/brand/key/busy invalidation blocks late bytes before effect cleanup and never starts a duplicate read', () => {
  const f = fixture(),
    a = f.r.begin()!;
  assert.equal(f.r.begin(), null);
  f.block();
  assert.equal(f.r.current(a), false);
  assert.equal(f.r.preview(a, new ArrayBuffer(4)), null);
  assert.equal(f.r.finish(a), false);
  assert.equal(f.r.begin(), null);
  assert.equal(f.blobs.length, 0);
  f.r.clear();
});
