import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeLayerImageUpload } from '@/features/card-editor/utils/layer-image-upload';
import type { Slide } from '@/features/card-editor/utils/model';
import { IMG } from './cora-editor-fixtures';
const slide: Slide = { id: 'one', headline: '원래 제목', body: '현재 문안' };
function deferred() {
  let resolve!: (src: string) => void, reject!: (error: Error) => void;
  const promise = new Promise<string>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
test('current explicit photo and logo keep source bytes and immutable card text', async () => {
  for (const type of ['image', 'logo'] as const) {
    const out = await completeLayerImageUpload(
      slide,
      type,
      async () => IMG,
      () => true
    );
    assert.equal(out?.layers?.[0].type, type);
    assert.equal(out?.layers?.[0].src, IMG);
    assert.equal(out?.headline, slide.headline);
    assert.equal(slide.layers, undefined);
  }
});
test('changed card, edited input, changed client/actor, unmount and newer upload discard delayed completion', async () => {
  for (const reason of ['card', 'edit', 'client', 'actor', 'unmount', 'new-upload']) {
    const d = deferred();
    let current = true;
    const result = completeLayerImageUpload(
      slide,
      'image',
      () => d.promise,
      () => current
    );
    current = false;
    d.resolve(IMG);
    assert.equal(await result, null, reason);
    assert.equal(slide.layers, undefined);
  }
});
test('stale file errors are discarded; current file errors are reported without applying a layer', async () => {
  const d = deferred();
  let current = true;
  const out = completeLayerImageUpload(
    slide,
    'logo',
    () => d.promise,
    () => current
  );
  current = false;
  d.reject(new Error('read failed'));
  assert.equal(await out, null);
  await assert.rejects(
    completeLayerImageUpload(
      slide,
      'logo',
      async () => {
        throw new Error('current failure');
      },
      () => true
    ),
    /current failure/
  );
  assert.equal(slide.layers, undefined);
});
test('already invalid scope avoids reading; current invalid source fails validation', async () => {
  let reads = 0;
  assert.equal(
    await completeLayerImageUpload(
      slide,
      'image',
      async () => {
        reads++;
        return IMG;
      },
      () => false
    ),
    null
  );
  assert.equal(reads, 0);
  await assert.rejects(
    completeLayerImageUpload(
      slide,
      'image',
      async () => 'https://invalid.test/photo',
      () => true
    ),
    /사진/
  );
});
