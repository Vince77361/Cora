import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import {
  AdCreativeStore,
  adPrompt,
  validateAdAccount,
  validateAdBrief,
  type AdConcept,
} from '../lib/cora/ad-creative';
import { generateStrategyAd } from '../lib/cora/ad-strategy-binding';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { usageSettlement } from '../lib/cora/usage-settlement';

const account = {
  handle: 'claims.test',
  brand: '합성 브랜드',
  pillars: ['자료'],
  voice: '간결',
  visualRules: '여백',
  avoid: [],
  captions: [
    '자료의 조건을 확인합니다.',
    '사례에서 기준을 찾아봅니다.',
    '원문과 설명을 함께 살펴봅니다.',
  ],
  accent: '#205b4a',
};
const brief = {
  product: '합성 워크숍',
  facts: '정원 100명. 자료를 함께 확인합니다.',
  audience: '담당자',
  goal: 'leads',
  cta: '일정 확인',
  disclosure: '광고',
  landingUrl: '',
};
const concept = (): AdConcept => ({
  name: '자료 방향',
  hook: '자료를 확인하세요',
  caption: '광고 · 자료와 일정 확인',
  slides: [
    { headline: '자료', body: '원문을 확인합니다.' },
    { headline: '사례', body: '조건을 살펴봅니다.' },
    { headline: '일정', body: '일정 확인' },
  ],
});
const output = (first: AdConcept) => JSON.stringify({ concepts: [first, concept(), concept()] });
function fixture() {
  const s = new CoraStore(':memory:'),
    u = s.signup('claim@ad.test', 'password123'),
    ads = s.module('ad-creative', db => new AdCreativeStore(db));
  return { s, u, ads };
}
const claimError = /금액|후기/;

