// 카드 편집 확장(비율·글꼴·레이어·카드 수·템플릿 검색)의 동작을 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDraft,
  outline,
  sampleBrief,
  ideasFor,
  CARD_RATIOS,
  cardHeight,
  CARD_FONTS,
  CARD_TEXT_LIMITS,
  type Draft,
  type Layer,
} from '@/features/card-editor/utils/model';
import { artwork } from '@/features/card-editor/services/artwork';
import {
  groupLayers,
  ungroupLayers,
  moveLayerBy,
  reorderLayer,
  addLayer,
  applyCardFont,
} from '@/features/card-editor/utils/layers';
import { generateCards } from '@/features/card-editor/services/content-generation';
import { templateMatches } from '../utils/template-search';

const base = (): Draft =>
  validateDraft(
    outline(
      { ...sampleBrief, material: '첫 문단입니다.\n둘째 문단입니다.\n셋째 문단입니다.' },
      ideasFor(sampleBrief)[0]
    )
  );
const text = (over: Partial<Layer> = {}): Layer => ({
  id: 't1',
  type: 'text',
  x: 100,
  y: 300,
  w: 800,
  h: 200,
  z: 0,
  text: '평일 점심 4,500원',
  fontSize: 56,
  color: '#193b32',
  weight: 700,
  align: 'left',
  ...over,
});

test('카드 비율 다섯 가지와 높이, 새 비율도 저장·렌더된다 (F017)', () => {
  assert.deepEqual(Object.keys(CARD_RATIOS), ['4:5', '1:1', '9:16', '3:4', '16:9']);
  assert.equal(cardHeight('3:4'), 1440);
  assert.equal(cardHeight('16:9'), 608);
  for (const ratio of Object.keys(CARD_RATIOS)) {
    const d = validateDraft({
      ...base(),
      design: { ratio, template: 'editorial', font: 'sans', textScale: 1 },
    });
    assert.match(
      artwork(d.slides[1], d, 1).svg,
      new RegExp(`height="${cardHeight(ratio as keyof typeof CARD_RATIOS)}"`)
    );
  }
  assert.throws(
    () =>
      validateDraft({
        ...base(),
        design: { ratio: '2:1', template: 'editorial', font: 'sans', textScale: 1 },
      }),
    /디자인/
  );
});

test('카드를 영어로 쓸 수 있고 생성에 언어가 전달된다 (F017)', async () => {
  const d = validateDraft({
    ...base(),
    design: { ratio: '4:5', template: 'editorial', font: 'sans', textScale: 1, lang: 'en' },
  });
  assert.equal(d.design!.lang, 'en');
  let prompt = '';
  await generateCards(d, '', undefined, '', async p => {
    prompt = p;
    return JSON.stringify({
      slides: d.slides.map(() => ({ headline: 'Title', body: 'Body' })),
      caption: 'Caption',
    });
  }).catch(() => {});
  assert.match(prompt, /English|영어/);
  assert.throws(
    () =>
      validateDraft({
        ...base(),
        design: { ratio: '4:5', template: 'editorial', font: 'sans', textScale: 1, lang: 'fr' },
      }),
    /디자인/
  );
});

