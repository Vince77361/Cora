import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import {
  AdCreativeStore,
  adPrompt,
  checkAdFit,
  validateAdAccount,
  validateAdBrief,
} from '../lib/cora/ad-creative';

const account = {
  handle: 'bdm.lab',
  brand: 'BDM Lab',
  pillars: ['데이터로 보는 마케팅', '실험과 근거'],
  voice: '담백하고 근거 중심',
  visualRules: '검정 배경에 청록 강조, 도표 중심',
  avoid: ['무조건 성공'],
  captions: [
    '감 대신 근거. 과장 대신 데이터. 알고리즘을 해부하고 구조를 읽습니다.',
    '데이터로 보는 마케팅에서는 관찰과 결론을 구분합니다. 오늘은 실험의 조건을 살펴봅니다.',
    '실험과 근거를 바탕으로 콘텐츠의 다음 질문을 찾아봅니다. 숫자의 맥락을 함께 봅니다.',
  ],
  accent: '#205b4a',
};
const brief = {
  product: '마케팅 분석 워크숍',
  facts: '실제 계정의 게시물 사례를 함께 살펴보는 온라인 워크숍입니다.',
  audience: 'SNS 담당자',
  goal: 'leads',
  cta: '프로필 링크에서 일정 확인',
  disclosure: '광고',
  landingUrl: 'https://example.test/workshop',
};
const concept = (caption = '광고 · 데이터로 보는 마케팅. 프로필 링크에서 일정 확인') => ({
  name: '근거 중심',
  hook: '감이 아닌 데이터',
  caption,
  slides: [
    { headline: '감이 아닌 데이터', body: '실제 계정 사례를 함께 살펴봅니다.' },
    { headline: '실험과 근거', body: '온라인 워크숍에서 사례를 나눕니다.' },
    { headline: '일정 보기', body: '프로필 링크에서 일정 확인' },
  ],
});

test('account-fit ad generation saves three editable drafts for only the requesting user', async () => {
  const s = new CoraStore(':memory:');
  const owner = s.signup('ad-owner@example.test', 'password123').id,
    other = s.signup('ad-other@example.test', 'password123').id;
  const ads = s.module('ad-creative', db => new AdCreativeStore(db));
  const profile = ads.saveProfile(owner, account);
  assert.equal(profile.handle, 'bdm.lab');
  assert.equal(ads.profiles(other).length, 0);
  let prompt = '';
  const result = await ads.generate(owner, account, brief, async p => {
    prompt = p;
    return JSON.stringify({ concepts: [concept(), concept(), concept()] });
  });
  assert.match(prompt, /검정 배경에 청록 강조/);
  assert.match(prompt, /확인된 상품 사실 밖/);
  assert.equal(result.concepts.length, 3);
  assert.equal(result.concepts[0].draft.brief.brand, 'BDM Lab');
  assert.equal(result.concepts[0].draft.workStatus, 'draft');
  assert.equal(result.concepts[0].draft.slides.length, 3);
  assert.equal(ads.results(owner).length, 1);
  assert.equal(ads.results(other).length, 0);
  assert.equal(result.concepts[0].checks.find(x => x.id === 'visual')?.status, 'review');
});

test('account-fit checks flag absent disclosure, prohibited text and unsupported numeric claims without inventing a performance score', () => {
  const a = validateAdAccount(account),
    b = validateAdBrief(brief);
  const checks = checkAdFit(
    a,
    b,
    concept('무조건 성공! 데이터로 보는 마케팅에서 99% 성과. 프로필 링크에서 일정 확인')
  );
  assert.equal(checks.find(x => x.id === 'disclosure')?.status, 'block');
  assert.equal(checks.find(x => x.id === 'avoid')?.status, 'block');
  assert.equal(checks.find(x => x.id === 'facts')?.status, 'review');
  assert.equal(
    checks.some(x => x.id === 'score'),
    false
  );
});

