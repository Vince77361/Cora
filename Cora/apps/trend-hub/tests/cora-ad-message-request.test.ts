import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { requestAdMessages } from '../lib/cora/ad-message-request';
import { SkillIdentityError } from '../lib/cora/client-skill-request';
import { adConceptToDraft, type AdResult } from '../lib/cora/ad-creative';
import { AdMessageComparison } from '../components/cora/ad-message-comparison';
const actor = '11111111-1111-4111-8111-111111111111';
const fixture = (): AdResult => {
  const account = {
    handle: 'example',
    brand: '브랜드',
    pillars: ['자료'],
    voice: '간결',
    visualRules: '여백',
    avoid: [],
    captions: ['첫', '둘', '셋'],
    accent: '#205b4a',
    updatedAt: '2026-10-13T00:00:00Z',
  };
  const brief = {
    product: '자료',
    facts: '사람이 확인한 자료를 함께 읽습니다.',
    audience: '담당자',
    goal: 'awareness' as const,
    cta: '확인',
    disclosure: '광고',
    landingUrl: '',
  };
  const concept = {
    name: '기획',
    hook: '첫 문안',
    caption: '광고 · 확인',
    slides: [
      { headline: '첫', body: '첫 본문' },
      { headline: '둘', body: '둘 본문' },
      { headline: '셋', body: '셋 본문' },
    ],
  };
  return {
    id: 'saved',
    createdAt: account.updatedAt,
    account,
    brief,
    concepts: [0, 1, 2].map(i => ({
      concept: { ...concept, name: '이름 ' + i, slides: concept.slides.map(s => ({ ...s })) },
      checks: [],
      draft: adConceptToDraft(account, brief, concept, []),
    })),
  };
};
type Hook = {
  value?: unknown;
  ok?: boolean;
  fetch?: () => void;
  json?: () => void;
  error?: boolean;
};
function harness(result: AdResult, hook?: (n: number) => Hook | undefined) {
  const calls: { url: string; method: string; json: number; init?: RequestInit }[] = [];
  const fetcher = (async (url, init) => {
    const entry = { url: String(url), method: init?.method ?? 'GET', json: 0, init };
    calls.push(entry);
    const h = hook?.(calls.length);
    h?.fetch?.();
    if (h?.error) throw new Error('network fixture');
    const value = String(url).endsWith('/session')
      ? { user: { id: actor } }
      : { results: [result] };
    return {
      ok: h?.ok ?? true,
      json: async () => {
        entry.json++;
        h?.json?.();
        return h?.value ?? value;
      },
    } as Response;
  }) as typeof fetch;
  return { calls, fetcher };
}
const options = (
  h: ReturnType<typeof harness>,
  current = () => true,
  signal = new AbortController().signal
) => ({ current, signal, fetcher: h.fetcher });
test('explicit historical inspection checks exact stored result twice and fresh actor three times using GET only', async () => {
  const r = fixture(),
    before = JSON.stringify(r),
    h = harness(r),
    view = await requestAdMessages(actor, '', r, options(h));
  assert.equal(view?.resultId, r.id);
  assert.ok(view?.pairs.every(p => p.literalTextEqual && p.labels.changed));
  assert.equal(h.calls.length, 5);
  assert.deepEqual(
    h.calls.map(c => c.url.includes('/session')),
    [true, false, true, false, true]
  );
  assert.ok(
    h.calls.every(
      c =>
        c.method === 'GET' &&
        c.init?.cache === 'no-store' &&
        c.init?.credentials === 'same-origin' &&
        c.init?.body === undefined
    )
  );
  assert.equal(JSON.stringify(r), before);
});
test('missing duplicate or same-ID changed stored result and foreign customer are rejected, including after comparison', async () => {
  for (const n of [2, 4])
    for (const results of [[], [fixture(), fixture()], [{ ...fixture(), createdAt: 'changed' }]]) {
      const r = fixture(),
        h = harness(r, step => (step === n ? { value: { results } } : undefined));
      await assert.rejects(requestAdMessages(actor, '', r, options(h)), /저장 광고안/);
      assert.equal(h.calls.length, n + 1);
    }
  const r = fixture(),
    h = harness(r, n => (n === 2 ? { value: { clientId: 'foreign', results: [r] } } : undefined));
  await assert.rejects(requestAdMessages(actor, '', r, options(h)), /고객사/);
});
test('fresh actor mismatch at initial middle and final session rejects comparison without retry', async () => {
  for (const n of [1, 3, 5]) {
    const r = fixture(),
      h = harness(r, step => (step === n ? { value: { user: { id: 'other' } } } : undefined));
    await assert.rejects(requestAdMessages(actor, '', r, options(h)), SkillIdentityError);
    assert.equal(h.calls.length, n);
  }
});
test('every fetch and JSON await discards changed inputs; late fetch is not parsed', async () => {
  for (let n = 1; n <= 5; n++) {
    const r = fixture();
    let live = true;
    const h = harness(r, step =>
      step === n
        ? {
            fetch: () => {
              live = false;
            },
          }
        : undefined
    );
    assert.equal(
      await requestAdMessages(
        actor,
        '',
        r,
        options(h, () => live)
      ),
      null
    );
    assert.equal(h.calls[n - 1].json, 0);
    assert.equal(h.calls.length, n);
    let current = true;
    const j = harness(r, step =>
      step === n
        ? {
            json: () => {
              current = false;
            },
          }
        : undefined
    );
    assert.equal(
      await requestAdMessages(
        actor,
        '',
        r,
        options(j, () => current)
      ),
      null
    );
    assert.equal(j.calls.length, n);
  }
});
test('same selected object mutated during an await is discarded even when current callback remains true', async () => {
  const r = fixture(),
    h = harness(r, n =>
      n === 2
        ? {
            json: () => {
              r.concepts[0].draft.caption += ' edit';
            },
          }
        : undefined
    );
  assert.equal(await requestAdMessages(actor, '', r, options(h)), null);
  assert.equal(h.calls.length, 2);
});
test('abort before request or during fetch/JSON stops further requests', async () => {
  const r = fixture(),
    c = new AbortController();
  c.abort();
  const h = harness(r);
  assert.equal(
    await requestAdMessages(
      actor,
      '',
      r,
      options(h, () => true, c.signal)
    ),
    null
  );
  assert.equal(h.calls.length, 0);
  for (const phase of ['fetch', 'json']) {
    const c = new AbortController(),
      h = harness(r, n => (n === 2 ? { [phase]: () => c.abort() } : undefined));
    assert.equal(
      await requestAdMessages(
        actor,
        '',
        r,
        options(h, () => true, c.signal)
      ),
      null
    );
    assert.equal(h.calls.length, 2);
  }
});
test('network and server failures recheck actor and never retry or apply a comparison', async () => {
  for (const n of [2, 4])
    for (const mode of ['network', 'server']) {
      const r = fixture(),
        h = harness(r, step =>
          step === n
            ? mode === 'network'
              ? { error: true }
              : { ok: false, value: { error: 'fixture' } }
            : undefined
        );
      await assert.rejects(requestAdMessages(actor, '', r, options(h)));
      assert.equal(h.calls.length, n + 1);
    }
  const r = fixture(),
    h = harness(r, n =>
      n === 2 ? { error: true } : n === 3 ? { value: { user: { id: 'other' } } } : undefined
    );
  await assert.rejects(requestAdMessages(actor, '', r, options(h)), SkillIdentityError);
  assert.equal(h.calls.length, 3);
});
test('late errors and blocked current discard silently with no extra session lookup', async () => {
  const r = fixture(),
    h = harness(r);
  assert.equal(
    await requestAdMessages(
      actor,
      '',
      r,
      options(h, () => false)
    ),
    null
  );
  assert.equal(h.calls.length, 0);
  let live = true;
  const late = harness(r, n =>
    n === 2
      ? {
          error: true,
          fetch: () => {
            live = false;
          },
        }
      : undefined
  );
  assert.equal(
    await requestAdMessages(
      actor,
      '',
      r,
      options(late, () => live)
    ),
    null
  );
  assert.equal(late.calls.length, 2);
});
test('malformed concept or foreign draft is rejected before stored lookup', async () => {
  for (const modify of [
    (r: AdResult) => {
      r.concepts[0].concept.hook = 3 as unknown as string;
    },
    (r: AdResult) => {
      r.concepts[1].draft.clientId = 'foreign';
    },
  ]) {
    const r = fixture();
    modify(r);
    const h = harness(r);
    await assert.rejects(requestAdMessages(actor, '', r, options(h)));
    assert.ok(h.calls.every(c => c.url.endsWith('/session')));
  }
});
test('static markup shows separate labels literal changes and ratio, escapes source text and shows empty/missing positions', async () => {
  const r = fixture();
  r.concepts[1].concept.hook = '<script>원문</script>';
  r.concepts[1].draft.caption = '';
  r.concepts[1].draft.design!.ratio = '9:16';
  r.concepts[2].concept.slides.pop();
  const h = harness(r),
    view = await requestAdMessages(actor, '', r, options(h));
  assert.ok(view);
  const html = renderToStaticMarkup(
    createElement(AdMessageComparison, { view: view!, onClose: () => {} })
  );
  assert.match(html, /제안 첫 장 문구/);
  assert.match(html, /빈 문안/);
  assert.match(html, /해당 위치 없음/);
  assert.match(html, /비율도 다름/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /문안 비교 닫기/);
  assert.match(html, /A\/B 결과/);
});

test('customer inspection uses the explicit client in both lookups and preserves historical brief metadata', async () => {
  const client = '22222222-2222-4222-8222-222222222222',
    r = fixture();
  r.clientId = client;
  r.concepts.forEach(x => {
    x.draft.clientId = client;
  });
  const before = JSON.stringify(r),
    h = harness(r, n =>
      [2, 4].includes(n) ? { value: { clientId: client, results: [r] } } : undefined
    );
  const view = await requestAdMessages(actor, client, r, options(h));
  assert.ok(view);
  assert.equal(JSON.stringify(r), before);
  assert.ok(
    h.calls
      .filter(x => !x.url.endsWith('/session'))
      .every(x => new URL(x.url, 'https://local.test').searchParams.get('clientId') === client)
  );
});