test('번들 한글 글꼴(과 옛 sans/serif)만 받고 SVG가 그 이름을 쓴다 (D04, F030)', () => {
  assert.deepEqual(
    CARD_FONTS.map(f => f.id),
    ['sans', 'serif', 'pretendard', 'noto-sans-kr']
  );
  const d = validateDraft({
    ...base(),
    design: { ratio: '4:5', template: 'editorial', font: 'pretendard', textScale: 1 },
  });
  assert.match(artwork(d.slides[0], d, 0).svg, /font-family="Pretendard,/);
  assert.throws(
    () =>
      validateDraft({
        ...base(),
        design: { ratio: '4:5', template: 'editorial', font: 'comic-sans', textScale: 1 },
      }),
    /디자인/
  );
});

test('글꼴은 이 카드에만 또는 모든 카드에 적용된다 (D120)', () => {
  const one = applyCardFont(base(), 'noto-sans-kr', { card: 1 });
  assert.equal(one.slides[1].style?.font, 'noto-sans-kr');
  assert.equal(one.slides[0].style?.font, undefined);
  assert.match(artwork(one.slides[1], one, 1).svg, /font-family="Noto Sans KR,/);
  const all = applyCardFont(one, 'pretendard', { all: true });
  assert.equal(all.design!.font, 'pretendard');
  assert(all.slides.every(s => s.style?.font === undefined));
  assert.deepEqual(validateDraft(all), all);
});

test('글자 요소가 자기 글꼴·자간·줄간격·굵기·기울임·밑줄을 유지한다 (F030–F032)', () => {
  const d = base();
  d.slides[1].layers = [
    text({
      font: 'noto-sans-kr',
      letterSpacing: 2,
      lineHeight: 1.6,
      emphasis: '4,500원',
      emphasisColor: '#d24b2a',
      italic: true,
      underline: true,
    }),
  ];
  const v = validateDraft(d);
  assert.deepEqual(v.slides[1].layers![0], d.slides[1].layers[0]);
  const svg = artwork(v.slides[1], v, 1).svg;
  assert.match(svg, /data-layer-id="t1"[^>]*font-family="Noto Sans KR,/);
  assert.match(svg, /letter-spacing="2"/);
  assert.match(svg, /font-style="italic"/);
  assert.match(svg, /text-decoration="underline"/);
  assert.match(svg, /<tspan fill="#d24b2a"[^>]*>4,500원<\/tspan>/);
  for (const bad of [
    { letterSpacing: 99 },
    { lineHeight: 9 },
    { emphasisColor: 'red' },
    { font: 'arial' },
  ]) {
    const x = base();
    x.slides[1].layers = [text(bad as Partial<Layer>)];
    assert.throws(() => validateDraft(x), Error, JSON.stringify(bad));
  }
});

test('도형은 사각형·타원·선이 될 수 있다 (F028)', () => {
  let s = base().slides[1];
  s = addLayer(s, 'shape', { shape: 'ellipse' });
  s = addLayer(s, 'shape', { shape: 'line' });
  const d = { ...base() };
  d.slides[1] = s;
  const svg = artwork(s, validateDraft(d), 1).svg;
  assert.match(svg, /<ellipse /);
  assert.match(svg, /<line /);
});

test('레이어를 묶고 함께 옮기고 풀고 끌어서 순서를 바꿀 수 있다 (F029)', () => {
  let s = base().slides[1];
  s = addLayer(s, 'text');
  s = addLayer(s, 'shape');
  s = addLayer(s, 'text');
  const [a, b, c] = s.layers!.map(l => l.id);
  s = groupLayers(s, [a, b]);
  const g = s.layers!.find(l => l.id === a)!.groupId;
  assert(g);
  assert.equal(s.layers!.find(l => l.id === b)!.groupId, g);
  const before = s.layers!.map(l => [l.x, l.y]);
  s = moveLayerBy(s, a, 30, -10);
  assert.deepEqual(
    s.layers!.map(l => [l.x, l.y]),
    before.map(([x, y], i) => (i < 2 ? [x + 30, y - 10] : [x, y])),
    '그룹 전체가 움직이고 나머지는 그대로다'
  );
  s = ungroupLayers(s, a);
  assert(s.layers!.every(l => l.groupId === undefined));
  s = reorderLayer(s, c, 0);
  assert.equal([...s.layers!].sort((p, q) => p.z - q.z)[0].id, c, 'dragged to the back');
  assert.throws(() => groupLayers(s, [a]), /두 개 이상/);
});

test('카드 SVG가 제목·본문 위치를 표시해 누르면 입력칸으로 갈 수 있다 (D63)', () => {
  const d = base(),
    a = artwork(d.slides[1], d, 1);
  assert(a.regions.headline.h > 0 && a.regions.body.h > 0);
  assert(a.regions.body.y > a.regions.headline.y);
});

test('카드 글자수 한도는 30자·150자에서 경고한다 (D64, D119)', () => {
  assert.deepEqual(CARD_TEXT_LIMITS, { headline: 30, body: 150, caption: 2200 });
});

test('정한 카드 수에 맞춰 자료를 합치되 글자를 빠뜨리지 않는다 (F020)', () => {
  const brief = { ...sampleBrief, material: '하나. 둘. 셋. 넷. 다섯. 여섯.' };
  const auto = outline(brief, ideasFor(brief)[0]);
  assert.equal(auto.slides.length, 8);
  const four = outline(brief, ideasFor(brief)[0], { cards: 4 });
  assert.equal(four.slides.length, 4);
  assert.equal(
    four.slides
      .slice(1, -1)
      .map(s => s.body)
      .join(' ')
      .replace(/\s+/g, ''),
    '하나.둘.셋.넷.다섯.여섯.'
  );
  assert.throws(() => outline(brief, ideasFor(brief)[0], { cards: 13 }), /2~12/);
});

test('템플릿을 이름·비율·디자인·글꼴 낱말로 찾는다 (F021)', () => {
  const t = {
    name: '카페 메뉴 소개',
    design: { ratio: '4:5', template: 'bold' as const, font: 'pretendard' },
  };
  assert.equal(templateMatches(t, ''), true);
  assert.equal(templateMatches(t, '카페 4:5'), true);
  assert.equal(templateMatches(t, '볼드 프리텐다드'), true);
  assert.equal(templateMatches(t, '명조'), false);
});

test('브랜드 글꼴·바탕색·글자색이 새 카드 기본값이 되고, 목록 밖 글꼴은 서버가 거부한다 (D04)', async () => {
  const { validateClient } = await import('@/features/brands/services/clients');
  const {
    brandDesign,
    validateDraft: vd,
    fontFamily,
  } = await import('@/features/card-editor/utils/model');
  const { artwork } = await import('@/features/card-editor/services/artwork');
  const base = {
    name: '합성',
    audience: '',
    goal: '',
    voice: '',
    visualRules: '',
    pillars: '',
    avoid: '',
    accent: '#205b4a',
  };
  assert.throws(() => validateClient({ ...base, font: 'comic-sans' }), /한글 글꼴/);
  assert.throws(() => validateClient({ ...base, font: 'sans' }), /한글 글꼴/);
  assert.throws(() => validateClient({ ...base, background: 'red' }), /바탕색/);
  const c = validateClient({
    ...base,
    font: 'noto-sans-kr',
    background: '#fff8e7',
    textColor: '#222222',
  });
  const design = brandDesign(c);
  assert.equal(design.font, 'noto-sans-kr');
  const d = vd({
    brief: {
      brand: '합성',
      audience: '',
      goal: '',
      material: '합성 자료 문장입니다.',
      sourceUrl: '',
      accent: '#205b4a',
    },
    idea: '',
    caption: '',
    design: { ...design, template: 'editorial' },
    slides: [
      { id: 'a', headline: '표지', body: '' },
      { id: 'b', headline: '본문 카드', body: '본문' },
    ],
  });
  const svg = artwork(d.slides[1], d, 1).svg;
  assert.ok(
    svg.includes(`font-family="${fontFamily('noto-sans-kr')}"`) ||
      svg.includes(fontFamily('noto-sans-kr'))
  );
  assert.ok(svg.includes('fill="#fff8e7"'));
  assert.ok(svg.includes('fill="#222222"'));
  assert.throws(() => vd({ ...d, design: { ...d.design, background: 'nope' } }), /디자인 설정/);
});
