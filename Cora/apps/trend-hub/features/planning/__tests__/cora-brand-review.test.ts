import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CoraStore } from '@/lib/db/store';
import {
  brandReviewModule,
  brandReviewState,
  brandReviewAction,
  proposeBrandReview,
  manualBrandMemory,
  manualBrandProfile,
} from '@/features/brands/services/brand-review';
import {
  validateBrandReview,
  selectedBrandChanges,
  validateBrandChoices,
  validateManualMemory,
  type ReviewSource,
} from '@/features/brands/services/brand-review-model';
import { extractBrandMemory, brandMemoryPrompt } from '@/features/brands/services/brand-memory';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { converseStrategy } from '@/features/planning/services/strategy-chat';
import { emptyStrategy, blankAnswers } from '@/features/planning/services/strategy-model';
import { backupDatabase, restoreDatabase } from '@/lib/db/database-backup';
const brand = {
  name: '합성 교육 브랜드',
  audience: '실무자',
  goal: '유용한 설명',
  voice: '간결',
  visualRules: '여백',
  pillars: '근거',
  avoid: '성장 보장',
  accent: '#205b4a',
};
const source: ReviewSource = {
  id: 'facts',
  title: '합성 원문',
  text: '독자를 가르치려 하지 않고 차분하게 설명한다. 근거 없는 성장 보장은 하지 않는다.',
  url: '',
  kind: 'knowledge',
};
const result = {
  summary: '원문에서 말투와 피할 표현을 정리했습니다.',
  changes: [
    {
      field: 'voice',
      value: '차분하게 설명한다.',
      reason: '원문에 지정된 말투를 검토합니다.',
      basis: 'source',
      citations: [{ sourceId: source.id, quote: '차분하게 설명한다.' }],
    },
    {
      field: 'avoid',
      value: '근거 없는 성장 보장을 하지 않는다.',
      reason: '기존 성장 보장 금지를 유지합니다.',
      basis: 'source',
      citations: [{ sourceId: source.id, quote: '근거 없는 성장 보장은 하지 않는다.' }],
    },
  ],
  questions: [],
};
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@review.test', 'synthetic-password'),
    other = s.signup('other@review.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  strategyAction(s, owner.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 ' + k])),
      knowledge: [{ ...source, enabled: true }],
    },
  });
  return { s, owner, other, c };
}
const gen = async () => ({
  text: JSON.stringify(result),
  provider: 'fixture',
  model: 'fixture',
  cost: null,
});
const dialogue = { ...source, id: 'chat:sample', kind: 'human_dialogue' as const };
const memory = {
  summary: '말투 요청을 골랐습니다.',
  memories: [
    {
      field: 'voice',
      sourceId: dialogue.id,
      quote: '차분하게 설명한다.',
      reason: '직접 요청한 말투',
    },
  ],
  questions: [],
};
test('extractive memory preserves every existing rule and exact quote, deduplicates without clipping, and accepts no-rule cases', () => {
  const v = extractBrandMemory(memory, [dialogue], brand);
  assert.equal(v.changes[0].value, '간결\n차분하게 설명한다.');
  assert.deepEqual(v.changes[0].citations, [
    { sourceId: dialogue.id, quote: memory.memories[0].quote },
  ]);
  assert.equal(
    extractBrandMemory(memory, [dialogue], { ...brand, voice: '기존 문장\n차분하게 설명한다.' })
      .changes[0].value,
    '기존 문장\n차분하게 설명한다.'
  );
  assert.throws(
    () => extractBrandMemory(memory, [dialogue], { ...brand, voice: '가'.repeat(2000) }),
    /자동으로 자르지/
  );
  assert.deepEqual(
    extractBrandMemory(
      { summary: '명확한 요청 없음', memories: [], questions: ['원하는 말투가 있나요?'] },
      [dialogue],
      brand
    ).changes,
    []
  );
  assert.doesNotMatch(brandMemoryPrompt([dialogue]), /합성 교육 브랜드|실무자|유용한 설명/);
});
test('extractive memory rejects invented or assistant quotes, model-written values, identity fields and duplicate selections', () => {
  const change = (v: Record<string, unknown>) => ({
    ...memory,
    memories: [{ ...memory.memories[0], ...v }],
  });
  assert.throws(
    () => extractBrandMemory(change({ quote: '원문에는 없는 말투입니다.' }), [dialogue], brand),
    /정확한 인용/
  );
  assert.throws(() => extractBrandMemory(memory, [source], brand), /사용자 대화/);
  assert.throws(
    () => extractBrandMemory(change({ value: '모델이 새로 쓴 규칙' }), [dialogue], brand),
    /지원하지/
  );
  assert.throws(
    () => extractBrandMemory(change({ field: 'audience' }), [dialogue], brand),
    /기억 후보/
  );
  assert.throws(
    () =>
      extractBrandMemory(
        { ...memory, memories: [memory.memories[0], memory.memories[0]] },
        [dialogue],
        brand
      ),
    /중복/
  );
  assert.throws(() => extractBrandMemory(result, [dialogue], brand), /지원하지/);
});
test('extractive memory applies only selected rules, audits preserved values, and failed JSON replays without provider retry', async () => {
  const f = setup();
  try {
    const t = (
      await converseStrategy(
        f.s,
        f.owner.id,
        f.c.id,
        { requestKey: 'memory-talk', message: source.text, version: 1, conversationVersion: 0 },
        async () => ({
          text: JSON.stringify({ reply: '검토 후보로 진행합니다.', changes: [], questions: [] }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        })
      )
    ).turn!;
    let calls = 0;
    const input = { kind: 'memory', requestKey: 'extractive', version: 1, brandVersion: 1 };
    const g = async () => {
      calls++;
      return {
        text: JSON.stringify({
          ...memory,
          memories: [{ ...memory.memories[0], sourceId: 'chat:' + t.id }],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      };
    };
    const review = (await proposeBrandReview(f.s, f.owner.id, f.c.id, input, g)).review!;
    const next = review.result!.changes[0].value;
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    brandReviewAction(f.s, f.owner.id, f.c.id, {
      action: 'brand-apply',
      reviewId: review.id,
      revision: review.revision,
      brandVersion: 1,
      changes: [{ field: 'voice', value: next }],
    });
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, '간결\n차분하게 설명한다.');
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.avoid, brand.avoid);
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].applied[0].before, '간결');
    assert.equal((await proposeBrandReview(f.s, f.owner.id, f.c.id, input, g)).replayed, true);
    assert.equal(calls, 1);
    const bad = { ...input, requestKey: 'invalid-json', brandVersion: 2 };
    await assert.rejects(
      proposeBrandReview(f.s, f.owner.id, f.c.id, bad, async () => {
        calls++;
        return { text: 'broken JSON', provider: 'fixture', model: 'fixture', cost: null };
      }),
      /형식/
    );
    const replay = (await proposeBrandReview(f.s, f.owner.id, f.c.id, bad, g)).review!;
    assert.equal(replay.errorCode, 'AI_OUTPUT_FORMAT');
    assert.match(replay.errorDetail!, /자동 복구/);
    assert.equal(calls, 2);
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { ...bad, requestKey: 'gateway-invalid-json' },
        async () => {
          throw new Error('AI_OUTPUT_FORMAT');
        }
      ),
      /형식/
    );
    assert.match(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].errorDetail!, /JSON 응답/);
  } finally {
    f.s.close();
  }
});
const send = (f: ReturnType<typeof setup>, key = 'one', generate = gen) =>
  proposeBrandReview(
    f.s,
    f.owner.id,
    f.c.id,
    { requestKey: key, kind: 'profile', version: 1, brandVersion: f.c.version },
    generate
  );
