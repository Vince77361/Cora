import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestAdBrief, requestBriefAd, adBriefSnapshot } from '../lib/cora/ad-brief-request';
import { blankAnswers, type StrategyBrief } from '../lib/cora/strategy-model';
import { adConceptToDraft, type AdAccount, type AdBrief } from '../lib/cora/ad-creative';
import { SkillIdentityError } from '../lib/cora/client-skill-request';
const actor = '11111111-1111-4111-8111-111111111111',
  client = '22222222-2222-4222-8222-222222222222';
const fact = { id: 'source', title: '자료', text: '원문 그대로', url: '', enabled: true };
const b: StrategyBrief = {
  id: 'brief',
  version: 2,
  profileVersion: 1,
  brandVersion: 1,
  createdAt: '2026-10-13T00:00:00Z',
  answers: { ...blankAnswers, goal: '편집 목표' },
  knowledge: [fact],
  snapshot: null,
  proposal: null,
};
const account: AdAccount = {
  handle: 'sample',
  brand: '브랜드',
  pillars: ['자료'],
  voice: '간결',
  visualRules: '여백',
  avoid: [],
  captions: ['첫 캡션', '둘 캡션', '셋 캡션'],
  accent: '#205b4a',
  updatedAt: b.createdAt,
};
const input: AdBrief = {
  product: '상품',
  facts: '확인된 상품 원문',
  audience: '담당자',
  goal: 'leads',
  cta: '안내 보기',
  disclosure: '광고',
  landingUrl: '',
};
const rules = {
  clientId: client,
  version: 1,
  goal: '목표',
  evidence: '확인 메모',
  confirmedBy: actor,
  confirmedAt: b.createdAt,
  changes: [],
  name: '브랜드',
  audience: '담당자',
  voice: '간결',
  visualRules: '여백',
  pillars: '자료',
  avoid: '',
  accent: '#205b4a',
};
const concept = {
  name: '기획',
  hook: '표지',
  caption: '광고 · 안내 보기',
  slides: [
    { headline: '표지', body: '원문' },
    { headline: '본문', body: '자료' },
  ],
};
const draft = {
  ...adConceptToDraft(account, input, concept, []),
  clientId: client,
  brandRules: rules,
};
const result = {
  id: 'result',
  clientId: client,
  createdAt: b.createdAt,
  account,
  brief: input,
  strategyBrief: adBriefSnapshot(b),
  concepts: [0, 1, 2].map(() => ({ concept, checks: [], draft })),
};
const state = {
  client: { id: client, version: 1, updatedAt: '2026-10-13T00:00:00Z' },
  profile: { draft: { answers: blankAnswers, knowledge: [fact] } },
  briefs: [b, { ...b, id: 'old', version: 1 }],
};
const selected = {
  briefs: state.briefs,
  brief: b,
  current: true,
  source: JSON.stringify({ client: state.client, brief: b, facts: [fact] }),
};
type Hook = {
  value?: unknown;
  ok?: boolean;
  fetch?: () => void;
  json?: () => void;
  error?: boolean;
};
function harness(hook?: (n: number, url: string) => Hook | undefined) {
  const calls: { url: string; method: string; body?: any; json: number }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url),
      entry = {
        url: u,
        method: init?.method ?? 'GET',
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        json: 0,
      };
    calls.push(entry);
    const h = hook?.(calls.length, u);
    h?.fetch?.();
    if (h?.error) throw new Error('network fixture');
    const value = u.endsWith('/session')
      ? { user: { id: actor } }
      : u.includes('/strategy?')
        ? state
        : { result };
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
const generate = (h: ReturnType<typeof harness>, current = () => true) =>
  requestBriefAd(actor, client, selected, account, input, options(h, current));
