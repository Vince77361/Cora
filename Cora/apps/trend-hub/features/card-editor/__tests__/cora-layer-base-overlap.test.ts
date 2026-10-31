import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyseLayerTextBounds,
  transformedTextBounds,
  type BaseCardRegion,
} from '@/features/card-editor/utils/layer-text-measure';
import type { Layer } from '@/features/card-editor/utils/model';
const layer: Layer = {
  id: 't',
  type: 'text',
  x: 100,
  y: 100,
  w: 100,
  h: 50,
  z: 99,
  text: '한글 gj',
  fontSize: 20,
  color: '#ffffff',
};
const bounds = { x: 100, y: 100, width: 100, height: 50 },
  canvas = { x: 0, y: 0, width: 1080, height: 1350 };
const photo: BaseCardRegion = {
  kind: 'photo',
  bounds: { x: 110, y: 110, width: 904, height: 340 },
};
test('base photo rectangle and actual base text bounds are separate from additional layers without mutation', () => {
  const regions: BaseCardRegion[] = [
    photo,
    { kind: 'text', bounds: { x: 120, y: 130, width: 150, height: 20 } },
    { kind: 'text', bounds: { x: 500, y: 900, width: 400, height: 50 } },
  ];
  const before = JSON.stringify([layer, regions]);
  const r = analyseLayerTextBounds(layer, bounds, canvas, [layer], undefined, regions);
  assert.deepEqual(r.baseOverlapCounts, { photo: 1, text: 1 });
  assert.deepEqual(r.overlapIds, []);
  assert.equal(JSON.stringify([layer, regions]), before);
});
test('edge touching, empty and distant base regions do not count as overlap', () => {
  const regions: BaseCardRegion[] = [
    { kind: 'photo', bounds: { x: 200, y: 100, width: 200, height: 100 } },
    { kind: 'text', bounds: { x: 100, y: 150, width: 100, height: 30 } },
    { kind: 'text', bounds: { x: 100, y: 100, width: 0, height: 40 } },
  ];
  assert.deepEqual(
    analyseLayerTextBounds(layer, bounds, canvas, [], undefined, regions).baseOverlapCounts,
    { photo: 0, text: 0 }
  );
});
test('hidden, transparent and empty selected text never claims base overlap', () => {
  for (const l of [
    { ...layer, hidden: true },
    { ...layer, opacity: 0 },
    { ...layer, text: '' },
  ])
    assert.deepEqual(
      analyseLayerTextBounds(l, bounds, canvas, [], undefined, [photo]).baseOverlapCounts,
      { photo: 0, text: 0 }
    );
});
test('uses rendered rotation coordinates for base collisions across all card ratios', () => {
  const transformed = transformedTextBounds(bounds, { a: 0, b: 1, c: -1, d: 0, e: 1000, f: 0 });
  for (const height of [1080, 1350, 1920]) {
    const r = analyseLayerTextBounds(layer, bounds, { ...canvas, height }, [], transformed, [
      { kind: 'text', bounds: { x: 860, y: 150, width: 10, height: 10 } },
    ]);
    assert.deepEqual(r.baseOverlapCounts, { photo: 0, text: 1 });
  }
});
test('invalid base measurements cannot be shown as a successful no-overlap result', () => {
  for (const invalid of [
    { ...bounds, width: -1 },
    { ...bounds, x: NaN },
    { ...bounds, height: Infinity },
  ])
    assert.throws(
      () =>
        analyseLayerTextBounds(layer, bounds, canvas, [], undefined, [
          { kind: 'photo', bounds: invalid },
        ]),
      /기본 카드/
    );
});
