import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  copyDraftForRatio,
  ratioHeight,
  ratioLayerBounds,
} from '@/features/card-editor/utils/ratio-copy';
import { artwork } from '@/features/card-editor/services/artwork';
import { type Draft, type Layer } from '@/features/card-editor/utils/model';
import { oldDraft, IMG } from './cora-editor-fixtures';
import { CoraStore } from '@/lib/db/store';

const layer = (over: Partial<Layer> = {}): Layer => ({
  id: 'text',
  type: 'text',
  x: 140,
  y: 1550,
  w: 600,
  h: 150,
  z: 70,
  text: '한글 원문\n줄바꿈 😀',
  fontSize: 56,
  color: '#ffffff',
  weight: 700,
  align: 'center',
  rotation: 30,
  ...over,
});
const source = (l = layer()): Draft =>
  oldDraft(
    {
      design: { ratio: '9:16', font: 'serif', template: 'minimal', textScale: 1 },
      workStatus: 'ready',
      postedUrl: 'https://example.test/original',
      reviewNotes: '이전 작업 메모',
    },
    [
      {
        id: 'first',
        headline: '첫 장 원문',
        body: '첫 본문',
        seconds: 3,
        subtitle: '자막 원문',
        image: IMG,
        style: { imageFit: 'contain' },
        layers: [
          l,
          {
            id: 'hidden',
            type: 'logo',
            x: 800,
            y: 1700,
            w: 200,
            h: 150,
            z: 1,
            hidden: true,
            locked: true,
            src: IMG,
          },
        ],
      },
      { id: 'second', headline: '둘째 장', body: '둘째 본문', seconds: 3 },
    ]
  );
const within = (l: Layer, height: number) => {
  const b = ratioLayerBounds(l);
  assert.ok(
    b.x >= -0.001 && b.y >= -0.001 && b.x + b.width <= 1080.001 && b.y + b.height <= height + 0.001,
    JSON.stringify(b)
  );
};

test('all directed aspect copies retain cards, original words, media, timing and sparse order without editing source', () => {
  for (const from of ['1:1', '4:5', '9:16'] as const)
    for (const to of ['1:1', '4:5', '9:16'] as const) {
      if (from === to) continue;
      const d = source();
      d.design!.ratio = from;
      const before = JSON.stringify(d);
      const out = copyDraftForRatio(d, to);
      assert.equal(JSON.stringify(d), before);
      assert.equal(out.design!.ratio, to);
      assert.equal(out.slides.length, 2);
      for (let i = 0; i < 2; i++) {
        const { id: _new, ...copy } = out.slides[i],
          { id: _old, ...old } = d.slides[i];
        void _new;
        void _old;
        assert.notEqual(out.slides[i].id, d.slides[i].id);
        if (i === 0) {
          assert.equal(copy.layers![0].text, old.layers![0].text);
          assert.equal(copy.layers![0].rotation, 30);
          assert.deepEqual(
            copy.layers!.map(l => l.z),
            [70, 1]
          );
          assert.deepEqual(copy.layers![1], old.layers![1]);
          delete copy.layers;
          delete old.layers;
        }
        assert.deepEqual(copy, old);
        assert.equal(artwork(out.slides[i], out, i).overflow, false);
      }
      within(out.slides[0].layers![0], ratioHeight(to));
      assert.equal(out.workStatus, 'draft');
      assert.equal(out.postedUrl, '');
    }
});
test('uniform reduction preserves photo/logo shape and font proportions, including rotated declared rectangles', () => {
  for (const type of ['image', 'logo', 'shape', 'text'] as const) {
    const l = layer({
      type,
      w: 1300,
      h: 400,
      x: -100,
      rotation: 90,
      ...(type === 'shape' ? { fill: '#205b4a', radius: 24 } : { src: IMG }),
    });
    const out = copyDraftForRatio(source(l), '1:1').slides[0].layers![0],
      factor = out.w / l.w;
    within(out, 1080);
    assert.equal(out.h / l.h, factor);
    if (type === 'text') assert.equal(out.fontSize! / l.fontSize!, factor);
    if (type === 'shape') assert.equal(out.radius! / l.radius!, factor);
    if (type === 'image' || type === 'logo') assert.equal(out.src, IMG);
  }
});
test('locked geometry stays fixed or atomically refuses the entire copy when outside the target', () => {
  const l = layer({ locked: true, y: 500, rotation: 0 }),
    d = source(l),
    out = copyDraftForRatio(d, '1:1');
  assert.deepEqual(out.slides[0].layers![0], l);
  const failed = source(layer({ locked: true })),
    before = JSON.stringify(failed);
  assert.throws(() => copyDraftForRatio(failed, '1:1'), /잠긴/);
  assert.equal(JSON.stringify(failed), before);
});
test('minimum font and impossible default body reject without dropping words or partially applying prior cards', () => {
  for (const d of [
    source(layer({ fontSize: 8 })),
    {
      ...source(),
      slides: [
        source().slides[0],
        { id: 'long', headline: '긴 제목'.repeat(10), body: '가'.repeat(500), image: IMG },
      ],
    },
  ]) {
    const before = JSON.stringify(d);
    assert.throws(() => copyDraftForRatio(d, '1:1'), /최소|본문이 넘칩니다/);
    assert.equal(JSON.stringify(d), before);
  }
});
test('same or invalid ratio rejects; legacy default ratio copies with all original cards', () => {
  assert.throws(() => copyDraftForRatio(source(), '9:16'), /다른 비율/);
  assert.throws(() => copyDraftForRatio(source(), '16:9' as '1:1'), /비율/);
  const d = source(layer({ y: 300 }));
  delete d.design;
  const out = copyDraftForRatio(d, '9:16');
  assert.equal(out.design!.ratio, '9:16');
  assert.equal(out.slides.length, 2);
});
test('copy keeps selected client and exact embedded PCM configuration while clearing project provenance', () => {
  const b = Buffer.alloc(44 + 16000);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(16000, 40);
  const d = source();
  d.clientId = '11111111-1111-4111-8111-111111111111';
  d.backgroundAudio = {
    data: 'data:audio/wav;base64,' + b.toString('base64'),
    volume: 0.3,
    fadeOut: 2,
    name: '합성.wav',
    license: '합성 PCM',
  };
  const out = copyDraftForRatio(d, '1:1');
  assert.equal(out.clientId, d.clientId);
  assert.deepEqual(out.backgroundAudio, d.backgroundAudio);
  assert.deepEqual(out.brief, d.brief);
  assert.equal(out.caption, d.caption);
});
test('explicit new-project save and reopen preserve source version, rendered order and independent identities', () => {
  const s = new CoraStore(':memory:');
  try {
    const actor = s.signup('ratio@example.test', 'synthetic-password'),
      original = s.save(actor.id, source())!,
      before = s.get(actor.id, original.id);
    const copy = copyDraftForRatio(original, '1:1');
    assert.equal(s.list(actor.id).length, 1);
    const saved = s.save(actor.id, copy)!;
    assert.notEqual(saved.id, original.id);
    assert.equal(saved.version, 1);
    assert.deepEqual(s.get(actor.id, original.id), before);
    assert.deepEqual(s.get(actor.id, saved.id)!.slides, saved.slides);
    for (let i = 0; i < 2; i++) {
      const svg = artwork(saved.slides[i], saved, i).svg;
      assert.match(svg, /height="1080"/);
      assert.ok(svg.includes(saved.slides[i].headline));
    }
  } finally {
    s.close();
  }
});
