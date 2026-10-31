import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { portableGeneration, reviewModel } from '@/lib/ai/portable-gateway';
import { generationReceipt, GenerationResponseError } from '@/lib/ai/generation-receipt';
import {
  usageSettlement,
  recordRunUsage,
  recordRunFailureUsage,
  type UsageEvidence,
} from '@/lib/ai/usage-settlement';
import { strategyModule, proposeStrategy } from '@/features/planning/services/strategy';
import { emptyStrategy } from '@/features/planning/services/strategy-model';

// Mock provider only: no network, no real AI. Usage numbers are synthetic.
const key = 'synthetic-not-a-real-key',
  system = 'JSON required';
const usage = {
  prompt_tokens: 900,
  completion_tokens: 40,
  prompt_cache_hit_tokens: 100,
  prompt_cache_miss_tokens: 800,
};
const reply = (
  content: string,
  extra: Record<string, unknown> = {},
  finish = 'stop',
  model = reviewModel
) =>
  new Response(
    JSON.stringify({
      model,
      choices: [{ finish_reason: finish, message: { content } }],
      usage,
      ...extra,
    })
  );
async function inDir(fn: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cora-usage-fail-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
async function failure(fetcher: typeof fetch, dir: string) {
  let calls = 0;
  const counted: typeof fetch = async (...a) => {
    calls++;
    return fetcher(...a);
  };
  const e = await portableGeneration('owner', 'prompt', 'json', system, {
    fetch: counted,
    key,
    cacheDir: dir,
  }).then(
    () => null,
    x => x
  );
  return { e, calls };
}

test('malformed content with valid usage keeps only the provider usage; no text, no retry, no cache', () =>
  inDir(async dir => {
    const { e, calls } = await failure(async () => reply('not json PRIVATE_ANSWER'), dir);
    assert.ok(e instanceof GenerationResponseError);
    assert.equal(calls, 1);
    const r = generationReceipt(e)!;
    assert.equal((r.usage as UsageEvidence).source, 'provider_response');
    assert.equal((r.usage as UsageEvidence).inputTokens, 900);
    assert.equal((r.usage as UsageEvidence).partial, false);
    assert.equal(r.providerCost, undefined);
    assert.ok(!JSON.stringify(r).includes('PRIVATE_ANSWER'));
    assert.deepEqual(readdirSync(dir), []);
  }));

test('cut-off answers are marked partial, other-model usage is not attributed, bare numeric cost gets no currency', () =>
  inDir(async dir => {
    const cut = generationReceipt(
      (await failure(async () => reply('{"a":', {}, 'length'), dir)).e
    )!;
    assert.equal((cut.usage as UsageEvidence).partial, true);
    const other = generationReceipt(
      (await failure(async () => reply('{}', {}, 'stop', 'other-model'), dir)).e
    )!;
    assert.equal(other.usage, undefined);
    const bare = generationReceipt(
      (await failure(async () => reply('bad', { cost: 0.0012 }), dir)).e
    )!;
    assert.equal(bare.providerCost, undefined);
    const named = generationReceipt(
      (
        await failure(
          async () => reply('bad', { cost: { amount: '0.0012', currency: 'USD' } }),
          dir
        )
      ).e
    )!;
    assert.deepEqual(named.providerCost, {
      currency: 'USD',
      amount: '0.0012',
      source: 'provider_response',
    });
    const ok = await portableGeneration('owner', 'p2', 'json', system, {
      fetch: async () => reply('{"ok":true}', { cost: { amount: 0.0012, currency: 'USD' } }),
      key,
      cacheDir: dir,
    });
    assert.deepEqual(ok.providerCost, {
      currency: 'USD',
      amount: '0.0012',
      source: 'provider_response',
    });
  }));

test('reject, timeout and unusable answers bind to their own reserved run; success is never overwritten by a later failure', () =>
  inDir(async dir => {
    const s = new CoraStore(':memory:', {
      moneyBudgetPolicy: {
        version: 1,
        currency: 'KRW',
        monthlyLimitWon: 1000,
        perCallReserveWon: 200,
      },
    });
    try {
      const u = s.signup('fail@synthetic.test', 'synthetic-password'),
        m = usageSettlement(s);
      const runs = ['reject', 'timeout', 'malformed', 'success'].map(t =>
        s.reserveGeneration(u.id, null, t, {})
      );
      const before = s.moneyBudget(u.id).reservedWon;
      const reject = await failure(
        async () => new Response('PRIVATE_PROVIDER_ERROR ' + key, { status: 401 }),
        dir
      );
      const timeout = await failure(async () => {
        throw new DOMException('timed out', 'TimeoutError');
      }, dir);
      const malformed = await failure(async () => reply('not json'), dir);
      for (const [i, f] of [reject, timeout, malformed].entries()) {
        assert.equal(f.calls, 1);
        recordRunFailureUsage(s, u.id, runs[i].id, f.e);
        recordRunFailureUsage(s, u.id, runs[i].id, f.e);
      }
      const ok = await portableGeneration('owner', 'ok', 'json', system, {
        fetch: async () => reply('{"ok":true}'),
        key,
        cacheDir: dir,
      });
      recordRunUsage(s, u.id, runs[3].id, ok);
      recordRunFailureUsage(s, u.id, runs[3].id, new Error('later validation failed'));
      const layer = (i: number) => m.detail(u.id, runs[i].id).layers.usage as UsageEvidence;
      assert.equal(layer(0).source, 'not_reported');
      assert.equal(layer(1).source, 'not_reported');
      assert.equal(layer(2).source, 'provider_response');
      assert.equal(layer(3).inputTokens, 900);
      for (const r of runs) assert.deepEqual(m.detail(u.id, r.id).conflicts, []);
      assert.ok(
        !JSON.stringify(runs.map(r => m.detail(u.id, r.id))).includes('PRIVATE_PROVIDER_ERROR')
      );
      assert.equal(s.moneyBudget(u.id).reservedWon, before);
      assert.equal(
        m.summary(u.id, new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7)).usage
          .providerReported,
        2
      );
    } finally {
      s.close();
    }
  }));