test('explicit list/read sends GET only and never selects latest automatically; old remains historical', async () => {
  const h = harness(),
    list = await requestAdBrief(actor, client, undefined, options(h));
  assert.equal(list?.brief, null);
  assert.equal(list?.current, false);
  assert.equal(h.calls.length, 3);
  assert.ok(h.calls.every(c => c.method === 'GET'));
  const old = await requestAdBrief(actor, client, 'old', options(h));
  assert.equal(old?.brief?.id, 'old');
  assert.equal(old?.current, false);
});
test('explicit generation sends one selected version POST, verifies before/after sources and preserves input bytes', async () => {
  const h = harness(),
    before = JSON.stringify({ state, selected, account, input });
  assert.deepEqual(await generate(h), result);
  assert.equal(h.calls.length, 9);
  assert.deepEqual(
    h.calls.filter(c => c.method === 'POST').map(c => c.body),
    [
      {
        action: 'generate',
        clientId: client,
        actorId: actor,
        briefId: b.id,
        briefVersion: 2,
        account,
        brief: input,
      },
    ]
  );
  assert.equal(JSON.stringify({ state, selected, account, input }), before);
});
test('stale latest, current brand, withdrawn source, same-version raw client and brief changes prevent POST', async () => {
  const cases = [
    { ...state, briefs: [{ ...b, id: 'new' }, b] },
    { ...state, client: { ...state.client, version: 2 } },
    { ...state, profile: { draft: { knowledge: [{ ...fact, enabled: false }] } } },
    { ...state, client: { ...state.client, updatedAt: '2026-10-13T01:00:00Z' } },
    { ...state, briefs: [{ ...b, answers: { ...b.answers, goal: '수정' } }, state.briefs[1]] },
  ];
  for (const v of cases) {
    const h = harness(n => (n === 2 ? { value: v } : undefined));
    await assert.rejects(generate(h));
    assert.equal(h.calls.filter(c => c.method === 'POST').length, 0);
  }
});
test('unconfirmed answer changes do not replace the fixed operating brief', async () => {
  const h = harness((n, u) =>
    u.includes('/strategy?')
      ? {
          value: {
            ...state,
            profile: {
              draft: { answers: { ...blankAnswers, goal: '미확정 입력' }, knowledge: [fact] },
            },
          },
        }
      : undefined
  );
  assert.deepEqual(await generate(h), result);
});
test('late source or brand changes discard success and provider/network errors after one POST', async () => {
  for (const mode of ['success', 'failure', 'network']) {
    const h = harness(n =>
      n === 5
        ? mode === 'failure'
          ? { ok: false, value: { error: 'provider failure' } }
          : mode === 'network'
            ? { error: true }
            : undefined
        : n === 7
          ? { value: { ...state, client: { ...state.client, updatedAt: 'changed' } } }
          : undefined
    );
    await assert.rejects(generate(h), /생성 중/);
    assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
  }
});
test('fresh actor mismatch at every session prevents reservation or final application', async () => {
  for (const n of [1, 3, 4, 6, 8, 9]) {
    const h = harness(step => (step === n ? { value: { user: { id: 'other' } } } : undefined));
    await assert.rejects(generate(h), SkillIdentityError);
    assert.equal(h.calls.filter(c => c.method === 'POST').length, n > 5 ? 1 : 0);
  }
});
test('every fetch/JSON await fences changed inputs and does not parse late fetch responses', async () => {
  for (let n = 1; n <= 9; n++) {
    let current = true;
    const h = harness(step =>
      step === n
        ? {
            fetch: () => {
              current = false;
            },
          }
        : undefined
    );
    assert.equal(await generate(h, () => current), null);
    assert.equal(h.calls[n - 1].json, 0);
    let live = true;
    const j = harness(step =>
      step === n
        ? {
            json: () => {
              live = false;
            },
          }
        : undefined
    );
    assert.equal(await generate(j, () => live), null);
    assert.equal(j.calls.length, n);
  }
});
test('aborted or blocked initial request does nothing; late error is discarded and never retries', async () => {
  const h = harness(),
    c = new AbortController();
  c.abort();
  assert.equal(
    await requestBriefAd(
      actor,
      client,
      selected,
      account,
      input,
      options(h, () => true, c.signal)
    ),
    null
  );
  assert.equal(await generate(h, () => false), null);
  assert.equal(h.calls.length, 0);
  let current = true;
  const late = harness(n =>
    n === 5
      ? {
          error: true,
          fetch: () => {
            current = false;
          },
        }
      : undefined
  );
  assert.equal(await generate(late, () => current), null);
  assert.equal(late.calls.filter(c => c.method === 'POST').length, 1);
});
test('foreign result, mismatched seven-field snapshot and foreign draft never apply; provider error keeps one POST', async () => {
  for (const r of [
    { ...result, clientId: 'other' },
    { ...result, strategyBrief: { ...result.strategyBrief, extra: 'source' } },
    { ...result, strategyBrief: { ...result.strategyBrief, version: 1 } },
    {
      ...result,
      concepts: result.concepts.map(x => ({ ...x, draft: { ...draft, clientId: actor } })),
    },
  ]) {
    const h = harness(n => (n === 5 ? { value: { result: r } } : undefined));
    await assert.rejects(generate(h));
    assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
  }
  const h = harness(n => (n === 5 ? { ok: false, value: { error: 'offline' } } : undefined));
  await assert.rejects(generate(h), /offline/);
  assert.equal(h.calls.length, 9);
});
