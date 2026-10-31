import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { portableGeneration, reviewModel } from '../lib/cora/portable-gateway';
import { generationReceipt } from '../lib/cora/generation-receipt';
import { generateText } from '../lib/cora/gateway';
import { isCoraGuidePath, isCoraPublicPath } from '../lib/cora/legacy-access';
import { releaseDenial } from '../lib/cora/release';
const key = 'synthetic-not-a-real-key',
  system = 'JSON required; supplied facts only';
test('only the three public handoff assets are readable without opening archived modules or writable paths', () => {
  for (const p of [
    '/cora-guide/service.html',
    '/cora-guide/usage.md',
    '/cora-guide/feedback.html',
  ]) {
    assert.equal(isCoraPublicPath(p), true);
    for (const m of ['GET', 'HEAD']) assert.equal(releaseDenial(p, m, undefined, 'focused'), null);
    for (const m of ['POST', 'DELETE']) assert.ok(releaseDenial(p, m, undefined, 'focused'));
  }
  for (const p of [
    '/cora-guide/private.env',
    '/cora-guide/service.html/anything',
    '/cora-guide/../data/cora-review/studio.sqlite',
    '/api/cora/video',
  ]) {
    assert.equal(isCoraGuidePath(p), false);
    assert.ok(releaseDenial(p, 'GET', undefined, 'focused'));
  }
});
const response = (content = '{"ok":true}', finish = 'stop', model = reviewModel) =>
  new Response(
    JSON.stringify({ model, choices: [{ finish_reason: finish, message: { content } }] })
  );
async function fixture(fn: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), 'cora-portable-'));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('portable gateway uses verified cheap route once and caches per owner and credential', () =>
  fixture(async dir => {
    let calls = 0;
    const fetcher: typeof fetch = async (url, options) => {
      calls++;
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(options?.redirect, 'error');
      assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer ' + key);
      const p = JSON.parse(String(options?.body));
      assert.equal(p.model, 'deepseek-flash');
      assert.equal(p.temperature, 0);
      assert.deepEqual(p.thinking, { type: 'disabled' });
      assert.deepEqual(p.response_format, { type: 'json_object' });
      return response();
    };
    const opts = { fetch: fetcher, key, cacheDir: dir };
    const a = await portableGeneration('owner', 'prompt', 'json', system, opts);
    assert.equal(a.cost, null);
    assert.equal(a.usage.source, 'not_reported');
    const cached = await portableGeneration('owner', 'prompt', 'json', system, opts);
    assert.deepEqual({ ...cached, usage: undefined }, { ...a, usage: undefined });
    assert.equal(cached.usage.source, 'local_cache');
    assert.equal(cached.usage.inputTokens, null);
    assert.equal(calls, 1);
    await portableGeneration('other-owner', 'prompt', 'json', system, opts);
    assert.equal(calls, 2);
    await portableGeneration('owner', 'prompt', 'json', system, {
      ...opts,
      key: 'another-synthetic-key',
      fetch: async () => {
        calls++;
        return response();
      },
    });
    assert.equal(calls, 3);
  }));
test('provider rejection is redacted and never retried or cached', () =>
  fixture(async dir => {
    let calls = 0;
    await assert.rejects(
      portableGeneration('owner', 'prompt', 'json', system, {
        key,
        cacheDir: dir,
        fetch: async () => {
          calls++;
          return new Response('PRIVATE_PROVIDER_ERROR ' + key, { status: 401 });
        },
      }),
      e => {
        assert.doesNotMatch(String(e), /PRIVATE_PROVIDER_ERROR|synthetic-not-a-real-key/);
        return true;
      }
    );
    assert.equal(calls, 1);
  }));
test('invalid JSON response keeps route receipt with no answer and no JSON repair', () =>
  fixture(async dir => {
    let calls = 0,
      error;
    try {
      await portableGeneration('owner', 'prompt', 'json', system, {
        key,
        cacheDir: dir,
        fetch: async () => {
          calls++;
          return response('```json\n{"ok":true}\n```');
        },
      });
    } catch (e) {
      error = e;
    }
    assert.equal((error as Error).message, 'AI_OUTPUT_FORMAT');
    const r = generationReceipt(error)!;
    assert.deepEqual(
      { provider: r.provider, model: r.model, cost: r.cost },
      { provider: 'deepseek', model: 'deepseek-flash', cost: null }
    );
    assert.equal((r.usage as { source: string }).source, 'not_reported');
    assert.equal(r.providerCost, undefined);
    assert.doesNotMatch(JSON.stringify(error), /"ok"|```/);
    assert.equal(calls, 1);
  }));
test('truncated or unexpected route responses cannot be used as a successful generation', () =>
  fixture(async dir => {
    for (const value of [
      response('{}', 'length'),
      response('{}', 'stop', 'unexpected-expensive-model'),
    ])
      await assert.rejects(
        portableGeneration('owner', String(Math.random()), 'json', system, {
          key,
          cacheDir: dir,
          fetch: async () => value,
        }),
        /AI_OUTPUT_FORMAT/
      );
  }));
test('oversized response is rejected, and connection errors contain no provider payload', () =>
  fixture(async dir => {
    await assert.rejects(
      portableGeneration('owner', 'big', 'text', system, {
        key,
        cacheDir: dir,
        fetch: async () => new Response('x'.repeat(200001)),
      }),
      /AI_OUTPUT_FORMAT/
    );
    await assert.rejects(
      portableGeneration('owner', 'fail', 'text', system, {
        key,
        cacheDir: dir,
        fetch: async () => {
          throw new Error('PRIVATE_CONNECTION ' + key);
        },
      }),
      e => {
        assert.doesNotMatch(String(e), /PRIVATE_CONNECTION|synthetic-not-a-real-key/);
        return true;
      }
    );
  }));
test('missing or unsafe keys do not send a request', () =>
  fixture(async dir => {
    let calls = 0;
    for (const value of ['', 'bad\nkey'])
      await assert.rejects(
        portableGeneration('owner', 'prompt', 'json', system, {
          key: value,
          cacheDir: dir,
          fetch: async () => {
            calls++;
            return response();
          },
        }),
        /개인 AI 키/
      );
    assert.equal(calls, 0);
  }));
test('review key reader rejects empty, duplicate, broad permissions or executable substitution', () =>
  fixture(async dir => {
    const { readReviewKey } = await import('../scripts/review-config.mjs'),
      file = join(dir, 'private.env');
    for (const value of [
      'DEEPSEEK_API_KEY=""',
      'DEEPSEEK_API_KEY="$(secret)"',
      'DEEPSEEK_API_KEY="a"\nDEEPSEEK_API_KEY="b"',
    ]) {
      writeFileSync(file, value, { mode: 0o600 });
      assert.throws(() => readReviewKey(file), /개인 AI 키/);
    }
    writeFileSync(file, 'OTHER_PRIVATE="not-used"\nDEEPSEEK_API_KEY="' + key + '"');
    assert.equal(readReviewKey(file), key);
    assert.match(readFileSync(file, 'utf8'), /OTHER_PRIVATE/);
    chmodSync(file, 0o644);
    assert.throws(() => readReviewKey(file), /개인 AI 키/);
  }));
test('keyless review blocks all AI before starting Python or contacting a provider', async () => {
  const previous = process.env.CORA_GATEWAY;
  process.env.CORA_GATEWAY = 'offline';
  try {
    await assert.rejects(generateText('owner', 'synthetic', 'json'), /예제·직접 편집 모드/);
  } finally {
    if (previous === undefined) delete process.env.CORA_GATEWAY;
    else process.env.CORA_GATEWAY = previous;
  }
});
