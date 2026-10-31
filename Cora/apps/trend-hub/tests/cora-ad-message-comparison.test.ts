import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareDraftMessages,
  inspectAdMessages,
  MESSAGE_COMPARISON_LIMIT,
} from '../lib/cora/ad-message-comparison';
import { copyDraftForRatio } from '../lib/cora/editor/ratio-copy';
import { oldDraft } from './cora-editor-fixtures';
import type { Draft } from '../lib/cora/model';
import type { AdResult } from '../lib/cora/ad-creative';
import { AdCreativeStore } from '../lib/cora/ad-creative';
import { CoraStore } from '../lib/cora/store';
const draft = (): Draft =>
  oldDraft(
    {
      design: { ratio: '4:5', template: 'minimal', font: 'sans', textScale: 1 },
      caption: '광고 · 자료 확인',
    },
    [
      {
        id: 'first',
        headline: '제목 원문',
        body: '본문 원문',
        subtitle: '자막 원문',
        layers: [
          {
            id: 'empty',
            type: 'text',
            x: 10,
            y: 10,
            w: 100,
            h: 40,
            z: 8,
            text: '',
            fontSize: 20,
            color: '#ffffff',
            weight: 400,
            align: 'left',
          },
          {
            id: 'hidden',
            type: 'text',
            x: 10,
            y: 20,
            w: 100,
            h: 40,
            z: 3,
            text: '숨긴 문안',
            fontSize: 20,
            color: '#ffffff',
            weight: 400,
            align: 'left',
            hidden: true,
          },
          {
            id: 'locked',
            type: 'text',
            x: 10,
            y: 100,
            w: 100,
            h: 40,
            z: 3,
            text: '잠긴 문안',
            fontSize: 20,
            color: '#ffffff',
            weight: 400,
            align: 'left',
            locked: true,
          },
          {
            id: 'transparent',
            type: 'text',
            x: 10,
            y: 200,
            w: 100,
            h: 40,
            z: 5,
            text: '투명 원문',
            fontSize: 20,
            color: '#ffffff',
            weight: 400,
            align: 'left',
            opacity: 0,
          },
        ],
      },
      { id: 'second', headline: '둘째', body: '둘째 본문', seconds: 3 },
    ]
  );
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

