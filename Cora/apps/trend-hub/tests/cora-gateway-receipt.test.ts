import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { executionHistory, executionStatus } from '../lib/cora/executions';
import { stopExecution } from '../lib/cora/execution-stop';
import {
  preparationModules,
  prepareBatch,
  revisePrepared,
  type PrepGenerator,
} from '../lib/cora/preparation-service';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, proposeCampaign, campaignState } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { releaseDenial } from '../lib/cora/release';
function fixture(database = ':memory:') {
  const s = new CoraStore(database),
    u = s.signup('owner@s9.test', 'synthetic-password'),
    other = s.signup('other@s9.test', 'synthetic-password'),
    editor = s.signup('editor@s9.test', 'synthetic-password');
  const input = {
      name: '합성 자료실',
      audience: '운영자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '교육',
      avoid: '성과 보장',
      accent: '#205b4a',
    },
    c = s.clients.save(u.id, input),
    c2 = s.clients.save(u.id, { ...input, name: '다른 합성 고객사' });
  strategyAction(s, u.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
      knowledge: [
        {
          id: 'fact',
          title: '확인 자료',
          text: '합성 자료실은 질문과 출처를 함께 기록합니다.',
          url: '',
          enabled: true,
        },
      ],
    },
  });
  strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, u.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '출처는 어디서 확인할까?',
      readerQuestion: '무슨 사실을 사용할까?',
      angle: '출처 확인',
      outline: '질문, 확인된 자료, 행동',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const v = campaignAction(s, u.id, c.id, {
    action: 'create',
    requestKey: 'create',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, u.id, c.id, {
    action: 'update',
    id: v.id,
    version: 1,
    stage: 'selected',
    decision: '자료로 답할 수 있다',
    plan,
  }).entry;
  const { p } = preparationModules(s);
  const generate = async () => ({
    text: JSON.stringify({
      candidates: [
        {
          title: '출처 확인 기준',
          reason: '독자 질문',
          sourceIds: ['strategy:' + brief.id + ':fact'],
          slides: [0, 1, 2].map(i => ({ headline: '기준 ' + i, body: '확인된 내용 ' + i })),
          caption: '원문을 확인하세요.',
        },
      ],
    }),
    provider: 'contract-fixture',
    model: 'fixture',
    cost: null,
  });
  return { s, u, other, editor, c, c2, p, brief, plan, selected, generate };
}