test('source-backed profile proposal stores immutable source snapshot without changing rules, facts or confirmed brief', async () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const before = strategyState(f.s, f.owner.id, f.c.id);
    const t = (await send(f)).review!;
    assert.equal(t.status, 'succeeded');
    assert.equal(t.result?.changes.length, 2);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
    assert.equal(t.sources[0].text, source.text);
    assert.equal(f.s.generationCount(f.owner.id), 1);
  } finally {
    f.s.close();
  }
});
test('selective human editing applies once with rule history and before/after audit, preserving facts and old brief', async () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const before = strategyState(f.s, f.owner.id, f.c.id),
      t = (await send(f)).review!;
    const input = {
      action: 'brand-apply',
      reviewId: t.id,
      revision: t.revision,
      brandVersion: 1,
      changes: [{ field: 'voice', value: '사람이 고친 차분한 설명' }],
    };
    const v = brandReviewAction(f.s, f.owner.id, f.c.id, input);
    assert.equal(v.review.appliedVersion, 2);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.avoid, brand.avoid);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, '사람이 고친 차분한 설명');
    assert.equal(f.s.clients.history(f.owner.id, f.c.id).length, 2);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).profile, before.profile);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).briefs, before.briefs);
    assert.equal(v.review.applied[0].before, '간결');
    assert.equal(brandReviewAction(f.s, f.owner.id, f.c.id, input).replayed, true);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 2);
    assert.throws(
      () =>
        brandReviewAction(f.s, f.owner.id, f.c.id, {
          ...input,
          changes: [{ field: 'voice', value: '다른 수정' }],
        }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('fabricated quotations, unsupported fields/actions, duplicate fields and memory identity changes fail closed', () => {
  assert.throws(
    () =>
      validateBrandReview(
        {
          ...result,
          changes: [
            {
              ...result.changes[0],
              citations: [{ sourceId: 'facts', quote: '없는 문장을 지어냈다.' }],
            },
          ],
        },
        [source],
        'profile'
      ),
    /원문/
  );
  assert.throws(
    () => validateBrandReview({ ...result, publish: true }, [source], 'profile'),
    /지원하지/
  );
  assert.throws(
    () =>
      validateBrandReview(
        { ...result, changes: [result.changes[0], result.changes[0]] },
        [source],
        'profile'
      ),
    /중복/
  );
  assert.throws(
    () =>
      validateBrandReview(
        { ...result, changes: [{ ...result.changes[0], field: 'name' }] },
        [source],
        'memory'
      ),
    /기억/
  );
  assert.throws(
    () =>
      selectedBrandChanges(
        [{ field: 'goal', value: '제안하지 않은 변경' }],
        validateBrandReview(result, [source], 'profile')
      ),
    /제안하지/
  );
  assert.throws(
    () =>
      validateBrandReview(
        { ...result, changes: [{ ...result.changes[0], field: 'accent', value: 'purple' }] },
        [source],
        'profile'
      ),
    /색상/
  );
  assert.deepEqual(
    validateBrandReview(
      { ...result, changes: [], questions: ['말투를 확정할까요?'] },
      [source],
      'profile'
    ).changes,
    []
  );
});
test('review access is owner/client scoped including shared editor, foreign client and revoked grants', async () => {
  const f = setup();
  try {
    const t = (await send(f)).review!,
      member = f.s.team.invite(f.owner.id, f.other.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.other.id, member.id, true, member.version);
    assert.throws(() => brandReviewState(f.s, f.other.id, f.c.id), /소유자/);
    assert.throws(
      () =>
        brandReviewAction(f.s, f.other.id, f.c.id, {
          action: 'brand-dismiss',
          reviewId: t.id,
          revision: t.revision,
        }),
      /소유자/
    );
    const other = f.s.clients.save(f.owner.id, { ...brand, name: '별도 고객' });
    assert.equal(brandReviewState(f.s, f.owner.id, other.id).reviews.length, 0);
    assert.throws(
      () =>
        brandReviewAction(f.s, f.owner.id, other.id, {
          action: 'brand-dismiss',
          reviewId: t.id,
          revision: t.revision,
        }),
      /NOT_FOUND/
    );
    f.s.team.remove(f.owner.id, member.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => brandReviewState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('successful and failed request replay never calls AI again; missing sources consume no generation', async () => {
  const f = setup();
  try {
    let calls = 0;
    const g = async () => {
      calls++;
      return gen();
    };
    await send(f, 'replay', g);
    assert.equal((await send(f, 'replay', g)).replayed, true);
    assert.equal(calls, 1);
    await assert.rejects(
      send(f, 'fail', async () => {
        calls++;
        throw new Error('SECRET_PROVIDER_ERROR');
      }),
      /자동 재시도/
    );
    const failed = (await send(f, 'fail', g)).review!;
    assert.equal(failed.errorCode, 'AI_FAILED');
    assert.ok(!JSON.stringify(failed).includes('SECRET'));
    assert.equal(calls, 2);
    const other = f.s.clients.save(f.owner.id, { ...brand, name: '자료 없는 고객' });
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        other.id,
        { kind: 'profile', requestKey: 'none', version: 0, brandVersion: 1 },
        g
      ),
      /자료/
    );
    assert.equal(calls, 2);
  } finally {
    f.s.close();
  }
});
test('newer profile/rules cannot be overwritten by old review or late AI output', async () => {
  for (const changeBrand of [false, true]) {
    const f = setup();
    try {
      const t = (await send(f)).review!;
      if (changeBrand) f.s.clients.save(f.owner.id, { ...brand, voice: '새 규칙' }, f.c.id, 1);
      else
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: emptyStrategy(),
        });
      assert.throws(
        () =>
          brandReviewAction(f.s, f.owner.id, f.c.id, {
            action: 'brand-apply',
            reviewId: t.id,
            revision: t.revision,
            brandVersion: changeBrand ? 2 : 1,
            changes: [{ field: 'voice', value: '낡은 변경' }],
          }),
        /CONFLICT/
      );
      brandReviewAction(f.s, f.owner.id, f.c.id, {
        action: 'brand-dismiss',
        reviewId: t.id,
        revision: t.revision,
      });
      assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].decision, 'dismissed');
    } finally {
      f.s.close();
    }
  }
  const f = setup();
  try {
    await assert.rejects(
      send(f, 'late', async () => {
        f.s.clients.save(f.owner.id, { ...brand, voice: '최신' }, f.c.id, 1);
        return gen();
      }),
      /STALE_CONTEXT/
    );
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].status, 'stale');
  } finally {
    f.s.close();
  }
});
test('rules, history and review audit roll back together when a transaction fails after saving brand', async () => {
  const f = setup();
  try {
    const t = (await send(f)).review!,
      m = brandReviewModule(f.s),
      update = m.update.bind(m);
    m.update = () => {
      throw new Error('INJECTED_AFTER_BRAND_SAVE');
    };
    assert.throws(
      () =>
        brandReviewAction(f.s, f.owner.id, f.c.id, {
          action: 'brand-apply',
          reviewId: t.id,
          revision: t.revision,
          brandVersion: 1,
          changes: [{ field: 'voice', value: '롤백 대상' }],
        }),
      /INJECTED/
    );
    m.update = update;
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, '간결');
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.equal(f.s.clients.history(f.owner.id, f.c.id).length, 1);
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].decision, 'pending');
    f.s.clients.save(f.owner.id, { ...brand, voice: '독립 저장' }, f.c.id, 1);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 2);
  } finally {
    f.s.close();
  }
});
test('memory prompt uses human dialogue only, excludes assistant recommendation and internal client identity', async () => {
  const f = setup();
  try {
    await converseStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      {
        requestKey: 'talk',
        message: '차분하게 설명한다. 과도한 판매 문구는 빼 주세요.',
        version: 1,
        conversationVersion: 0,
      },
      async () => ({
        text: JSON.stringify({
          reply: 'PRIVATE_ASSISTANT_RECOMMENDATION',
          changes: [],
          questions: [],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })
    );
    let prompt = '';
    const v = await proposeBrandReview(
      f.s,
      f.owner.id,
      f.c.id,
      { kind: 'memory', requestKey: 'memory', version: 1, brandVersion: 1 },
      async (_owner, p) => {
        prompt = p;
        const id = JSON.parse(p.split('입력:')[1]).sources[0].id;
        return {
          text: JSON.stringify({
            summary: '사용자 말투 요청',
            memories: [
              {
                field: 'voice',
                sourceId: id,
                quote: '차분하게 설명한다.',
                reason: '직접 요청한 말투',
              },
            ],
            questions: [],
          }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        };
      }
    );
    assert.equal(v.review?.kind, 'memory');
    assert.equal(v.review?.contract, 'extractive-memory-v1');
    assert.equal(v.review?.result?.changes[0].value, '간결\n차분하게 설명한다.');
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, '간결');
    assert.match(prompt, /과도한 판매/);
    assert.doesNotMatch(prompt, /PRIVATE_ASSISTANT_RECOMMENDATION/);
    assert.doesNotMatch(prompt, new RegExp(f.c.workspaceId));
    assert.doesNotMatch(prompt, new RegExp(f.c.id));
  } finally {
    f.s.close();
  }
});
test('shared call lease rejects concurrent generation and ten-call cap rejects network before invocation', async () => {
  const f = setup();
  try {
    let resolve = () => {},
      called = false;
    const waiting = new Promise<void>(r => (resolve = r)),
      first = send(f, 'running', async () => {
        await waiting;
        return gen();
      });
    await new Promise(r => setTimeout(r, 0));
    assert.equal((await send(f, 'running')).review?.status, 'running');
    await assert.rejects(
      send(f, 'another', async () => {
        called = true;
        return gen();
      }),
      /진행 중/
    );
    assert.equal(called, false);
    resolve();
    await first;
    for (let i = 1; i < 10; i++) await send(f, 'call' + i);
    await assert.rejects(
      send(f, 'overflow', async () => {
        called = true;
        return gen();
      }),
      /하루 호출/
    );
    assert.equal(called, false);
  } finally {
    f.s.close();
  }
});
test('interrupted review cannot be revived by late output; replay retains failed evidence', async () => {
  const f = setup();
  try {
    let resolve = () => {};
    const wait = new Promise<void>(r => (resolve = r)),
      first = send(f, 'interrupted', async () => {
        await wait;
        return gen();
      });
    await new Promise(r => setTimeout(r, 0));
    f.s.module('review-aging', db => {
      db.prepare('UPDATE brand_reviews SET created=?').run(
        new Date(Date.now() - 180001).toISOString()
      );
      return {};
    });
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].errorCode, 'INTERRUPTED');
    resolve();
    await assert.rejects(first, /STALE_CONTEXT/);
    assert.equal((await send(f, 'interrupted')).review?.status, 'failed');
  } finally {
    f.s.close();
  }
});
test('review source snapshots and selected brand history survive offline backup and restore', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-brand-review-')),
    f = setup(path.join(dir, 'db.sqlite'));
  try {
    const t = (await send(f)).review!;
    brandReviewAction(f.s, f.owner.id, f.c.id, {
      action: 'brand-apply',
      reviewId: t.id,
      revision: t.revision,
      brandVersion: 1,
      changes: [{ field: 'voice', value: '검수된 말투' }],
    });
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const s = new CoraStore(path.join(dir, 'restored/studio.sqlite'));
    try {
      assert.deepEqual(
        brandReviewState(s, f.owner.id, f.c.id),
        brandReviewState(f.s, f.owner.id, f.c.id)
      );
      assert.equal(s.clients.get(f.owner.id, f.c.id)?.voice, '검수된 말투');
    } finally {
      s.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('tab recovery keeps unfinished whitespace and partial color while production application rejects them', () => {
  const local = {
    review: [
      { field: 'accent', value: '#20', selected: false },
      { field: 'voice', value: ' ', selected: true },
    ],
  };
  assert.deepEqual(validateBrandChoices(local), local);
  assert.throws(
    () =>
      selectedBrandChanges(
        [{ field: 'voice', value: ' ' }],
        validateBrandReview(result, [source], 'profile')
      ),
    /내용/
  );
  assert.throws(
    () => validateBrandChoices({ review: [{ field: 'secret', value: 'x', selected: true }] }),
    /필드/
  );
});
test('memory scope failure keeps a safe actionable validation reason without accepting fields or leaking provider errors', async () => {
  const f = setup();
  try {
    await converseStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      { requestKey: 'talk', message: source.text, version: 1, conversationVersion: 0 },
      async () => ({
        text: JSON.stringify({ reply: '질문', changes: [], questions: [] }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })
    );
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { kind: 'memory', requestKey: 'invalid-memory', version: 1, brandVersion: 1 },
        async () => ({
          text: JSON.stringify({
            summary: '범위 위반',
            memories: [
              {
                field: 'audience',
                sourceId: 'chat:unknown',
                quote: '차분하게 설명한다.',
                reason: '범위 위반',
              },
            ],
            questions: [],
          }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        })
      ),
      /형식/
    );
    const t = brandReviewState(f.s, f.owner.id, f.c.id).reviews[0];
    assert.equal(t.errorDetail, '기억 후보로 변경할 수 없는 필드입니다.');
    assert.equal(t.result, null);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
  } finally {
    f.s.close();
  }
});
test('latest twenty display retains all one hundred source/audit records for owner export, and cap fails atomically', () => {
  const f = setup();
  try {
    const m = brandReviewModule(f.s);
    for (let i = 0; i < 100; i++)
      f.s.withClientAccess(f.owner.id, f.c.id, owner => {
        const t = m.start(owner, f.c.id, {
          requestKey: 'record' + i,
          kind: 'profile',
          profileVersion: 1,
          brandVersion: 1,
          sources: [source],
        });
        m.update(owner, f.c.id, {
          ...t,
          status: 'succeeded',
          result: validateBrandReview(result, [source], 'profile'),
        });
      });
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews.length, 20);
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id, true).reviews.length, 100);
    assert.throws(
      () =>
        f.s.withClientAccess(f.owner.id, f.c.id, owner =>
          m.start(owner, f.c.id, {
            requestKey: 'excess',
            kind: 'profile',
            profileVersion: 1,
            brandVersion: 1,
            sources: [source],
          })
        ),
      /기록 한도/
    );
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id, true).reviews.length, 100);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('human dialogue memory works without generation, needs a real user quote and applies only after review', async () => {
  const f = setup();
  try {
    const t = (
      await converseStrategy(
        f.s,
        f.owner.id,
        f.c.id,
        { requestKey: 'talk', message: source.text, version: 1, conversationVersion: 0 },
        async () => ({
          text: JSON.stringify({ reply: 'AI_PRIVATE_NOT_USER', changes: [], questions: [] }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        })
      )
    ).turn!;
    const input = {
      requestKey: 'manual',
      sourceId: 'chat:' + t.id,
      field: 'avoid',
      quote: '근거 없는 성장 보장은 하지 않는다.',
      value: '기존 성장 보장 금지와 과장 표현 금지',
      version: 1,
      brandVersion: 1,
    };
    const count = f.s.generationCount(f.owner.id),
      v = manualBrandMemory(f.s, f.owner.id, f.c.id, input);
    assert.equal(v.review.method, 'human');
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { kind: 'memory', requestKey: 'manual', version: 1, brandVersion: 1 },
        async () => {
          throw new Error('MUST_NOT_CALL_PROVIDER');
        }
      ),
      /작성 방식/
    );
    assert.equal(f.s.generationCount(f.owner.id), count);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.equal(manualBrandMemory(f.s, f.owner.id, f.c.id, input).replayed, true);
    assert.throws(
      () =>
        manualBrandMemory(f.s, f.owner.id, f.c.id, {
          ...input,
          requestKey: 'badquote',
          quote: 'AI_PRIVATE_NOT_USER',
        }),
      /원문/
    );
    assert.throws(
      () =>
        manualBrandMemory(f.s, f.owner.id, f.c.id, {
          ...input,
          requestKey: 'badfield',
          field: 'goal',
        }),
      /기억/
    );
    assert.throws(() => manualBrandMemory(f.s, f.other.id, f.c.id, input), /NOT_FOUND/);
    assert.throws(
      () =>
        manualBrandMemory(f.s, f.owner.id, f.c.id, { ...input, requestKey: 'stale', version: 0 }),
      /CONFLICT/
    );
    brandReviewAction(f.s, f.owner.id, f.c.id, {
      action: 'brand-apply',
      reviewId: v.review.id,
      revision: v.review.revision,
      brandVersion: 1,
      changes: [{ field: 'avoid', value: input.value }],
    });
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.avoid, input.value);
    assert.equal(f.s.generationCount(f.owner.id), count);
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).dialogueSources[0].text, source.text);
  } finally {
    f.s.close();
  }
});
test('manual dialogue memory local recovery preserves incomplete input and rejects disallowed identity changes', () => {
  const v = { sourceId: '', field: 'avoid' as const, quote: ' 不완성 ', value: '  ' };
  assert.deepEqual(validateManualMemory(v), v);
  assert.throws(() => validateManualMemory({ ...v, field: 'audience' }), /형식/);
  assert.throws(() => validateManualMemory({ ...v, quote: 'x'.repeat(701) }), /형식/);
});

