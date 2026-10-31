import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Draft, Layer } from '@/features/card-editor/utils/model';
import { sampleBrief } from '@/features/card-editor/utils/model';
import { measureDraftText } from '@/features/card-editor/utils/draft-text-measure';
import { analyseLayerTextBounds } from '@/features/card-editor/utils/layer-text-measure';
const text = (id: string, extra: Partial<Layer> = {}): Layer => ({
  id,
  type: 'text',
  x: 10,
  y: 10,
  w: 100,
  h: 50,
  z: 1,
  text: '한글 gj',
  fontSize: 20,
  color: '#ffffff',
  ...extra,
});
const base = (layers: Layer[] = [text('a')]): Draft => ({
  brief: { ...sampleBrief },
  idea: '사람 기획',
  caption: '원문 캡션',
  origin: 'source-outline',
  postedUrl: '',
  slides: [
    { id: 'z-card', headline: '표지', body: '원문', layers },
    { id: 'a-card', headline: '둘째', body: '다른 원문', layers: [text('b')] },
  ],
});
const signal = () => new AbortController().signal;
const render = (s: Draft['slides'][number], d: Draft, i: number) =>
  JSON.stringify({ s, ratio: d.design?.ratio, i });
const measured: Parameters<typeof measureDraftText>[4] = async (
  _svg,
  l,
  layers,
  _signal,
  current
) =>
  current()
    ? analyseLayerTextBounds(
        l,
        { x: l.x, y: l.y, width: 101, height: 51 },
        { x: 0, y: 0, width: 1080, height: 1350 },
        layers
      )
    : null;
function gate<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
}

