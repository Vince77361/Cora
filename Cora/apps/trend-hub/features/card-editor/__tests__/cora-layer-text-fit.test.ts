import { test } from 'node:test';
import assert from 'node:assert/strict';
import { artwork } from '@/features/card-editor/services/artwork';
import { type Layer, type Slide } from '@/features/card-editor/utils/model';
import { fitLayerText, layerTextLayout } from '@/features/card-editor/utils/layer-text-fit';
import { oldDraft } from './cora-editor-fixtures';
import { CoraStore } from '@/lib/db/store';
import { restoreRevision } from '@/features/card-editor/utils/revisions';

const text = (patch: Partial<Layer> = {}): Layer => ({
  id: 'text',
  type: 'text',
  x: 200,
  y: 500,
  w: 240,
  h: 100,
  z: 1,
  text: '한글 줄맞춤\n두 번째 줄',
  fontSize: 56,
  color: '#ffffff',
  weight: 700,
  align: 'center',
  opacity: 0.5,
  rotation: 15,
  ...patch,
});
const slide = (layer: Layer): Slide => ({
  id: 's',
  headline: '원래 제목',
  body: '원래 본문',
  layers: [
    layer,
    {
      id: 'shape',
      type: 'shape',
      x: 100,
      y: 400,
      w: 600,
      h: 300,
      z: 0,
      fill: '#205b4a',
      radius: 24,
    },
  ],
});

test('long mixed text overflows its box; layout follows actual SVG wrapping and baselines', () => {
  const layer = text({ rotation: 0 }),
    s = slide(layer),
    d = oldDraft();
  d.slides[0] = s;
  const before = layerTextLayout(layer);
  assert.equal(before.fits, false);
  const svg = artwork(s, d, 0).svg;
  for (const [i, row] of before.rows.entries())
    assert.ok(
      svg.includes(
        `y="${Math.round((layer.y + layer.fontSize! + i * layer.fontSize! * 1.3) * 100) / 100}" text-anchor="middle" fill="#ffffff"`
      ),
      row
    );
  assert.ok(before.baselineExtent > layer.h);
});
test('explicit fit shrinks and preserves all text/media/styling and the input object', () => {
  const s = slide(text()),
    original = JSON.stringify(s);
  Object.freeze(s.layers![0]);
  Object.freeze(s.layers);
  Object.freeze(s);
  const out = fitLayerText(s, 'text');
  assert.notEqual(out, s);
  assert.equal(JSON.stringify(s), original);
  const fitted = out.layers![0];
  assert.ok(fitted.fontSize! < s.layers![0].fontSize!);
  assert.equal(layerTextLayout(fitted).fits, true);
  assert.deepEqual({ ...fitted, fontSize: s.layers![0].fontSize, z: s.layers![0].z }, s.layers![0]);
  assert.deepEqual(out.layers![1], s.layers![1]);
  assert.equal(layerTextLayout({ ...fitted, fontSize: fitted.fontSize! + 1 }).fits, false);
});
test('fitting and empty text preserve original object and never enlarge the font', () => {
  for (const l of [text({ w: 800, h: 200 }), text({ text: '', h: 1 })]) {
    const s = slide(l);
    assert.equal(fitLayerText(s, 'text'), s);
  }
});
test('locked, wrong-kind, missing and malformed layers cannot be fitted', () => {
  assert.throws(() => fitLayerText(slide(text({ locked: true })), 'text'), /잠긴/);
  assert.throws(() => fitLayerText(slide(text()), 'shape'), /텍스트/);
  assert.throws(() => fitLayerText(slide(text()), 'absent'), /찾을/);
  assert.throws(() => layerTextLayout(text({ w: 0 })));
});
test('minimum font limit refuses impossible fit without cutting copy or partially editing', () => {
  const s = slide(text({ text: '가'.repeat(300), w: 1, h: 1 })),
    original = JSON.stringify(s);
  assert.throws(() => fitLayerText(s, 'text'), /최소 글자/);
  assert.equal(JSON.stringify(s), original);
});
test('hidden text stays hidden and fractional font sizes retain the minimum boundary', () => {
  const s = slide(text({ hidden: true, fontSize: 56.5 })),
    out = fitLayerText(s, 'text');
  assert.equal(out.layers![0].hidden, true);
  assert.ok(out.layers![0].fontSize! >= 8);
  assert.equal(layerTextLayout(out.layers![0]).fits, true);
  const min = slide(text({ fontSize: 8.5, w: 10, h: 8, text: '가' }));
  assert.equal(fitLayerText(min, 'text').layers![0].fontSize, 8);
});
test('sparse z order and exact rendered rows persist through explicit save and stale CAS refusal', () => {
  const store = new CoraStore(':memory:');
  try {
    const actor = store.signup('fit@example.test', 'pw-fitting-text');
    const first = slide(text({ z: 70 }));
    first.layers![1].z = 10;
    const draft = oldDraft({}, [first, { id: 'other', headline: '다른 카드', body: '원문 보존' }]);
    const v1 = store.save(actor.id, draft)!;
    const edited = fitLayerText(v1.slides[0], 'text');
    assert.deepEqual(
      edited.layers!.map(l => l.z),
      [70, 10]
    );
    assert.equal(store.get(actor.id, v1.id)!.version, 1, 'helper does not save');
    const v2 = store.save(actor.id, { ...draft, slides: [edited, draft.slides[1]] }, v1.id, 1)!;
    const reopened = store.get(actor.id, v1.id)!;
    assert.equal(reopened.version, 2);
    assert.deepEqual(reopened.slides, v2.slides);
    assert.equal(
      restoreRevision(store, actor.id, v1.id, 1, 2).draft.slides[0].layers![0].fontSize,
      56
    );
    assert.throws(() => store.save(actor.id, draft, v1.id, 1), /CONFLICT/);
    assert.deepEqual(store.get(actor.id, v1.id)!.slides, reopened.slides);
    for (const ratio of ['1:1', '4:5', '9:16'] as const) {
      const renderDraft = {
        ...reopened,
        design: { ratio, template: 'editorial' as const, font: 'sans' as const, textScale: 1 },
      };
      const svg = artwork(reopened.slides[0], renderDraft, 0).svg;
      const l = reopened.slides[0].layers![0];
      const layout = layerTextLayout(l);
      assert.equal(layout.fits, true);
      assert.ok(svg.includes(`font-size="${l.fontSize}"`));
      assert.ok(svg.includes('한글'));
    }
  } finally {
    store.close();
  }
});