test('ad profiles require account evidence and invalid model output is not saved', async () => {
  assert.throws(() => validateAdAccount({ ...account, captions: ['한 개'] }), /3~12/);
  assert.throws(() => validateAdBrief({ ...brief, landingUrl: 'http://example.test' }), /HTTPS/);
  const s = new CoraStore(':memory:');
  const u = s.signup('ad-bad@example.test', 'password123').id;
  const ads = s.module('ad-creative', db => new AdCreativeStore(db));
  await assert.rejects(
    ads.generate(u, account, brief, async () => '{"concepts":[]}'),
    /3개/
  );
  assert.equal(ads.results(u).length, 0);
  assert.ok(
    adPrompt(validateAdAccount(account), validateAdBrief(brief)).includes('<account_data>')
  );
});
type Binding = {
  snapshot: {
    id: string;
    version: number;
    profileVersion: number;
    brandVersion: number;
    answers: Record<string, string>;
    knowledge: unknown[];
    proposal: null;
  };
  assertCurrent: () => void;
};
const boundAd = (
  ads: AdCreativeStore,
  owner: string,
  binding: Binding,
  generate: (prompt: string) => Promise<string>
) =>
  (
    ads.generate as unknown as (
      ...args: unknown[]
    ) => Promise<Awaited<ReturnType<AdCreativeStore['generate']>>>
  )(owner, account, brief, generate, undefined, undefined, binding);