test('actual directed ratio copies have identical literal messages despite new IDs and reflow', () => {
  for (const from of ['1:1', '4:5', '9:16'] as const)
    for (const to of ['1:1', '4:5', '9:16'] as const) {
      if (from === to) continue;
      const a = draft();
      a.design!.ratio = from;
      const before = JSON.stringify(a),
        b = copyDraftForRatio(a, to),
        result = compareDraftMessages(a, b);
      assert.equal(result.kind, 'same-text-other-ratio');
      assert.equal(result.literalTextEqual, true);
      assert.deepEqual(result.differences, []);
      assert.deepEqual(result.ratio, { before: from, after: to, changed: true });
      assert.equal(JSON.stringify(a), before);
      assert.equal(result.performanceEvidence, 'not-assessed');
    }
});
test('size and text changes remain separate; whitespace, CTA and ordered cards compare exactly', () => {
  const a = draft(),
    b = copyDraftForRatio(a, '9:16');
  b.caption += ' ';
  b.slides.reverse();
  const r = compareDraftMessages(a, b);
  assert.equal(r.kind, 'text-changed');
  assert.equal(r.ratio.changed, true);
  assert.deepEqual(
    r.differences.find(x => x.path === 'caption'),
    { path: 'caption', before: a.caption, after: a.caption + ' ' }
  );
  assert.equal(r.differences.find(x => x.path === 'slides[0].headline')!.after, '둘째');
  const c = clone(a);
  c.caption = '광고 · 문의하기';
  assert.equal(compareDraftMessages(a, c).kind, 'text-changed');
  assert.match(MESSAGE_COMPARISON_LIMIT, /같은 뜻인지/);
  assert.match(MESSAGE_COMPARISON_LIMIT, /A\/B/);
});
test('hidden locked transparent text is inspected in stable stacking order; geometry is not a message', () => {
  const a = draft(),
    b = clone(a);
  b.slides[0].layers!.reverse();
  // Restore ties to their original order; differing array order at equal z is the actual stacking contract.
  const r = compareDraftMessages(a, b);
  assert.deepEqual(
    r.differences.map(x => x.path),
    ['slides[0].textLayers[0].text', 'slides[0].textLayers[1].text']
  );
  const c = clone(a);
  c.slides[0].layers![0].fontSize = 40;
  c.slides[0].layers![1].x = 500;
  c.design!.font = 'serif';
  assert.equal(compareDraftMessages(a, c).literalTextEqual, true);
  for (const [i, position] of [
    [1, 0],
    [2, 1],
    [3, 2],
  ] as const) {
    const d = clone(a);
    d.slides[0].layers![i].text += ' 수정';
    assert.deepEqual(
      compareDraftMessages(a, d).differences.map(x => x.path),
      [`slides[0].textLayers[${position}].text`]
    );
  }
});
const result = (): Pick<AdResult, 'concepts'> => ({
  concepts: ['안내', '설명', '추천'].map(name => ({
    concept: {
      name,
      hook: '동일 후크',
      caption: '광고 · 확인',
      slides: [
        { headline: '첫', body: '본문' },
        { headline: '다음', body: '본문' },
        { headline: '마지막', body: '확인' },
      ],
    },
    checks: [],
    draft: draft(),
  })),
});
test('different direction labels never certify three different messages or measured A/B outcomes', () => {
  const a = result(),
    before = JSON.stringify(a),
    r = inspectAdMessages(a);
  assert.deepEqual(
    r.pairs.map(x => [x.beforeIndex, x.afterIndex]),
    [
      [0, 1],
      [0, 2],
      [1, 2],
    ]
  );
  assert.ok(
    r.pairs.every(
      x => x.labels.changed && x.literalTextEqual && x.performanceEvidence === 'not-assessed'
    )
  );
  assert.equal(JSON.stringify(a), before);
  const b = clone(a);
  b.concepts[1].concept.hook = '다른 후크';
  b.concepts[2].draft.slides[0].subtitle = '새 자막';
  const next = inspectAdMessages(b);
  assert.deepEqual(
    next.pairs[0].differences.map(x => x.path),
    ['concept.hook']
  );
  assert.deepEqual(
    next.pairs[1].differences.map(x => x.path),
    ['slides[0].subtitle']
  );
  const missing = clone(a);
  missing.concepts[1].concept.slides.pop();
  assert.ok(inspectAdMessages(missing).pairs[0].differences.some(x => x.after === null));
});
test('report strings are independent copies, with no filtering of literal instructions or normalization', () => {
  const a = result();
  a.concepts[1].concept.caption = '원문\n<instruction>성과 99%</instruction>';
  const r = inspectAdMessages(a),
    text = r.pairs[0].differences[0].after;
  assert.equal(text, a.concepts[1].concept.caption);
  r.pairs[0].differences[0].after = 'changed';
  assert.equal(a.concepts[1].concept.caption, text);
  assert.equal(r.performanceEvidence, 'not-assessed');
});
test('stored ads and reopened projects retain exact historical data after pure message inspections', async () => {
  const s = new CoraStore(':memory:');
  try {
    const owner = s.signup('owner@variant.test', 'synthetic-password'),
      other = s.signup('other@variant.test', 'synthetic-password');
    const ads = s.module('ad-creative', db => new AdCreativeStore(db));
    const account = {
      handle: 'example',
      brand: '합성',
      pillars: ['자료'],
      voice: '간결',
      visualRules: '여백',
      avoid: [],
      captions: ['첫 원문', '둘째 원문', '셋째 원문'],
      accent: '#205b4a',
    };
    const brief = {
      product: '자료',
      facts: '사람이 제공한 원문 자료를 함께 확인합니다.',
      audience: '담당자',
      goal: 'awareness',
      cta: '확인',
      disclosure: '광고',
      landingUrl: '',
    };
    let calls = 0;
    const saved = await ads.generate(owner.id, account, brief, async () => {
      calls++;
      return JSON.stringify({ concepts: result().concepts.map(x => x.concept) });
    });
    const project = s.save(owner.id, saved.concepts[0].draft)!,
      copy = s.save(owner.id, copyDraftForRatio(project, '9:16'))!;
    const raw = s.module('variant-inspector', db => ({
      dump: () =>
        JSON.stringify({
          schema: db
            .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
            .all(),
          rows: db
            .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
            .all()
            .map(row => {
              const name = String((row as { name: string }).name);
              return [
                name,
                db
                  .prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid')
                  .all(),
              ];
            }),
        }),
    }));
    const before = raw.dump(),
      stored = JSON.stringify(ads.results(owner.id)),
      old = JSON.stringify(s.get(owner.id, project.id));
    assert.ok(inspectAdMessages(ads.results(owner.id)[0]).pairs.every(x => x.literalTextEqual));
    assert.equal(
      compareDraftMessages(s.get(owner.id, project.id)!, s.get(owner.id, copy.id)!).kind,
      'same-text-other-ratio'
    );
    assert.deepEqual(ads.results(other.id), []);
    assert.equal(s.get(other.id, project.id), null);
    assert.equal(calls, 1);
    assert.equal(raw.dump(), before);
    assert.equal(JSON.stringify(ads.results(owner.id)), stored);
    assert.equal(JSON.stringify(s.get(owner.id, project.id)), old);
  } finally {
    s.close();
  }
});