const humanInput = {
  requestKey: 'source-human',
  sourceId: source.id,
  field: 'voice',
  quote: '차분하게 설명한다.',
  value: '간결\n차분하게 설명한다.',
  version: 1,
  brandVersion: 1,
};
test('human knowledge candidate requires selected saved source and applies separately without generation or brief changes', () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const before = strategyState(f.s, f.owner.id, f.c.id),
      count = f.s.generationCount(f.owner.id);
    const v = manualBrandProfile(f.s, f.owner.id, f.c.id, humanInput);
    assert.equal(v.review.kind, 'profile');
    assert.equal(v.review.method, 'human');
    assert.equal(v.review.sources[0].text, source.text);
    assert.equal(v.review.result?.changes[0].basis, 'source');
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.equal(f.s.generationCount(f.owner.id), count);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
    assert.equal(manualBrandProfile(f.s, f.owner.id, f.c.id, humanInput).replayed, true);
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews.length, 1);
    brandReviewAction(f.s, f.owner.id, f.c.id, {
      action: 'brand-apply',
      reviewId: v.review.id,
      revision: v.review.revision,
      brandVersion: 1,
      changes: [{ field: 'voice', value: humanInput.value }],
    });
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, humanInput.value);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.avoid, brand.avoid);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).briefs, before.briefs);
    assert.equal(f.s.generationCount(f.owner.id), count);
  } finally {
    f.s.close();
  }
});
test('human knowledge candidate rejects invented, unselected, foreign and obsolete inputs without a candidate or call', () => {
  const f = setup();
  try {
    for (const patch of [
      { sourceId: 'foreign' },
      { quote: '없는 자료 원문이다.' },
      { field: 'accent', value: 'invalid' },
      { version: 0 },
      { brandVersion: 0 },
    ])
      assert.throws(() => manualBrandProfile(f.s, f.owner.id, f.c.id, { ...humanInput, ...patch }));
    const member = f.s.team.invite(f.owner.id, f.other.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.other.id, member.id, true, member.version);
    assert.throws(() => manualBrandProfile(f.s, f.other.id, f.c.id, humanInput), /소유자/);
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...emptyStrategy(), knowledge: [{ ...source, enabled: false }] },
    });
    assert.throws(
      () => manualBrandProfile(f.s, f.owner.id, f.c.id, { ...humanInput, version: 2 }),
      /선택/
    );
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews.length, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('human source drafts support identity and color fields while dialogue memory remains limited and request keys cannot change methods', async () => {
  const f = setup();
  try {
    const v = manualBrandProfile(f.s, f.owner.id, f.c.id, {
      ...humanInput,
      field: 'name',
      value: '사람이 확인할 후보 이름',
    });
    assert.equal(v.review.result?.changes[0].field, 'name');
    assert.throws(
      () => manualBrandProfile(f.s, f.owner.id, f.c.id, { ...humanInput, value: '다른 후보' }),
      /CONFLICT/
    );
    let calls = 0;
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { kind: 'profile', requestKey: humanInput.requestKey, version: 1, brandVersion: 1 },
        async () => {
          calls++;
          return gen();
        }
      ),
      /작성 방식/
    );
    assert.equal(calls, 0);
    assert.equal(validateManualMemory({ ...humanInput, field: 'name' }, 'profile').field, 'name');
    assert.throws(() => validateManualMemory({ ...humanInput, field: 'name' }), /복구/);
    assert.throws(
      () => validateManualMemory({ ...humanInput, field: '__proto__' }, 'profile'),
      /복구/
    );
    const color = manualBrandProfile(f.s, f.owner.id, f.c.id, {
      ...humanInput,
      requestKey: 'color',
      field: 'accent',
      value: '#aabbcc',
    });
    assert.equal(color.review.result?.changes[0].value, '#aabbcc');
  } finally {
    f.s.close();
  }
});
test('source changes preserve a human candidate snapshot but block old application; distinct clients cannot reuse it', () => {
  const f = setup();
  try {
    const v = manualBrandProfile(f.s, f.owner.id, f.c.id, humanInput),
      other = f.s.clients.save(f.owner.id, { ...brand, name: '별도 고객' });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: {
        ...emptyStrategy(),
        knowledge: [{ ...source, text: '새롭게 바뀐 원문이다.', enabled: true }],
      },
    });
    assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].sources[0].text, source.text);
    const apply = {
      action: 'brand-apply',
      reviewId: v.review.id,
      revision: v.review.revision,
      brandVersion: 1,
      changes: [{ field: 'voice', value: humanInput.value }],
    };
    assert.throws(() => brandReviewAction(f.s, f.owner.id, f.c.id, apply), /CONFLICT/);
    assert.throws(() => brandReviewAction(f.s, f.owner.id, other.id, apply), /NOT_FOUND/);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
  } finally {
    f.s.close();
  }
});
test('human candidate creation is atomic even if candidate status write fails', () => {
  const f = setup();
  try {
    const m = brandReviewModule(f.s),
      update = m.update.bind(m);
    m.update = () => {
      throw new Error('INJECTED_STATUS_FAILURE');
    };
    assert.throws(() => manualBrandProfile(f.s, f.owner.id, f.c.id, humanInput), /INJECTED/);
    m.update = update;
    assert.equal(m.list(f.owner.id, f.c.id).length, 0);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});

test('AI profile refuses unrelated citations for sales/customer figures in source and suggestion values', async () => {
  for (const basis of ['source', 'suggestion'])
    for (const value of [
      '매출 1억원을 기록한 브랜드',
      '누적 고객 1,000명을 확보한 브랜드',
      '유료 사용자 250명에게 제공하는 서비스',
    ]) {
      const f = setup();
      try {
        const bad = {
          ...result,
          changes: [{ ...result.changes[0], field: 'audience', value, basis }],
        };
        let calls = 0;
        await assert.rejects(
          send(f, 'numeric-' + basis, async () => {
            calls++;
            return { ...(await gen()), text: JSON.stringify(bad) };
          }),
          /형식/
        );
        const t = brandReviewState(f.s, f.owner.id, f.c.id).reviews[0];
        assert.equal(t.status, 'failed');
        assert.equal(t.errorCode, 'AI_OUTPUT_FORMAT');
        assert.match(t.errorDetail!, /매출|고객|수치/);
        assert.equal(t.result, null);
        assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
        assert.equal(calls, 1);
        assert.equal(
          (
            await send(f, 'numeric-' + basis, async () => {
              throw new Error('MUST_NOT_RETRY');
            })
          ).replayed,
          true
        );
      } finally {
        f.s.close();
      }
    }
});
test('AI profile summary and reasons cannot introduce uncited quantitative facts while questions stay questions', async () => {
  for (const patch of [
    { summary: '매출 9억원을 달성했습니다.' },
    {
      changes: [
        { ...result.changes[0], reason: '고객 5,000명을 확보한 브랜드에 맞는 말투입니다.' },
      ],
    },
  ]) {
    const f = setup();
    try {
      await assert.rejects(
        send(f, 'numeric-summary', async () => ({
          ...(await gen()),
          text: JSON.stringify({ ...result, ...patch }),
        })),
        /형식/
      );
      assert.equal(brandReviewState(f.s, f.owner.id, f.c.id).reviews[0].result, null);
    } finally {
      f.s.close();
    }
  }
  const f = setup();
  try {
    const v = (
      await send(f, 'numeric-question', async () => ({
        ...(await gen()),
        text: JSON.stringify({ ...result, questions: ['매출 1억원 목표를 확정했나요?'] }),
      }))
    ).review!;
    assert.equal(v.status, 'succeeded');
  } finally {
    f.s.close();
  }
});
test('AI numeric support must be in attached exact quote, preserves source text, and does not certify its truth', async () => {
  const f = setup();
  try {
    const text =
      '합성 예제입니다. 매출 2억원, 누적 고객 120명을 가정한 자료이며 실제 실적이 아닙니다.';
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...emptyStrategy(), knowledge: [{ ...source, text, enabled: true }] },
    });
    const input = { requestKey: 'cited-numeric', kind: 'profile', version: 2, brandVersion: 1 };
    let prompt = '';
    const valid = {
      summary: '자료에 적힌 가정 검수',
      changes: [
        {
          field: 'audience',
          value: '누적 고객 120명을 가정한 예제',
          reason: '원문 가정만 인용',
          basis: 'source',
          citations: [{ sourceId: source.id, quote: text }],
        },
      ],
      questions: [],
    };
    const g = async (_owner: string, p: string) => {
      prompt = p;
      return { ...(await gen()), text: JSON.stringify(valid) };
    };
    const v = (await proposeBrandReview(f.s, f.owner.id, f.c.id, input, g)).review!;
    assert.equal(v.status, 'succeeded');
    assert.equal(v.sources[0].text, text);
    assert.equal(v.result?.changes[0].value, valid.changes[0].value);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
    assert.match(prompt, /자료에 없는 가격\/성과\/매출\/고객\/사실/);
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { ...input, requestKey: 'wrong-numeric' },
        async () => ({
          ...(await gen()),
          text: JSON.stringify({
            ...valid,
            changes: [{ ...valid.changes[0], value: '누적 고객 999명을 확보한 브랜드' }],
          }),
        })
      ),
      /형식/
    );
    await assert.rejects(
      proposeBrandReview(
        f.s,
        f.owner.id,
        f.c.id,
        { ...input, requestKey: 'outside-quote' },
        async () => ({
          ...(await gen()),
          text: JSON.stringify({
            ...valid,
            changes: [
              {
                ...valid.changes[0],
                citations: [{ sourceId: source.id, quote: '합성 예제입니다.' }],
              },
            ],
          }),
        })
      ),
      /형식/
    );
  } finally {
    f.s.close();
  }
});
test('numeric profile checks retain human editing and nonfinancial/count recommendations', async () => {
  const f = setup();
  try {
    const v = (
      await send(f, 'ordinary-numeric', async () => ({
        ...(await gen()),
        text: JSON.stringify({
          ...result,
          changes: [
            {
              ...result.changes[0],
              value: '20대 독자에게 주 3회 차분한 설명을 제안한다.',
              basis: 'suggestion',
            },
          ],
        }),
      }))
    ).review!;
    assert.equal(v.status, 'succeeded');
    const human = manualBrandProfile(f.s, f.owner.id, f.c.id, {
      ...humanInput,
      requestKey: 'human-numeric',
      field: 'goal',
      value: '매출 1억원 목표를 사람이 검수할 후보',
    });
    assert.equal(human.review.method, 'human');
    assert.equal(human.review.status, 'succeeded');
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.version, 1);
  } finally {
    f.s.close();
  }
});