test('all cards use stored order and stable stacking numbers across three ratios; original input is exact', async () => {
  for (const ratio of ['1:1', '4:5', '9:16'] as const) {
    const d = base([
      text('front', { z: 9 }),
      { id: 'shape', type: 'shape', x: 10, y: 10, w: 10, h: 10, z: 0, fill: '#fff' },
      text('tie-first', { z: 2, locked: true }),
      text('tie-second', { z: 2 }),
    ]);
    d.design = { ratio, template: 'minimal', font: 'sans', textScale: 1 };
    d.slides.push({ id: 'empty', headline: '기본', body: '문안' });
    const before = JSON.stringify(d),
      calls: string[] = [],
      renders: number[] = [];
    const out = await measureDraftText(
      d,
      (s, c, i) => {
        renders.push(i);
        assert.equal(c.design?.ratio, ratio);
        return render(s, c, i);
      },
      signal(),
      () => true,
      async (...args) => {
        calls.push(args[1].id);
        return measured!(...args);
      }
    );
    assert.equal(out?.scope, 'custom-text-svg-bounds');
    assert.deepEqual(
      out?.cards.map(c => [c.index, c.slideId]),
      [
        [0, 'z-card'],
        [1, 'a-card'],
        [2, 'empty'],
      ]
    );
    assert.deepEqual(
      out?.cards[0].texts.map(t => [t.layerId, t.layerIndex, t.locked]),
      [
        ['tie-first', 2, true],
        ['tie-second', 3, false],
        ['front', 4, false],
      ]
    );
    assert.deepEqual(calls, ['tie-first', 'tie-second', 'front', 'b']);
    assert.deepEqual(renders, [0, 1]);
    assert.deepEqual(out?.cards[2].texts, []);
    assert.equal(JSON.stringify(d), before);
  }
});
test('hidden, transparent and empty text remain unmeasured rows and cannot warn as overlap targets; locked text is measured', async () => {
  const d = base([
    text('hidden', { hidden: true }),
    text('transparent', { opacity: 0 }),
    text('empty', { text: '' }),
    text('locked', { locked: true }),
  ]);
  d.slides[1].layers = [];
  const calls: string[] = [],
    out = await measureDraftText(
      d,
      render,
      signal(),
      () => true,
      async (...args) => {
        calls.push(args[1].id);
        assert.deepEqual(
          args[2].map(l => l.id),
          ['locked']
        );
        return measured!(...args);
      }
    );
  assert.deepEqual(calls, ['locked']);
  assert.deepEqual(
    out?.cards[0].texts.map(t => [t.layerId, t.visible, t.measurement?.boxOverflow ?? null]),
    [
      ['hidden', false, null],
      ['transparent', false, null],
      ['empty', false, null],
      ['locked', true, true],
    ]
  );
});
test('draft without visible text never renders SVG or enters browser measurement', async () => {
  const d = base([text('hidden', { hidden: true })]);
  delete d.slides[1].layers;
  const out = await measureDraftText(
    d,
    () => {
      throw Error('render forbidden');
    },
    signal(),
    () => true,
    async () => {
      throw Error('measure forbidden');
    }
  );
  assert.equal(out?.cards.length, 2);
  assert.equal(out?.cards[0].texts[0].measurement, null);
});
test('already aborted or stale inspection never renders or measures', async () => {
  const c = new AbortController();
  c.abort();
  const no = () => {
    throw Error('unexpected');
  };
  assert.equal(await measureDraftText(base(), no, c.signal, () => true), null);
  assert.equal(await measureDraftText(base(), no, signal(), () => false), null);
});
test('full input changes during an await discard results, including another card and non-rendered caption', async () => {
  for (const edit of [
    (d: Draft) => {
      d.caption = '새 캡션';
    },
    (d: Draft) => {
      d.slides[1].body = '둘째 수정';
    },
    (d: Draft) => {
      d.brief.goal = '새 목적';
    },
  ]) {
    const d = base(),
      g = gate<Awaited<ReturnType<NonNullable<typeof measured>>>>();
    let calls = 0;
    const pending = measureDraftText(
      d,
      render,
      signal(),
      () => true,
      async () => {
        calls++;
        return g.promise;
      }
    );
    edit(d);
    g.resolve(await measured!('', d.slides[0].layers![0], [], signal(), () => true));
    assert.equal(await pending, null);
    assert.equal(calls, 1);
  }
});
test('caller generation prevents automatic result revival after edit then undo', async () => {
  const d = base(),
    before = JSON.stringify(d),
    g = gate<Awaited<ReturnType<NonNullable<typeof measured>>>>();
  let generation = 1;
  const started = generation;
  const pending = measureDraftText(
    d,
    render,
    signal(),
    () => generation === started,
    () => g.promise
  );
  d.caption = '수정';
  generation++;
  d.caption = '원문 캡션';
  generation++;
  assert.equal(JSON.stringify(d), before);
  g.resolve(await measured!('', d.slides[0].layers![0], [], signal(), () => true));
  assert.equal(await pending, null);
});
test('abort after measurement starts discards late success and suppresses late errors', async () => {
  for (const fail of [false, true]) {
    const c = new AbortController(),
      g = gate<Awaited<ReturnType<NonNullable<typeof measured>>>>(),
      d = base();
    const pending = measureDraftText(
      d,
      render,
      c.signal,
      () => true,
      () => g.promise
    );
    c.abort();
    if (fail) g.reject(Error('late error'));
    else g.resolve(await measured!('', d.slides[0].layers![0], [], signal(), () => true));
    assert.equal(await pending, null);
  }
});
test('stale context suppresses late error while current errors propagate without a partial report', async () => {
  const g = gate<Awaited<ReturnType<NonNullable<typeof measured>>>>();
  let live = true;
  const pending = measureDraftText(
    base(),
    render,
    signal(),
    () => live,
    () => g.promise
  );
  live = false;
  g.reject(Error('old error'));
  assert.equal(await pending, null);
  let calls = 0;
  await assert.rejects(
    measureDraftText(
      base(),
      render,
      signal(),
      () => true,
      async (...args) => {
        if (++calls === 2) throw Error('second card failed');
        return measured!(...args);
      }
    ),
    /second card failed/
  );
  assert.equal(calls, 2);
});
test('a missing measurement returns no partial cards and never proceeds to a later card', async () => {
  let calls = 0;
  assert.equal(
    await measureDraftText(
      base(),
      render,
      signal(),
      () => true,
      async () => {
        calls++;
        return null;
      }
    ),
    null
  );
  assert.equal(calls, 1);
});
test('render or measurer mutation of the captured input discards output and leaves original exact', async () => {
  for (const mode of ['render', 'measure']) {
    const d = base(),
      before = JSON.stringify(d);
    let calls = 0;
    const out = await measureDraftText(
      d,
      (s, c, i) => {
        if (mode === 'render') s.body = 'unexpected';
        return render(s, c, i);
      },
      signal(),
      () => true,
      async (...args) => {
        calls++;
        if (mode === 'measure') args[1].text = 'unexpected';
        return measured!(...args);
      }
    );
    assert.equal(out, null);
    assert.equal(JSON.stringify(d), before);
    assert.equal(calls, mode === 'render' ? 0 : 1);
  }
});
