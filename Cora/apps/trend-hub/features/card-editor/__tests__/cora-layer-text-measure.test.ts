import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyseLayerTextBounds,
  rotatedBounds,
  measureLayerText,
  transformedTextBounds,
} from '@/features/card-editor/utils/layer-text-measure';
import type { Layer } from '@/features/card-editor/utils/model';
const text: Layer = {
  id: 't',
  type: 'text',
  x: 100,
  y: 100,
  w: 100,
  h: 50,
  z: 20,
  text: '한글 gj',
  fontSize: 20,
  color: '#ffffff',
};
const canvas = { x: 0, y: 0, width: 1080, height: 1350 };
test('measured widths and descenders flag overflow even with an in-box baseline', () => {
  const measured = { x: 100, y: 110, width: 101, height: 41 },
    before = JSON.stringify(text);
  const r = analyseLayerTextBounds(text, measured, canvas, [text]);
  assert.equal(r.boxOverflow, true);
  assert.equal(r.canvasOverflow, false);
  assert.equal(JSON.stringify(text), before);
  assert.equal(
    analyseLayerTextBounds(text, { x: 100, y: 110, width: 100, height: 40 }, canvas, [])
      .boxOverflow,
    false
  );
});
test('rotation uses the box centre and catches canvas overflow across three canvas ratios', () => {
  const l = { ...text, x: 0, y: 0, w: 100, h: 50, rotation: 90 },
    b = rotatedBounds({ x: 0, y: 0, width: 100, height: 50 }, l);
  assert.ok(Math.abs(b.x - 25) < 1e-8);
  assert.ok(Math.abs(b.y + 25) < 1e-8);
  assert.ok(Math.abs(b.width - 50) < 1e-8);
  for (const height of [1080, 1350, 1920])
    assert.equal(
      analyseLayerTextBounds(l, { x: 0, y: 0, width: 100, height: 50 }, { ...canvas, height }, [])
        .canvasOverflow,
      true
    );
});
test('actual SVG transform matrix takes precedence over unrounded configuration', () => {
  const b = { x: 10, y: 10, width: 20, height: 30 },
    m = { a: 0, b: 1, c: -1, d: 0, e: 30, f: 0 };
  const rendered = transformedTextBounds(b, m);
  assert.deepEqual(rendered, { x: -10, y: 10, width: 30, height: 20 });
  const r = analyseLayerTextBounds({ ...text, rotation: 0 }, b, canvas, [], rendered);
  assert.equal(r.canvasOverflow, true);
  assert.deepEqual(r.rotated, rendered);
});
test('overlap is conservative area reference, excludes self/hidden/transparent and edge touching', () => {
  const shape: Layer = {
    id: 'photo',
    type: 'image',
    x: 110,
    y: 110,
    w: 50,
    h: 50,
    z: 1,
    src: 'data:image/png;base64,fixture',
  };
  const rows = [
    text,
    shape,
    { ...shape, id: 'hidden', hidden: true },
    { ...shape, id: 'transparent', opacity: 0 },
    { ...shape, id: 'touch', x: 200 },
  ];
  const before = JSON.stringify(rows),
    r = analyseLayerTextBounds(text, { x: 100, y: 100, width: 100, height: 50 }, canvas, rows);
  assert.deepEqual(r.overlapIds, ['photo']);
  assert.equal(JSON.stringify(rows), before);
});
test('invisible and empty text cannot claim visible overflow or overlap', () => {
  for (const l of [
    { ...text, hidden: true },
    { ...text, opacity: 0 },
    { ...text, text: '' },
  ]) {
    const r = analyseLayerTextBounds(l, { x: -100, y: -100, width: 2000, height: 2000 }, canvas, [
      { ...text, id: 'other' },
    ]);
    assert.equal(r.visible, false);
    assert.equal(r.boxOverflow, false);
    assert.equal(r.canvasOverflow, false);
    assert.deepEqual(r.overlapIds, []);
  }
});
test('invalid measurement or wrong layer refuses successful bounds', () => {
  assert.throws(() =>
    analyseLayerTextBounds(text, { x: NaN, y: 0, width: 1, height: 1 }, canvas, [])
  );
  assert.throws(() =>
    analyseLayerTextBounds(text, { x: 0, y: 0, width: -1, height: 1 }, canvas, [])
  );
  assert.throws(() =>
    analyseLayerTextBounds(
      { ...text, type: 'shape' },
      { x: 0, y: 0, width: 1, height: 1 },
      canvas,
      []
    )
  );
});
test('aborted or stale inspection returns without parsing SVG or creating browser resources', async () => {
  const c = new AbortController();
  c.abort();
  assert.equal(await measureLayerText('<invalid>', text, [], c.signal, () => true), null);
  assert.equal(
    await measureLayerText('<invalid>', text, [], new AbortController().signal, () => false),
    null
  );
});
