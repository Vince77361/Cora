import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from '@/tests/support/source-text';
import {
  requestShortsHumanReview,
  sameShortsCandidate,
  type HumanReviewScope,
  type HumanReviewState,
  type ShortsHumanFields,
} from '@/features/video/services/shorts-human-review-request';
const candidate = {
  startIndex: 1,
  endIndex: 2,
  start: 0,
  end: 12,
  duration: 12,
  title: '저장 제목',
  hook: '원래 문구',
  reason: '목적에 맞음',
  keyword: '핵심',
  score: 83,
};
const scope: HumanReviewScope = {
  actorId: 'actor',
  planId: 'plan',
  sourceId: 'source',
  candidateIndex: 0,
  sourceHash: 'a'.repeat(64),
  mode: 'rules',
  candidate,
};
const fields: ShortsHumanFields = {
  sentence: 'good',
  context: 'needs_work',
  goal: 'unreviewed',
  note: '  앞뒤 맥락을 한국어로 설명해야 합니다.\n원문 보존  ',
};
const before: HumanReviewState = {
  planId: 'plan',
  sourceId: 'source',
  candidateIndex: 0,
  candidate,
  mode: 'rules',
  planHash: 'b'.repeat(64),
  sourceHash: scope.sourceHash,
  sourceCurrent: true,
  version: 0,
  reviews: [],
  scoreDefinition: '같은 규칙 요청의 최고 점수를 100으로 환산합니다.',
  scoreUncertainty: '조회수·바이럴 확률이 아닙니다.',
};
const saved = {
  ...fields,
  id: 'review',
  planId: 'plan',
  sourceId: 'source',
  candidateIndex: 0,
  version: 1,
  planHash: before.planHash,
  sourceHash: scope.sourceHash,
  candidate,
  createdAt: '2026-10-13T00:00:00Z',
};
const after: HumanReviewState = { ...before, version: 1, reviews: [{ ...saved, current: true }] };
function setup(change?: (n: number, url: string, init?: RequestInit) => unknown) {
  let current = true;
  const c = new AbortController(),
    calls: { url: string; body?: Record<string, unknown> }[] = [];
  const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url),
      n = calls.length;
    calls.push({ url: u, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const v =
      change?.(n, u, init) ??
      (u.includes('session')
        ? { user: { id: 'actor' } }
        : init?.method === 'POST'
          ? { review: saved }
          : n >= 4
            ? after
            : before);
    return new Response(JSON.stringify(v), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return {
    c,
    fetcher,
    calls,
    current: () => current,
    lose: () => {
      current = false;
    },
  };
}
const action = { kind: 'save', expected: before, fields } as const;
test('explicit read checks fresh session on both sides and never writes or fills an assessment', async () => {
  const f = setup();
  assert.deepEqual(
    await requestShortsHumanReview(scope, { kind: 'read' }, { ...f, signal: f.c.signal }),
    before
  );
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls.filter(x => x.body).length, 0);
});
test('one explicit save preserves original fields and exact evidence with bounded pre/post reads', async () => {
  const f = setup(),
    r = await requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal });
  assert.deepEqual(r, after);
  assert.equal(f.calls.length, 6);
  assert.deepEqual(f.calls.find(x => x.body)?.body, {
    action: 'human-review',
    planId: 'plan',
    candidateIndex: 0,
    expectedVersion: 0,
    planHash: before.planHash,
    fields,
  });
  assert.equal(r?.reviews[0].note, fields.note);
});
test('changed actor before POST refuses writing and after POST refuses returned assessment', async () => {
  for (const at of [0, 2, 5]) {
    const f = setup(n => (n === at ? { user: { id: 'other' } } : undefined));
    await assert.rejects(
      requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }),
      /로그인/
    );
    assert.equal(f.calls.filter(x => x.body).length, at === 5 ? 1 : 0);
  }
});
test('stale source, full plan hash or assessment version is rejected before POST', async () => {
  for (const v of [
    { ...before, sourceCurrent: false },
    { ...before, planHash: 'c'.repeat(64) },
    after,
  ]) {
    const f = setup(n => (n === 1 ? v : undefined));
    await assert.rejects(
      requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }),
      /바뀌/
    );
    assert.equal(f.calls.filter(x => x.body).length, 0);
  }
});
test('wrong scope, edited original candidate, malformed history and unknown rating fail closed', async () => {
  for (const v of [
    { ...before, sourceId: 'other' },
    { ...before, candidate: { ...candidate, start: 1 } },
    { ...before, candidate: { ...candidate, title: 'edited' } },
    { ...before, reviews: [{ ...saved, current: true }], version: 0 },
    { ...before, sourceHash: 'd'.repeat(64) },
  ]) {
    const f = setup(n => (n === 1 ? v : undefined));
    await assert.rejects(
      requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }),
      /응답/
    );
    assert.equal(f.calls.filter(x => x.body).length, 0);
  }
  const f = setup();
  await assert.rejects(
    requestShortsHumanReview(
      scope,
      { ...action, fields: { ...fields, sentence: 'yes' as ShortsHumanFields['sentence'] } },
      { ...f, signal: f.c.signal }
    ),
    /직접 입력/
  );
  assert.equal(f.calls.length, 0);
  assert.equal(sameShortsCandidate(candidate, { ...candidate, hook: '다른 문구' }), false);
});
test('late successful fetches and JSON results are discarded at every step without repeated POST', async () => {
  for (let at = 0; at < 6; at++) {
    let f: ReturnType<typeof setup>;
    f = setup(n => {
      if (n === at) f.lose();
    });
    assert.equal(await requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }), null);
    assert.ok(f.calls.filter(x => x.body).length <= 1);
  }
  const f = setup(),
    base = f.fetcher;
  const fetcher = (async (...args: Parameters<typeof fetch>) => {
    const r = await base(...args);
    if (String(args[0]).includes('candidateIndex'))
      r.json = async () => {
        f.lose();
        return before;
      };
    return r;
  }) as typeof fetch;
  assert.equal(
    await requestShortsHumanReview(scope, action, { ...f, fetcher, signal: f.c.signal }),
    null
  );
  assert.equal(f.calls.filter(x => x.body).length, 0);
});
test('server failure rechecks current actor and late failures never replace edited input', async () => {
  const f = setup(),
    base = f.fetcher;
  const fetcher = (async (...args: Parameters<typeof fetch>) => {
    if (args[1]?.method === 'POST') {
      await base(...args);
      return new Response(JSON.stringify({ error: '다른 곳에서 먼저 저장됨' }), { status: 409 });
    }
    return base(...args);
  }) as typeof fetch;
  await assert.rejects(
    requestShortsHumanReview(scope, action, { ...f, fetcher, signal: f.c.signal }),
    /먼저 저장/
  );
  assert.equal(f.calls.filter(x => x.body).length, 1);
  assert.equal(f.calls.at(-1)?.url, '/api/cora/session');
  assert.equal(fields.note, '  앞뒤 맥락을 한국어로 설명해야 합니다.\n원문 보존  ');
  const g = setup(),
    base2 = g.fetcher,
    late = (async (...args: Parameters<typeof fetch>) => {
      if (args[1]?.method === 'POST') {
        await base2(...args);
        g.lose();
        throw new Error('늦은 오류');
      }
      return base2(...args);
    }) as typeof fetch;
  assert.equal(
    await requestShortsHumanReview(scope, action, { ...g, fetcher: late, signal: g.c.signal }),
    null
  );
});
test('changed source or malformed saved response is refused after at most one completed save', async () => {
  for (const at of [3, 4]) {
    const f = setup(n =>
      n === at
        ? at === 3
          ? { review: { ...saved, note: '다른 근거' } }
          : { ...after, sourceCurrent: false }
        : undefined
    );
    await assert.rejects(requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }));
    assert.equal(f.calls.filter(x => x.body).length, 1);
  }
  const f = setup();
  f.c.abort();
  assert.equal(await requestShortsHumanReview(scope, action, { ...f, signal: f.c.signal }), null);
  assert.equal(f.calls.length, 0);
});
test('historical assessments remain read-only and do not imply current quality or approval', async () => {
  const f = setup(() => ({
    ...after,
    sourceCurrent: false,
    reviews: [{ ...saved, current: false }],
  }));
  const base = f.fetcher;
  f.fetcher = (async (url, ...args) =>
    String(url).includes('session')
      ? new Response(JSON.stringify({ user: { id: 'actor' } }))
      : base(url, ...args)) as typeof fetch;
  const r = await requestShortsHumanReview(scope, { kind: 'read' }, { ...f, signal: f.c.signal });
  assert.equal(r?.reviews[0].current, false);
  assert.equal(f.calls.filter(x => x.body).length, 0);
});
test('screen connects only original candidates and protects review edits across navigation, input changes and unmount', () => {
  const shorts = readSource('features/video/components/shorts.tsx'),
    panel = readSource('features/video/components/shorts-human-review.tsx'),
    studio = readSource('features/card-editor/components/studio.tsx');
  assert.match(shorts, /sameShortsCandidate\(plan.candidates\[i\],c\)/);
  assert.match(shorts, /fieldset disabled=\{reviewGuard\|\|blocked\|\|busy\}/);
  assert.match(shorts, /onGuardChange=\{reportReviewGuard\}/);
  assert.match(panel, /if\(pending.current\|\|busy\|\|blocked/);
  assert.match(panel, /controller.current\?\.abort\(\)/);
  assert.match(panel, /generation.current===expected/);
  assert.match(panel, /저장하지 않은 사람 평가/);
  assert.match(panel, /입력 버리고 평가 닫기/);
  for (const f of [
    'navigate',
    'startClient',
    'assignClient',
    'newWork',
    'recoverDraft',
    'logout',
    'open',
    'restore',
  ]) {
    const m = studio.match(new RegExp('(async )?function ' + f + '\\([^\\n]+'));
    assert.ok(m?.[0].includes('leaveShorts()'), f);
  }
  assert.match(studio, /blocked:busy\|\|shortsGuard/);
  assert.match(studio, /beforeunload/);
  assert.match(studio, /dirty\|\|briefDirty\|\|shortsGuard/);
});

test('guard message clears when evaluation is saved/discarded and edited candidate closes clean assessment', () => {
  const studio = readSource('features/card-editor/components/studio.tsx'),
    shorts = readSource('features/video/components/shorts.tsx');
  assert.match(studio, /if\(!shortsGuard\)setError\(old=>old==='숏츠 사람 평가/);
  assert.match(
    shorts,
    /if\(reviewGuardRef.current\)return;generation.current\+\+;setReviewIndex\(null\)/
  );
});