const frozenBrief = () => ({
  id: 'explicit-brief',
  version: 2,
  profileVersion: 3,
  brandVersion: 1,
  answers: { audience: '운영 방향 독자' },
  knowledge: [{ id: 'source', title: '원문', text: '고정된 정확 자료', url: '', enabled: true }],
  proposal: null,
});
test('S127 explicitly chosen operating brief is frozen in ad prompt and result without replacing product input', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('bound@ad.test', 'password123').id,
      ads = s.module('ad-creative', db => new AdCreativeStore(db)),
      snapshot = frozenBrief();
    let prompt = '';
    const result = await boundAd(ads, u, { snapshot, assertCurrent: () => {} }, async p => {
      prompt = p;
      return JSON.stringify({ concepts: [concept(), concept(), concept()] });
    });
    assert.match(prompt, /고정된 정확 자료/);
    assert.match(prompt, /운영 방향 독자/);
    assert.match(prompt, /사실 출처가 아님/);
    assert.deepEqual((result as unknown as { strategyBrief: unknown }).strategyBrief, snapshot);
    assert.deepEqual(ads.results(u)[0], result);
    assert.equal(result.brief.product, brief.product);
  } finally {
    s.close();
  }
});
test('S127 stale explicit brief blocks provider call and result write', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('stale@ad.test', 'password123').id,
      ads = s.module('ad-creative', db => new AdCreativeStore(db));
    let calls = 0;
    await assert.rejects(
      boundAd(
        ads,
        u,
        {
          snapshot: frozenBrief(),
          assertCurrent: () => {
            throw new Error('STALE_CONTEXT');
          },
        },
        async () => {
          calls++;
          return JSON.stringify({ concepts: [concept(), concept(), concept()] });
        }
      ),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 0);
    assert.deepEqual(ads.results(u), []);
  } finally {
    s.close();
  }
});
test('S127 source change during ad await discards late success and late provider error without retry', async () => {
  for (const fail of [false, true]) {
    const s = new CoraStore(':memory:');
    try {
      const u = s.signup('race@ad.test', 'password123').id,
        ads = s.module('ad-creative', db => new AdCreativeStore(db));
      let current = true,
        calls = 0;
      await assert.rejects(
        boundAd(
          ads,
          u,
          {
            snapshot: frozenBrief(),
            assertCurrent: () => {
              if (!current) throw new Error('STALE_CONTEXT');
            },
          },
          async () => {
            calls++;
            current = false;
            if (fail) throw new Error('PRIVATE_LATE_PROVIDER_ERROR');
            return JSON.stringify({ concepts: [concept(), concept(), concept()] });
          }
        ),
        /STALE_CONTEXT/
      );
      assert.equal(calls, 1);
      assert.deepEqual(ads.results(u), []);
    } finally {
      s.close();
    }
  }
});
import { prepareAdStrategyBinding, generateStrategyAd } from '../lib/cora/ad-strategy-binding';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { blankAnswers, emptyStrategy } from '../lib/cora/strategy-model';
import { usageSettlement } from '../lib/cora/usage-settlement';
import { GenerationResponseError } from '../lib/cora/generation-receipt';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function strategyAdFixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@bound-ad.test', 'password123'),
    other = s.signup('other@bound-ad.test', 'password123'),
    editor = s.signup('editor@bound-ad.test', 'password123');
  const clientInput = {
    name: '합성 광고 브랜드',
    audience: '담당자',
    goal: '자료 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '과장',
    accent: '#205b4a',
  };
  const c = s.clients.save(owner.id, clientInput);
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '확정 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '확인 원문',
        text: 'BOUND_ONLY_SOURCE_EXACT_TEXT',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: c.version });
  const selected = strategyState(s, owner.id, c.id).briefs[0],
    input = { briefId: selected.id, briefVersion: selected.version, account, brief };
  const ads = () => s.module('ad-creative', db => new AdCreativeStore(db)).forClient(c.id);
  const inspect = s.module('bound-ad-inspector', db => ({
    dump: () => JSON.stringify(db.prepare('SELECT * FROM sqlite_master ORDER BY type,name').all()),
    raw: () => JSON.stringify(db.prepare('SELECT body FROM strategy_briefs ORDER BY id').all()),
    changeRaw: () =>
      db.prepare('UPDATE strategy_briefs SET body=body||? WHERE id=?').run(' ', selected.id),
  }));
  return { s, owner, other, editor, c, clientInput, draft, selected, input, ads, inspect };
}
const mockAd = () => ({
  text: JSON.stringify({ concepts: [concept(), concept(), concept()] }),
  provider: 'mock',
  model: 'mock',
  cost: null,
});
test('S127 server selection binds exact saved brief to client ad result and run contains only references', async () => {
  const f = strategyAdFixture();
  try {
    const raw = f.inspect.raw();
    let prompt = '',
      calls = 0;
    const result = await generateStrategyAd(
      f.s,
      f.owner.id,
      f.c.id,
      { ...f.input, strategyBrief: { answers: 'FORGED_CALLER_SOURCE' } },
      async (owner, p) => {
        calls++;
        assert.equal(owner, f.owner.id);
        prompt = p;
        return mockAd();
      }
    );
    assert.equal(calls, 1);
    assert.match(prompt, /BOUND_ONLY_SOURCE_EXACT_TEXT/);
    assert.doesNotMatch(prompt, /FORGED_CALLER_SOURCE/);
    assert.deepEqual(result.strategyBrief, {
      id: f.selected.id,
      version: 1,
      profileVersion: 1,
      brandVersion: 1,
      answers: f.selected.answers,
      knowledge: f.selected.knowledge,
      proposal: f.selected.proposal,
    });
    assert.equal(f.ads().results(f.owner.id).length, 1);
    assert.equal(f.ads().results(f.other.id).length, 0);
    assert.deepEqual(
      f.s.module('ad-creative', db => new AdCreativeStore(db)).results(f.owner.id),
      []
    );
    const runs = f.s.scopedItems(f.owner.id, f.c.id).filter(x => x.kind === 'run');
    assert.equal(runs.length, 1);
    assert.equal(runs[0].data.briefId, f.selected.id);
    assert.doesNotMatch(JSON.stringify(runs), /BOUND_ONLY_SOURCE_EXACT_TEXT|확정 audience/);
    assert.equal(f.inspect.raw(), raw);
    assert.deepEqual(f.s.list(f.owner.id), []);
    assert.deepEqual(f.s.reviews(f.owner.id), []);
    assert.deepEqual(f.s.publications(f.owner.id), []);
  } finally {
    f.s.close();
  }
});
test('S127 invalid selection, other actor/client and stale version fail before a run or ad schema is initialized', async () => {
  const f = strategyAdFixture();
  try {
    const before = f.inspect.dump();
    let calls = 0;
    const gen = async () => {
      calls++;
      return mockAd();
    };
    for (const [actor, client, input] of [
      [f.other.id, f.c.id, f.input],
      [f.owner.id, '', f.input],
      [f.owner.id, f.c.id, { ...f.input, briefVersion: 2 }],
      [f.owner.id, f.c.id, { ...f.input, briefId: 'missing' }],
      [f.owner.id, f.c.id, { ...f.input, briefVersion: undefined }],
    ] as const) {
      await assert.rejects(generateStrategyAd(f.s, actor, client, input, gen));
    }
    assert.equal(calls, 0);
    assert.equal(f.inspect.dump(), before);
    assert.deepEqual(f.s.scopedItems(f.owner.id, f.c.id), []);
  } finally {
    f.s.close();
  }
});
test('S127 selected fact withdrawal or raw brief byte change during success and failure await blocks writes and keeps cost evidence', async () => {
  for (const mode of ['fact', 'raw'] as const)
    for (const fail of [false, true]) {
      const f = strategyAdFixture();
      try {
        f.ads();
        const before = f.inspect.raw();
        let calls = 0;
        const error = new GenerationResponseError({
          provider: 'mock',
          model: 'mock',
          cost: null,
          providerCost: { currency: 'USD', amount: '0.002', source: 'provider_response' },
        });
        await assert.rejects(
          generateStrategyAd(f.s, f.owner.id, f.c.id, f.input, async () => {
            calls++;
            if (mode === 'fact')
              strategyAction(f.s, f.owner.id, f.c.id, {
                action: 'save',
                version: 1,
                draft: { ...f.draft, knowledge: [] },
              });
            else f.inspect.changeRaw();
            if (fail) throw error;
            return {
              ...mockAd(),
              providerCost: { currency: 'USD', amount: '0.002', source: 'provider_response' },
            };
          }),
          /STALE_CONTEXT/
        );
        assert.equal(calls, 1);
        assert.deepEqual(f.ads().results(f.owner.id), []);
        if (mode === 'fact') assert.equal(f.inspect.raw(), before);
        const run = f.s.scopedItems(f.owner.id, f.c.id).find(x => x.kind === 'run')!;
        const layers = usageSettlement(f.s).detail(f.owner.id, run.id);
        assert.equal((layers.layers.provider as { amount: string }).amount, '0.002');
      } finally {
        f.s.close();
      }
    }
});
test('S127 newer confirmation and brand revision during await discard the old selection but retain historical ad result', async () => {
  for (const mode of ['brief', 'brand'] as const) {
    const f = strategyAdFixture();
    try {
      const prior = await generateStrategyAd(f.s, f.owner.id, f.c.id, f.input, async () =>
          mockAd()
        ),
        old = JSON.stringify(prior);
      await assert.rejects(
        generateStrategyAd(f.s, f.owner.id, f.c.id, f.input, async () => {
          if (mode === 'brand')
            f.s.clients.save(f.owner.id, { ...f.clientInput, voice: '새 말투' }, f.c.id, 1);
          else {
            strategyAction(f.s, f.owner.id, f.c.id, {
              action: 'save',
              version: 1,
              draft: { ...f.draft, answers: { ...f.draft.answers, goal: '새 확정 목표' } },
            });
            strategyAction(f.s, f.owner.id, f.c.id, {
              action: 'confirm',
              version: 2,
              brandVersion: 1,
            });
          }
          return mockAd();
        }),
        /STALE_CONTEXT/
      );
      assert.equal(f.ads().results(f.owner.id).length, 1);
      assert.equal(JSON.stringify(f.ads().results(f.owner.id)[0]), old);
    } finally {
      f.s.close();
    }
  }
});
test('S127 shared editor generates in owner client scope and revocation during await discards success or error', async () => {
  for (const fail of [false, true]) {
    const f = strategyAdFixture();
    try {
      const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]),
        active = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
      let calls = 0;
      await assert.rejects(
        generateStrategyAd(f.s, f.editor.id, f.c.id, f.input, async () => {
          calls++;
          f.s.team.remove(f.owner.id, invite.id, active.version);
          if (fail) throw new Error('PRIVATE_PROVIDER_ERROR');
          return mockAd();
        }),
        /NOT_FOUND/
      );
      assert.equal(calls, 1);
      assert.deepEqual(f.ads().results(f.owner.id), []);
      assert.deepEqual(f.s.scopedItems(f.editor.id, null), []);
      assert.throws(() => prepareAdStrategyBinding(f.s, f.editor.id, f.c.id, f.input), /NOT_FOUND/);
    } finally {
      f.s.close();
    }
  }
});
test('S127 session expiration during await prevents saving and unconfirmed answer edits keep the frozen selected brief', async () => {
  const f = strategyAdFixture();
  try {
    let loggedIn = true;
    await assert.rejects(
      generateStrategyAd(
        f.s,
        f.owner.id,
        f.c.id,
        f.input,
        async () => {
          loggedIn = false;
          return mockAd();
        },
        () => {
          if (!loggedIn) throw new Error('SESSION_EXPIRED');
        }
      ),
      /SESSION_EXPIRED/
    );
    assert.deepEqual(f.ads().results(f.owner.id), []);
    const result = await generateStrategyAd(f.s, f.owner.id, f.c.id, f.input, async () => {
      strategyAction(f.s, f.owner.id, f.c.id, {
        action: 'save',
        version: 1,
        draft: { ...f.draft, answers: { ...f.draft.answers, goal: '미확정 새 답변' } },
      });
      return mockAd();
    });
    assert.equal(result.strategyBrief?.answers.goal, f.selected.answers.goal);
  } finally {
    f.s.close();
  }
});
test('S127 unselected legacy ad path retains exact prompt and does not auto-select the latest operating brief', async () => {
  const f = strategyAdFixture();
  try {
    const rules = f.s.clients.rules(f.owner.id, f.c.id);
    let prompt = '';
    const result = await f.ads().generate(
      f.owner.id,
      account,
      brief,
      async p => {
        prompt = p;
        return mockAd().text;
      },
      undefined,
      rules
    );
    assert.equal(
      prompt,
      adPrompt(validateAdAccount(account, rules), validateAdBrief(brief), rules)
    );
    assert.equal(result.strategyBrief, undefined);
    assert.equal(f.s.scopedItems(f.owner.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('S127 accepted shared editor result and source copy stay in the owner client scope', async () => {
  const f = strategyAdFixture();
  try {
    const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]),
      active = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
    const result = await generateStrategyAd(f.s, f.editor.id, f.c.id, f.input, async owner => {
      assert.equal(owner, f.owner.id);
      return mockAd();
    });
    assert.equal(result.clientId, f.c.id);
    assert.equal(f.ads().results(f.owner.id)[0].id, result.id);
    assert.deepEqual(f.ads().results(f.editor.id), []);
    assert.deepEqual(f.s.scopedItems(f.editor.id, null), []);
    assert.equal(f.s.scopedItems(f.owner.id, f.c.id).length, 1);
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(
      () => f.s.withClientAccess(f.editor.id, f.c.id, owner => f.ads().results(owner)),
      /NOT_FOUND/
    );
    assert.equal(f.ads().results(f.owner.id)[0].id, result.id);
  } finally {
    f.s.close();
  }
});
test('S127 cold reconnect generates from the saved selection and another SQLite connection can invalidate late use', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bound-ad-')),
    file = join(dir, 'studio.sqlite'),
    f = strategyAdFixture(file);
  f.s.close();
  const cold = new CoraStore(file),
    other = new CoraStore(file);
  try {
    const first = await generateStrategyAd(cold, f.owner.id, f.c.id, f.input, async () => mockAd()),
      old = JSON.stringify(first);
    await assert.rejects(
      generateStrategyAd(cold, f.owner.id, f.c.id, f.input, async () => {
        strategyAction(other, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, knowledge: [] },
        });
        return mockAd();
      }),
      /STALE_CONTEXT/
    );
    const ads = cold.module('ad-creative', db => new AdCreativeStore(db)).forClient(f.c.id);
    assert.equal(ads.results(f.owner.id).length, 1);
    assert.equal(JSON.stringify(ads.results(f.owner.id)[0]), old);
  } finally {
    cold.close();
    other.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('S127 an unconfirmed client with no strategy schema cannot initialize it through a missing selection', () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('empty@ad.test', 'password123'),
      c = s.clients.save(u.id, { name: '빈 브리프', accent: '#205b4a' }),
      db = s.module('empty-inspector', d => d);
    const before = JSON.stringify(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all()),
      writes = db.prepare('SELECT total_changes() n').get();
    assert.throws(
      () => prepareAdStrategyBinding(s, u.id, c.id, { briefId: 'missing', briefVersion: 1 }),
      /STALE_CONTEXT/
    );
    assert.equal(
      JSON.stringify(db.prepare('SELECT * FROM sqlite_master ORDER BY name').all()),
      before
    );
    assert.deepEqual(db.prepare('SELECT total_changes() n').get(), writes);
  } finally {
    s.close();
  }
});
test('S127 a last synchronous change inside the commit callback still blocks an ad row', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('commit@ad.test', 'password123').id,
      ads = s.module('ad-creative', db => new AdCreativeStore(db));
    let current = true;
    await assert.rejects(
      (ads.generate as unknown as (...args: unknown[]) => Promise<unknown>)(
        u,
        account,
        brief,
        async () => mockAd().text,
        (write: () => unknown) => {
          current = false;
          return write();
        },
        undefined,
        {
          snapshot: frozenBrief(),
          assertCurrent: () => {
            if (!current) throw new Error('STALE_CONTEXT');
          },
        }
      ),
      /STALE_CONTEXT/
    );
    assert.deepEqual(ads.results(u), []);
  } finally {
    s.close();
  }
});
