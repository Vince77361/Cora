import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDraft,
  validateStyle,
  outline,
  ideasFor,
  sampleBrief,
} from '@/features/card-editor/utils/model';
import { artwork } from '@/features/card-editor/services/artwork';
const base = () => outline(sampleBrief, ideasFor(sampleBrief)[0]);
const img =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
test('Card style: valid settings survive validation; invalid values are refused; old projects without style stay valid', () => {
  const d = base();
  d.slides[1].style = {
    align: 'center',
    emphasis: ' 책 모임 ',
    letterSpacing: 2,
    lineHeight: 1.75,
    imageFit: 'contain',
    imagePosition: 'top',
    imageBrightness: 1.2,
  };
  const v = validateDraft(d);
  assert.deepEqual(v.slides[1].style, {
    align: 'center',
    emphasis: '책 모임',
    letterSpacing: 2,
    lineHeight: 1.75,
    imageFit: 'contain',
    imagePosition: 'top',
    imageBrightness: 1.2,
  });
  assert.equal(validateDraft(base()).slides[1].style, undefined);
  for (const bad of [
    { align: 'justify' },
    { letterSpacing: 1.5 },
    { letterSpacing: 20 },
    { lineHeight: 3 },
    { imageFit: 'stretch' },
    { imagePosition: 'left' },
    { imageBrightness: 3 },
    { emphasis: 'x'.repeat(41) },
    [] as unknown,
    'x' as unknown,
  ])
    assert.throws(() => validateStyle(bad), /설정|단어/, JSON.stringify(bad));
  assert.deepEqual(validateStyle({ emphasis: '   ' }), {});
});
test('Card style: renderer applies alignment, spacing, emphasis and photo settings in the exported SVG', () => {
  const d = base();
  const plain = artwork(d.slides[1], d, 1).svg;
  assert.match(plain, /x="88"[^>]*text-anchor="start"/);
  assert.ok(!plain.includes('<tspan'));
  d.slides[1] = {
    ...d.slides[1],
    body: '목요일 저녁 책 모임에 오세요',
    image: img,
    style: {
      align: 'right',
      emphasis: '책 모임',
      letterSpacing: 4,
      lineHeight: 2,
      imageFit: 'contain',
      imageBrightness: 0.8,
    },
  };
  const svg = artwork(d.slides[1], d, 1).svg;
  assert.match(svg, /x="992"[^>]*text-anchor="end"/);
  assert.match(svg, /letter-spacing="4"/);
  assert.match(svg, /<tspan fill="[^"]+" font-weight="800">책 모임<\/tspan>/);
  assert.match(svg, /preserveAspectRatio="xMidYMid meet"/);
  assert.match(svg, /feFuncR type="linear" slope="0.8"/);
  assert.match(svg, /filter="url\(#bright\)"/);
  d.slides[1].style = { imagePosition: 'bottom' };
  assert.match(artwork(d.slides[1], d, 1).svg, /preserveAspectRatio="xMidYMax slice"/);
  d.slides[1].style = { emphasis: '<script>' };
  d.slides[1].body = 'a <script> b';
  const esc = artwork(d.slides[1], d, 1).svg;
  assert.ok(!esc.includes('<script>'));
  assert.match(esc, /&lt;script&gt;/);
});
test('Card style: wider letter spacing and taller line height wrap and shrink text instead of overflowing silently', () => {
  const d = base();
  d.slides[1].body = '가'.repeat(120);
  const a = artwork(d.slides[1], d, 1).svg.match(/<text [^>]*font-weight="400"/g)!.length;
  d.slides[1].style = { letterSpacing: 8, lineHeight: 2 };
  const b = artwork(d.slides[1], d, 1).svg.match(/<text [^>]*font-weight="400"/g)!.length;
  assert.ok(b >= a, `${a} -> ${b}`);
});
