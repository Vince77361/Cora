import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Layer, Slide } from '@/features/card-editor/utils/model';
import { fitMeasuredLayerText } from '@/features/card-editor/utils/layer-text-measured-fit';
import { analyseLayerTextBounds } from '@/features/card-editor/utils/layer-text-measure';
import { artwork } from '@/features/card-editor/services/artwork';
import { oldDraft } from './cora-editor-fixtures';
import { CoraStore } from '@/lib/db/store';
const text = (patch: Partial<Layer> = {}): Layer => ({
  id: 'text',
  type: 'text',
  x: 200,
  y: 800,
  w: 240,
  h: 60,
  z: 70,
  text: 'WWWWWgj\n한글',
  fontSize: 56,
  color: '#ffffff',
  weight: 700,
  align: 'center',
  opacity: 0.5,
  rotation: 15,
  ...patch,
});
const slide = (l = text()): Slide => ({
  id: 's',
  headline: '제목 보존',
  body: '본문 보존',
  layers: [
    l,
    {
      id: 'shape',
      type: 'shape',
      x: 180,
      y: 800,
      w: 300,
      h: 100,
      z: 10,
      fill: '#eab895',
      radius: 10,
    },
  ],
});
const measured = (l: Layer, overflow: boolean) =>
  analyseLayerTextBounds(
    l,
    { x: l.x, y: l.y, width: overflow ? l.w + 1 : l.w - 1, height: l.h - 1 },
    { x: 0, y: 0, width: 1080, height: 1350 },
    [l]
  );
test('uses measured overflow and tries largest sizes first without changing copy, style or sparse order', async () => {
  const s = slide(),
    original = JSON.stringify(s),
    sizes: number[] = [];
  Object.freeze(s.layers![0]);
  Object.freeze(s.layers);
  Object.freeze(s);
  const out = await fitMeasuredLayerText(
    s,
    'text',
    async (c, l) => {
      sizes.push(l.fontSize!);
      assert.equal(c.body, s.body);
      return measured(l, l.fontSize! > 42);
    },
    () => true
  );
  assert.ok(out);
  assert.equal(out.slide.layers![0].fontSize, 42);
  assert.deepEqual(
    sizes,
    Array.from({ length: 15 }, (_, i) => 56 - i)
  );
  assert.deepEqual({ ...out.slide.layers![0], fontSize: 56 }, s.layers![0]);
  assert.equal(out.slide.layers![1], s.layers![1]);
  assert.equal(JSON.stringify(s), original);
});
test('already measured fit is an identity and never enlarges', async () => {
  const s = slide();
  let calls = 0;
  const out = await fitMeasuredLayerText(
    s,
    'text',
    async (c, l) => {
      calls++;
      return measured(l, false);
    },
    () => true
  );
  assert.equal(out!.slide, s);
  assert.equal(calls, 1);
});
test('minimum failure measures 8 and makes no partial edit, including fractional starting font', async () => {
  const s = slide(text({ fontSize: 9.5 })),
    original = JSON.stringify(s),
    sizes: number[] = [];
  await assert.rejects(
    fitMeasuredLayerText(
      s,
      'text',
      async (c, l) => {
        sizes.push(l.fontSize!);
        return measured(l, true);
      },
      () => true
    ),
    /최소 글자 크기 8/
  );
  assert.deepEqual(sizes, [9.5, 8.5, 8]);
  assert.equal(JSON.stringify(s), original);
});
test('locked, hidden, transparent, empty, invalid and other kinds are refused before measurement', async () => {
  let calls = 0;
  const read = async (c: Slide, l: Layer) => {
    calls++;
    return measured(l, false);
  };
  for (const patch of [
    { locked: true },
    { hidden: true },
    { opacity: 0 },
    { text: '' },
    { w: 0 },
  ] as Partial<Layer>[])
    await assert.rejects(fitMeasuredLayerText(slide(text(patch)), 'text', read, () => true));
  await assert.rejects(fitMeasuredLayerText(slide(), 'shape', read, () => true));
  assert.equal(calls, 0);
});
test('awaited result is discarded when scope changes and no next candidate is measured', async () => {
  let current = true,
    calls = 0,
    release!: (v: ReturnType<typeof measured>) => void;
  const s = slide(),
    pending = fitMeasuredLayerText(
      s,
      'text',
      async (c, l) => {
        calls++;
        return new Promise(resolve => {
          release = resolve;
        });
      },
      () => current
    );
  current = false;
  release(measured(s.layers![0], true));
  assert.equal(await pending, null);
  assert.equal(calls, 1);
  assert.equal(s.layers![0].fontSize, 56);
});
test('late errors and null measurements are discarded, initial stale scope reads nothing', async () => {
  let current = true,
    reject!: (e: Error) => void,
    calls = 0;
  const pending = fitMeasuredLayerText(
    slide(),
    'text',
    async () => {
      calls++;
      return new Promise((_, r) => {
        reject = r;
      });
    },
    () => current
  );
  current = false;
  reject(new Error('late decoder'));
  assert.equal(await pending, null);
  assert.equal(
    await fitMeasuredLayerText(
      slide(),
      'text',
      async () => {
        calls++;
        return null;
      },
      () => false
    ),
    null
  );
  assert.equal(calls, 1);
  assert.equal(
    await fitMeasuredLayerText(
      slide(),
      'text',
      async () => null,
      () => true
    ),
    null
  );
});
test('each candidate uses the unchanged artwork wrapping, font and rotation for all ratios', async () => {
  for (const ratio of ['1:1', '4:5', '9:16'] as const) {
    const s = slide(),
      d = oldDraft();
    d.design = { ratio, font: 'serif', template: 'editorial', textScale: 1 };
    let calls = 0;
    const out = await fitMeasuredLayerText(
      s,
      'text',
      async (c, l) => {
        calls++;
        const svg = artwork(c, d, 0).svg;
        assert.ok(svg.includes('data-layer-id="text"'));
        assert.ok(svg.includes(`font-size="${l.fontSize}"`));
        assert.ok(svg.includes('Georgia'));
        assert.ok(svg.includes('rotate(15'));
        assert.ok(svg.includes('한글'));
        return measured(l, calls === 1);
      },
      () => true
    );
    assert.equal(out!.slide.layers![0].fontSize, 55);
    assert.equal(calls, 2);
  }
});
test('only explicit save persists fitted font, preserving original revision and rejecting stale CAS', async () => {
  const store = new CoraStore(':memory:');
  try {
    const a = store.signup('measured-fit@example.test', 'synthetic-password'),
      d = oldDraft({}, [slide(), { id: 'other', headline: '다른 카드', body: '원문' }]);
    const v1 = store.save(a.id, d)!;
    const out = await fitMeasuredLayerText(
      v1.slides[0],
      'text',
      async (c, l) => measured(l, l.fontSize! > 42),
      () => true
    );
    assert.equal(store.get(a.id, v1.id)!.slides[0].layers![0].fontSize, 56);
    const v2 = store.save(a.id, { ...v1, slides: [out!.slide, v1.slides[1]] }, v1.id, 1)!;
    assert.equal(v2.version, 2);
    assert.equal(store.get(a.id, v1.id)!.slides[0].layers![0].fontSize, 42);
    assert.deepEqual(
      v2.slides[0].layers!.map(l => l.z),
      [70, 10]
    );
    assert.throws(() => store.save(a.id, d, v1.id, 1), /CONFLICT/);
    assert.equal(store.get(a.id, v1.id)!.version, 2);
  } finally {
    store.close();
  }
});