test('numeric evidence matcher covers decimal currency, scaled counts and count-before-customer without joining other citations', async () => {
  const examples = [
    '매출 2.5억원',
    '매출액 10,000원',
    'revenue 20 USD',
    'sales 15%',
    '누적 고객 1만명',
    '회원 25명',
    '100명의 고객',
  ];
  for (const claim of examples) {
    const f = setup();
    try {
      const text = claim + '을 가정한 합성 원문입니다.';
      strategyAction(f.s, f.owner.id, f.c.id, {
        action: 'save',
        version: 1,
        draft: { ...emptyStrategy(), knowledge: [{ ...source, text, enabled: true }] },
      });
      const valid = {
        ...result,
        changes: [
          {
            ...result.changes[0],
            value: claim + '을 가정한 합성 후보',
            citations: [{ sourceId: source.id, quote: text }],
          },
        ],
      };
      const input = { requestKey: 'supported', kind: 'profile', version: 2, brandVersion: 1 };
      assert.equal(
        (
          await proposeBrandReview(f.s, f.owner.id, f.c.id, input, async () => ({
            ...(await gen()),
            text: JSON.stringify(valid),
          }))
        ).review?.status,
        'succeeded'
      );
      const unrelated = {
        ...result,
        changes: [
          {
            ...result.changes[0],
            value: claim + '을 가정한 후보',
            citations: [{ sourceId: source.id, quote: '가정한 합성 원문입니다.' }],
          },
        ],
      };
      await assert.rejects(
        proposeBrandReview(
          f.s,
          f.owner.id,
          f.c.id,
          { ...input, requestKey: 'unsupported' },
          async () => ({ ...(await gen()), text: JSON.stringify(unrelated) })
        ),
        /형식/
      );
    } finally {
      f.s.close();
    }
  }
});