test('S131 number reuse as an unsupported price is rejected in every generated concept text field', async () => {
  for (const field of ['name', 'hook', 'caption', 'headline', 'body'] as const) {
    const f = fixture();
    try {
      const c = concept();
      if (field === 'headline' || field === 'body') c.slides[1][field] = '가격 100원';
      else c[field] = '광고 · 가격 100원';
      let calls = 0;
      await assert.rejects(
        f.ads.generate(f.u.id, account, brief, async () => {
          calls++;
          return output(c);
        }),
        claimError
      );
      assert.equal(calls, 1);
      assert.deepEqual(f.ads.results(f.u.id), []);
    } finally {
      f.s.close();
    }
  }
});
test('S131 labelled quoted testimonials cannot be grounded by past captions or user goals', async () => {
  for (const text of [
    '고객 후기: "내용이 좋아요"',
    '구매자 리뷰: “바로 추천해요”',
    '수강생의 후기: 「설명이 명확해요」',
  ]) {
    const f = fixture();
    try {
      const c = { ...concept(), caption: '광고 · ' + text };
      await assert.rejects(
        f.ads.generate(
          f.u.id,
          { ...account, captions: [text, ...account.captions.slice(1)] },
          { ...brief, audience: text, cta: text },
          async () => output(c)
        ),
        claimError
      );
      assert.deepEqual(f.ads.results(f.u.id), []);
    } finally {
      f.s.close();
    }
  }
});
test('S131 exact amount and testimonial evidence accepts whitespace and currency code case only', async () => {
  const f = fixture();
  try {
    const facts = '가격 1,000 원. 참가비 USD 20. 고객 후기: "조건을 알게 됐어요".';
    const c = {
      ...concept(),
      hook: '가격 1,000원',
      caption: '광고 · 참가비 usd20 · 고객 후기: "조건을 알게 됐어요"',
    };
    const result = await f.ads.generate(f.u.id, account, { ...brief, facts }, async () =>
      output(c)
    );
    assert.equal(result.concepts[0].concept.caption, c.caption);
    assert.equal(result.concepts[0].draft.workStatus, 'draft');
    for (const changed of ['가격 100원', '가격 1천원', '가격 $20', '고객 후기: "내용이 좋아요"']) {
      await assert.rejects(
        f.ads.generate(f.u.id, account, { ...brief, facts }, async () =>
          output({ ...concept(), hook: changed })
        ),
        claimError
      );
    }
    assert.equal(f.ads.results(f.u.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('S131 only enabled explicitly selected brief source text can support additional price and quoted review', async () => {
  const f = fixture();
  try {
    const text = '참가비 20달러. 고객 후기: "조건을 알게 됐어요".';
    const snapshot = {
      id: 'selected',
      version: 1,
      profileVersion: 1,
      brandVersion: 1,
      answers: { ...blankAnswers, goal: text },
      knowledge: [{ id: 'fact', title: '자료', text, url: '', enabled: true }],
      proposal: null,
    };
    const c = { ...concept(), caption: '광고 · ' + text };
    const result = await f.ads.generate(
      f.u.id,
      account,
      brief,
      async () => output(c),
      undefined,
      undefined,
      { snapshot, assertCurrent: () => {} }
    );
    assert.equal(result.strategyBrief?.id, 'selected');
    assert.equal(result.concepts[0].concept.caption, c.caption);
    for (const knowledge of [
      [],
      [{ id: 'fact', title: '자료', text, url: '', enabled: false }],
      [{ id: 'fact', title: text, text: '다른 원문', url: '', enabled: true }],
    ]) {
      await assert.rejects(
        f.ads.generate(f.u.id, account, brief, async () => output(c), undefined, undefined, {
          snapshot: { ...snapshot, knowledge },
          assertCurrent: () => {},
        }),
        claimError
      );
    }
    assert.equal(f.ads.results(f.u.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('S131 a bad third concept rejects the entire new result while old reads and legacy prompt remain exact', async () => {
  const f = fixture();
  try {
    const prior = await f.ads.generate(f.u.id, account, brief, async () => output(concept())),
      before = JSON.stringify(f.ads.results(f.u.id));
    const db = f.s.module('claim-inspect', d => d),
      schema = JSON.stringify(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all());
    let prompt = '',
      calls = 0;
    await assert.rejects(
      f.ads.generate(f.u.id, account, brief, async p => {
        calls++;
        prompt = p;
        return JSON.stringify({
          concepts: [concept(), concept(), { ...concept(), caption: '광고 · 100원' }],
        });
      }),
      claimError
    );
    assert.equal(prompt, adPrompt(validateAdAccount(account), validateAdBrief(brief)));
    assert.equal(calls, 1);
    assert.equal(JSON.stringify(f.ads.results(f.u.id)), before);
    assert.equal(
      JSON.stringify(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all()),
      schema
    );
    // Historical rows are read verbatim, even when their old output has an unsupported price.
    const history = {
      ...prior,
      concepts: prior.concepts.map(v => ({
        ...v,
        concept: { ...v.concept, hook: '옛 광고 100원' },
      })),
    };
    db.prepare('UPDATE ad_creatives SET body=? WHERE id=?').run(JSON.stringify(history), prior.id);
    assert.equal(JSON.stringify(f.ads.results(f.u.id)[0]), JSON.stringify(history));
  } finally {
    f.s.close();
  }
});
function boundFixture() {
  const f = fixture(),
    client = f.s.clients.save(f.u.id, { name: '광고 고객사', accent: '#205b4a' }),
    draft = {
      ...emptyStrategy(),
      answers: Object.fromEntries(
        Object.keys(blankAnswers).map(k => [k, '사람 목표 ' + k])
      ) as typeof blankAnswers,
      knowledge: [
        {
          id: 'fact',
          title: '원문',
          text: '정원 100명. 자료를 함께 확인합니다.',
          url: '',
          enabled: true,
        },
      ],
    };
  strategyAction(f.s, f.u.id, client.id, { action: 'save', version: 0, draft });
  strategyAction(f.s, f.u.id, client.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const selected = strategyState(f.s, f.u.id, client.id).briefs[0];
  return {
    ...f,
    client,
    draft,
    input: { account, brief, briefId: selected.id, briefVersion: selected.version },
  };
}
test('S131 explicit bound AI claim rejection retains the run cost receipt and leaves ads, projects and prior brief unchanged', async () => {
  const f = boundFixture();
  try {
    const old = JSON.stringify(strategyState(f.s, f.u.id, f.client.id).briefs);
    let calls = 0;
    await assert.rejects(
      generateStrategyAd(f.s, f.u.id, f.client.id, f.input, async () => {
        calls++;
        return {
          text: output({ ...concept(), hook: '가격 100원' }),
          provider: 'mock',
          model: 'mock',
          cost: null,
          providerCost: { currency: 'USD', amount: '0.002', source: 'provider_response' },
        };
      }),
      claimError
    );
    assert.equal(calls, 1);
    assert.deepEqual(f.ads.forClient(f.client.id).results(f.u.id), []);
    const run = f.s.scopedItems(f.u.id, f.client.id).find(v => v.kind === 'run')!;
    const detail = usageSettlement(f.s).detail(f.u.id, run.id);
    assert.equal((detail.layers.provider as { amount: string }).amount, '0.002');
    assert.equal(JSON.stringify(strategyState(f.s, f.u.id, f.client.id).briefs), old);
    assert.deepEqual(f.s.list(f.u.id), []);
    assert.deepEqual(f.s.reviews(f.u.id), []);
    assert.deepEqual(f.s.publications(f.u.id), []);
  } finally {
    f.s.close();
  }
});
test('S131 source withdrawal during await still discards an unsupported response as stale with no retry', async () => {
  const f = boundFixture();
  try {
    let calls = 0;
    await assert.rejects(
      generateStrategyAd(f.s, f.u.id, f.client.id, f.input, async () => {
        calls++;
        strategyAction(f.s, f.u.id, f.client.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, knowledge: [] },
        });
        return {
          text: output({ ...concept(), hook: '가격 100원' }),
          provider: 'mock',
          model: 'mock',
          cost: null,
        };
      }),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 1);
    assert.deepEqual(f.ads.forClient(f.client.id).results(f.u.id), []);
  } finally {
    f.s.close();
  }
});

test('S131 exact currency tokens do not match a suffix, convert units, or ignore a negative sign', async () => {
  const f = fixture();
  try {
    for (const text of [
      '100원',
      '-1100원',
      '1.1천원',
      '$20',
      '€20',
      '£20',
      '₩20',
      '20엔',
      '20유로',
      '20달러',
      'USD-20',
      'EUR20',
      'GBP20',
      'KRW20',
    ]) {
      await assert.rejects(
        f.ads.generate(
          f.u.id,
          account,
          { ...brief, facts: '참가비 1100원. 가격 USD20. 정원 20명.' },
          async () => output({ ...concept(), hook: text })
        ),
        claimError
      );
    }
    const result = await f.ads.generate(
      f.u.id,
      account,
      { ...brief, facts: '1100원. USD20.' },
      async () => output({ ...concept(), hook: '1100원 · USD20' })
    );
    assert.equal(result.concepts[0].concept.hook, '1100원 · USD20');
    assert.equal(f.ads.results(f.u.id).length, 1);
  } finally {
    f.s.close();
  }
});

test('S131 a quote in one field and its source title cannot turn a different quoted review into evidence', async () => {
  const f = fixture();
  try {
    const supported = '사용자 평가: "원문을 찾았어요"',
      unsupported = '사용자 평가: "성과가 좋아졌어요"';
    const c = { ...concept(), name: supported, caption: '광고 · ' + unsupported };
    await assert.rejects(
      f.ads.generate(f.u.id, account, { ...brief, facts: supported }, async () => output(c)),
      claimError
    );
    assert.deepEqual(f.ads.results(f.u.id), []);
  } finally {
    f.s.close();
  }
});
