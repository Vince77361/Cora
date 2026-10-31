import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestShortsPlan,
  shortsRange,
  assertShortsCandidates,
  type BrowserShortsPlan,
} from '@/features/video/services/shorts-plan-request';
const input = {
  theme: 'howto',
  custom: '',
  audience: '',
  count: 2,
  minSec: 8,
  maxSec: 16,
  rangeStart: 40,
  rangeEnd: 80,
};
const plan: BrowserShortsPlan = {
  id: 'p',
  sourceId: 's',
  mode: 'rules',
  theme: 'howto',
  input,
  candidates: [
    {
      startIndex: 11,
      endIndex: 14,
      start: 40,
      end: 55.8,
      duration: 15.8,
      title: '문안',
      hook: '도입',
      reason: '이유',
      keyword: '방법',
      score: 90,
    },
  ],
  rejected: [],
  provider: null,
  createdAt: 'now',
  sourceCurrent: true,
};
const source = {
  source: { id: 's', status: 'ready', duration: 120 },
  segments: [{ index: 11, start: 40, end: 43.8, text: '원문' }],
};
function setup(change?: (i: number, url: string, init?: RequestInit) => unknown) {
  const calls: { url: string; body?: Record<string, unknown> }[] = [];
  let current = true;
  const c = new AbortController();
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url),
      i = calls.length;
    calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const override = change?.(i, u, init);
    return new Response(
      JSON.stringify(
        override ??
          (u.includes('session')
            ? { user: { id: 'actor' } }
            : u.includes('sources')
              ? source
              : init?.method === 'POST'
                ? { plan }
                : { plans: [plan] })
      ),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
  return {
    calls,
    c,
    fetcher,
    current: () => current,
    lose: () => {
      current = false;
    },
  };
}
test('range accepts fractional pair/whole source and rejects empty, reversed and out of source', () => {
  assert.deepEqual(shortsRange('', '', 120), {});
  assert.deepEqual(shortsRange('40.25', '79.75', 120), { rangeStart: 40.25, rangeEnd: 79.75 });
  for (const [a, b] of [
    ['40', ''],
    ['', '80'],
    [' ', '80'],
    ['80', '40'],
    ['-1', '80'],
    ['40', '121'],
  ])
    assert.throws(() => shortsRange(a, b, 120));
});
test('edited selections reject entire bundle at range/min/max boundaries and preserve text', () => {
  assert.doesNotThrow(() => assertShortsCandidates(input, plan.candidates, 120));
  for (const c of [
    { start: 39, end: 50 },
    { start: 75, end: 81 },
    { start: 40, end: 47.9 },
    { start: 40, end: 56.1 },
  ])
    assert.throws(() => assertShortsCandidates(input, [plan.candidates[0], c], 120));
  assert.equal(plan.candidates[0].title, '문안');
});
test('one explicit POST checks current actor before request and final source/session before apply', async () => {
  const s = setup(),
    r = await requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal });
  assert.deepEqual(r, plan);
  assert.equal(s.calls.filter(c => c.body).length, 1);
  assert.deepEqual(s.calls.filter(c => c.body)[0].body, {
    action: 'plan',
    mode: 'rules',
    sourceId: 's',
    ...input,
  });
  assert.equal(s.calls.at(-1)?.url, '/api/cora/session');
});
test('changed login before POST rejects without generation; final changed login rejects one returned plan', async () => {
  for (const at of [0, 2, 5]) {
    const s = setup(i => (i === at ? { user: { id: 'other' } } : undefined));
    await assert.rejects(
      requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal }),
      /로그인/
    );
    assert.equal(s.calls.filter(c => c.body).length, at === 5 ? 1 : 0);
  }
});
test('changed or removed source after one POST rejects without retry', async () => {
  for (const v of [
    { ...source, segments: [{ index: 11, start: 40, end: 43.8, text: '바뀐 원문' }] },
    { source: null, segments: [] },
  ]) {
    const s = setup(i => (i === 4 ? v : undefined));
    await assert.rejects(
      requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal }),
      /바뀌/
    );
    assert.equal(s.calls.filter(c => c.body).length, 1);
  }
});
test('late fetch and JSON results discard on scope loss or abort', async () => {
  for (const at of [0, 1, 2, 3, 4, 5]) {
    let s: ReturnType<typeof setup>;
    s = setup(i => {
      if (i === at) s.lose();
    });
    assert.equal(
      await requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal }),
      null
    );
    assert.ok(s.calls.filter(c => c.body).length <= 1);
  }
  const s = setup();
  s.c.abort();
  assert.equal(
    await requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal }),
    null
  );
  assert.equal(s.calls.length, 0);
});
test('saved selected plan is explicit read only and retains saved range, not current form range', async () => {
  const s = setup(),
    r = await requestShortsPlan(
      'actor',
      's',
      { ...input, rangeStart: 0, rangeEnd: 120 },
      { savedId: 'p' },
      { ...s, signal: s.c.signal }
    );
  assert.deepEqual(r?.input, input);
  assert.equal(s.calls.filter(c => c.body).length, 0);
});
test('unexpected source or out-of-range response plan is rejected before application', async () => {
  for (const p of [
    { ...plan, sourceId: 'other' },
    { ...plan, candidates: [{ ...plan.candidates[0], start: 0, end: 12 }] },
  ]) {
    const s = setup(i => (i === 3 ? { plan: p } : undefined));
    await assert.rejects(
      requestShortsPlan('actor', 's', input, 'rules', { ...s, signal: s.c.signal })
    );
    assert.equal(s.calls.filter(c => c.body).length, 1);
  }
});

test('late JSON parse does not apply response after scope loss', async () => {
  let current = true;
  const s = setup(),
    base = s.fetcher;
  const fetcher = (async (...args: Parameters<typeof fetch>) => {
    const r = await base(...args);
    if (String(args[0]).includes('sources')) {
      r.json = async () => {
        current = false;
        return source;
      };
    }
    return r;
  }) as typeof fetch;
  assert.equal(
    await requestShortsPlan('actor', 's', input, 'rules', {
      fetcher,
      current: () => current,
      signal: s.c.signal,
    }),
    null
  );
  assert.equal(s.calls.filter(c => c.body).length, 0);
});

test('saved source mismatch or missing verification is rejected without a generation request', async () => {
  for (const state of [false, undefined]) {
    const s = setup(i => (i === 3 ? { plans: [{ ...plan, sourceCurrent: state }] } : undefined));
    await assert.rejects(
      requestShortsPlan('actor', 's', input, { savedId: 'p' }, { ...s, signal: s.c.signal }),
      /추천 당시/
    );
    assert.equal(s.calls.filter(c => c.body).length, 0);
  }
});