import { writeFileSync, chmodSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { generateText } from '../lib/cora/gateway';
import {
  GenerationResponseError,
  generationReceipt,
  formatResponseError,
} from '../lib/cora/generation-receipt';
async function withBridge(payload: unknown, fn: (calls: () => number) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cora-gateway-receipt-')),
    file = join(dir, 'bridge.mjs'),
    log = join(dir, 'calls'),
    old = process.env.CORA_PYTHON;
  const code = [
    '#!' + process.execPath,
    "import {appendFileSync} from 'node:fs';",
    'process.stdin.resume();',
    "process.stdin.on('end',()=>{appendFileSync(" +
      JSON.stringify(log) +
      ",'call\\n');process.stdout.write(" +
      JSON.stringify(JSON.stringify(payload)) +
      ');});',
  ].join('\n');
  writeFileSync(file, code);
  chmodSync(file, 0o700);
  process.env.CORA_PYTHON = file;
  try {
    await fn(() => {
      try {
        return readFileSync(log, 'utf8').trim().split('\n').length;
      } catch {
        return 0;
      }
    });
  } finally {
    if (old === undefined) delete process.env.CORA_PYTHON;
    else process.env.CORA_PYTHON = old;
    rmSync(dir, { recursive: true, force: true });
  }
}
test('Python malformed JSON reports response route only, never answer, retries or invented charge', () => {
  const code = [
    'import sys,types,json,runpy,io',
    "m=types.ModuleType('llmgw')",
    "m.resolve=lambda **kw: ('deepseek','deepseek-flash')",
    "m.list_models=lambda p:['deepseek-flash']",
    'def ask(prompt,**kw):',
    " assert kw['retries']==0 and kw['cache'] is True",
    " return 'PRIVATE_MALFORMED_RESPONSE'",
    'm.ask=ask',
    "sys.modules['llmgw']=m",
    "sys.stdin=io.StringIO(json.dumps({'prompt':'synthetic','system':'synthetic','format':'json'}))",
    "runpy.run_path(sys.argv[1],run_name='__main__')",
  ].join('\n');
  const r = spawnSync('python3', ['-c', code, join(process.cwd(), 'scripts/cora-llm.py')], {
    encoding: 'utf8',
    env: { ...process.env, CORA_LLM_TIER: 'test' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), {
    errorCode: 'AI_OUTPUT_FORMAT',
    provider: 'deepseek',
    model: 'deepseek-flash',
    cost: null,
  });
  assert.doesNotMatch(r.stdout, /PRIVATE_MALFORMED_RESPONSE/);
});
test('gateway rejects malformed answer with bounded metadata but no private payload and one process', async () => {
  await withBridge(
    {
      errorCode: 'AI_OUTPUT_FORMAT',
      provider: 'p'.repeat(100),
      model: 'm'.repeat(160),
      cost: 0,
      private: 'PRIVATE_RESPONSE',
    },
    async calls => {
      let error: unknown;
      try {
        await generateText('synthetic', 'synthetic', 'json');
      } catch (e) {
        error = e;
      }
      assert.ok(error instanceof GenerationResponseError);
      const receipt = generationReceipt(error)!;
      assert.equal(receipt.provider.length, 80);
      assert.equal(receipt.model.length, 120);
      assert.equal(receipt.cost, 0);
      assert.doesNotMatch(JSON.stringify(error), /PRIVATE_RESPONSE/);
      assert.equal(calls(), 1);
    }
  );
});
test('legacy or incomplete metadata errors stay ordinary errors with charge unknown', async () => {
  await withBridge({ errorCode: 'AI_OUTPUT_FORMAT' }, async calls => {
    let error;
    try {
      await generateText('synthetic', 'synthetic', 'json');
    } catch (e) {
      error = e;
    }
    assert.equal((error as Error).message, 'AI_OUTPUT_FORMAT');
    assert.equal(generationReceipt(error), undefined);
    assert.equal(calls(), 1);
  });
  assert.equal(generationReceipt(new Error('PRIVATE_ERROR')), undefined);
  assert.equal(generationReceipt({ receipt: { cost: 10 } }), undefined);
  assert.equal(
    generationReceipt(formatResponseError({ provider: 'p', model: 'm', cost: -1 }))?.cost,
    null
  );
});
test('real gateway rejection records failed batch receipt, no output and no duplicate invocation', async () => {
  const f = fixture();
  try {
    await withBridge(
      {
        errorCode: 'AI_OUTPUT_FORMAT',
        provider: 'fixture',
        model: 'fixture',
        cost: null,
        private: 'PRIVATE_GATEWAY_RESPONSE',
      },
      async calls => {
        const generate: PrepGenerator = (u, prompt) => generateText(u, prompt, 'json');
        await assert.rejects(
          prepareBatch(f.s, f.u.id, f.c.id, 'gateway-bad', { generate }, false, {
            id: f.selected.id,
            version: 2,
          }),
          /AI_OUTPUT_FORMAT/
        );
        const r = f.p.runs(f.u.id, f.c.id)[0],
          v = executionHistory(f.s, f.u.id, f.c.id, { id: r.id }).runs[0];
        assert.equal(r.state, 'failed');
        assert.equal(v.provider, 'fixture');
        assert.equal(v.cost, null);
        assert.ok(v.responseReceiptAt);
        assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
        assert.doesNotMatch(JSON.stringify(r), /PRIVATE_GATEWAY_RESPONSE/);
        const again = await prepareBatch(f.s, f.u.id, f.c.id, 'gateway-bad', { generate }, false, {
          id: f.selected.id,
          version: 2,
        });
        assert.equal(again.reused, true);
        assert.equal(calls(), 1);
      }
    );
  } finally {
    f.s.close();
  }
});
test('gateway response failure for planning retains metadata without saving new plans', async () => {
  const f = fixture();
  try {
    const before = campaignState(f.s, f.u.id, f.c.id).entries;
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.u.id,
        f.c.id,
        { requestKey: 'gateway-plan', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        async () => {
          throw new GenerationResponseError({ provider: 'fixture', model: 'fixture', cost: 0 });
        }
      ),
      /AI_OUTPUT_FORMAT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0];
    assert.equal(r.data.cost, 0);
    assert.ok(r.data.responseReceiptAt);
    assert.deepEqual(campaignState(f.s, f.u.id, f.c.id).entries, before);
  } finally {
    f.s.close();
  }
});
test('gateway response failure for partial edit preserves existing content and memory', async () => {
  const f = fixture();
  try {
    await prepareBatch(f.s, f.u.id, f.c.id, 'original', { generate: f.generate }, false, {
      id: f.selected.id,
      version: 2,
    });
    const item = f.p.items(f.u.id, f.c.id)[0],
      before = f.s.get(f.u.id, item.projectId!)!,
      memory = f.p.memory(f.u.id, f.c.id);
    await assert.rejects(
      revisePrepared(
        f.s,
        f.u.id,
        f.c.id,
        {
          itemId: item.id,
          version: 1,
          target: 'caption',
          scope: 'brand',
          note: '검토한 문장',
          requestKey: 'gateway-revision',
        },
        {
          generate: async () => {
            throw new GenerationResponseError({
              provider: 'fixture',
              model: 'fixture',
              cost: 0.05,
            });
          },
        }
      ),
      /AI_OUTPUT_FORMAT/
    );
    const r = f.p.runs(f.u.id, f.c.id)[0];
    assert.equal(r.data.cost, 0.05);
    assert.ok(r.data.responseReceiptAt);
    assert.deepEqual(f.s.get(f.u.id, item.projectId!), before);
    assert.deepEqual(f.p.memory(f.u.id, f.c.id), memory);
  } finally {
    f.s.close();
  }
});
test('stopped request keeps unknown state and late rejected gateway metadata without applying output', async () => {
  const f = fixture();
  try {
    await withBridge(
      { errorCode: 'AI_OUTPUT_FORMAT', provider: 'fixture', model: 'fixture', cost: null },
      async calls => {
        const pending = prepareBatch(
            f.s,
            f.u.id,
            f.c.id,
            'stop-gateway',
            { generate: (u, prompt) => generateText(u, prompt, 'json') },
            false,
            { id: f.selected.id, version: 2 }
          ),
          failure = assert.rejects(pending, /RUN_STOPPED/),
          run = f.p.runs(f.u.id, f.c.id)[0];
        stopExecution(f.s, f.u.id, { action: 'stop', clientId: f.c.id, id: run.id, confirm: true });
        await failure;
        const after = f.p.runById(f.u.id, f.c.id, run.id)!;
        assert.equal(after.state, 'unknown');
        assert.equal(after.error, 'USER_STOPPED');
        assert.ok(after.data.stoppedReceiptAt);
        assert.ok(after.data.responseReceiptAt);
        assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
        assert.equal(calls(), 1);
      }
    );
  } finally {
    f.s.close();
  }
});
test('expired request keeps original finish time on late gateway format failure', async () => {
  const f = fixture();
  try {
    let reject!: (e: Error) => void,
      clock = Date.now() - 20 * 60000;
    const pending = prepareBatch(
        f.s,
        f.u.id,
        f.c.id,
        'expire-gateway',
        { now: () => clock, generate: () => new Promise((_, r) => (reject = r)) },
        false,
        { id: f.selected.id, version: 2 }
      ),
      failure = assert.rejects(pending, /AI_OUTPUT_FORMAT/),
      run = f.p.runs(f.u.id, f.c.id)[0];
    clock = Date.now();
    f.p.expire(f.u.id, f.c.id, clock);
    const before = f.p.runById(f.u.id, f.c.id, run.id)!;
    reject(new GenerationResponseError({ provider: 'fixture', model: 'fixture', cost: null }));
    await failure;
    const after = f.p.runById(f.u.id, f.c.id, run.id)!;
    assert.equal(after.state, 'unknown');
    assert.equal(after.finishedAt, before.finishedAt);
    assert.equal(after.error, before.error);
    assert.ok(after.data.responseReceiptAt);
    assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