test('strategy path records failure usage on its reserved run without changing the stored receipt contract', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('direction-usage@synthetic.test', 'synthetic-password'),
      c = s.clients.save(u.id, { name: '합성', accent: '#205b4a' }),
      sm = strategyModule(s);
    sm.save(u.id, c.id, 0, {
      ...emptyStrategy(),
      knowledge: [
        {
          id: 'facts',
          title: '합성 자료',
          text: '확인된 관찰 자료를 설명합니다.',
          url: '',
          enabled: true,
        },
      ],
    });
    const evidence = {
      source: 'provider_response',
      provider: 'synthetic-adapter',
      model: 'synthetic-model',
      inputTokens: 10,
      outputTokens: 2,
      cacheHitInputTokens: null,
      cacheMissInputTokens: null,
      partial: false,
    };
    let calls = 0;
    await assert.rejects(
      proposeStrategy(s, u.id, c.id, { requestKey: 'usage-fail', version: 1 }, async () => {
        calls++;
        throw new GenerationResponseError({
          provider: 'synthetic-adapter',
          model: 'synthetic-model',
          cost: null,
          usage: evidence,
        });
      })
    );
    assert.equal(calls, 1);
    const run = s.module(
      'q',
      db =>
        db.prepare("SELECT id FROM work_items WHERE user_id=? AND kind='run'").all(u.id) as {
          id: string;
        }[]
    );
    assert.equal(run.length, 1);
    assert.deepEqual(usageSettlement(s).detail(u.id, run[0].id).layers.usage, evidence);
    await assert.rejects(
      proposeStrategy(s, u.id, c.id, { requestKey: 'usage-fail-2', version: 1 }, async () => {
        throw new Error('AI 연결에 실패했습니다.');
      })
    );
    const runs = s.module(
      'q2',
      db =>
        db
          .prepare("SELECT id FROM work_items WHERE user_id=? AND kind='run' ORDER BY rowid")
          .all(u.id) as { id: string }[]
    );
    assert.equal(
      (usageSettlement(s).detail(u.id, runs[1].id).layers.usage as UsageEvidence).source,
      'not_reported'
    );
  } finally {
    s.close();
  }
});

test('card generation: adapter answers with usage, then card validation fails; usage and provider cost stay on the run', async () => {
  const { generateCards } = await import('@/features/card-editor/services/content-generation');
  const { usageBoundCall } = await import('@/lib/ai/usage-settlement');
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('cards-usage@synthetic.test', 'synthetic-password'),
      m = usageSettlement(s);
    const base = {
      id: 'synthetic-draft',
      idea: '합성 카드',
      brief: { brand: '합성 브랜드', audience: '합성 독자', goal: '합성 목표', accent: '#205b4a' },
      slides: [
        { id: 'a', headline: '1', body: '1' },
        { id: 'b', headline: '2', body: '2' },
        { id: 'c', headline: '3', body: '3' },
      ],
      caption: '',
      workStatus: 'draft',
    };
    const evidence = {
      source: 'provider_response',
      provider: 'deepseek',
      model: 'deepseek-flash',
      inputTokens: 900,
      outputTokens: 40,
      cacheHitInputTokens: 100,
      cacheMissInputTokens: 800,
      partial: false,
    };
    const cost = { currency: 'USD', amount: '0.0012', source: 'provider_response' };
    let calls = 0;
    const adapter = async (_owner: string, _prompt: string, _format: 'text' | 'json') => {
      calls++;
      return {
        text: JSON.stringify({
          slides: [{ headline: '한 장만', body: '장수가 맞지 않는 응답' }],
          caption: 'x',
        }),
        provider: 'deepseek',
        model: 'deepseek-flash',
        cost: null,
        usage: evidence,
        providerCost: cost,
      };
    };
    const run = s.reserveGeneration(u.id, null, 'AI 카드 생성', {});
    let generation: Awaited<ReturnType<typeof adapter>> | undefined;
    await assert.rejects(
      generateCards(base as never, '', undefined, '', async prompt => {
        generation = await usageBoundCall(s, u.id, run.id, adapter)(u.id, prompt, 'json');
        return generation.text;
      }),
      /장수/
    );
    assert.equal(calls, 1);
    assert.ok(generation);
    const d = m.detail(u.id, run.id);
    assert.deepEqual(d.layers.usage, evidence);
    assert.deepEqual(d.layers.provider, cost);
    assert.deepEqual(d.conflicts, []);
    const failing = s.reserveGeneration(u.id, null, 'AI 카드 생성', {});
    await assert.rejects(
      generateCards(
        base as never,
        '',
        undefined,
        '',
        async prompt =>
          (await usageBoundCall(s, u.id, failing.id, async (_prompt: string) => {
            throw new Error('AI 연결에 실패했습니다.');
          })(prompt)) as never
      ),
      /연결/
    );
    assert.equal((m.detail(u.id, failing.id).layers.usage as UsageEvidence).source, 'not_reported');
  } finally {
    s.close();
  }
});
