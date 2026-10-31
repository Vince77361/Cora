import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { IncomingMessage, ClientRequest } from 'node:http';
import { lookup } from 'node:dns/promises';
import { createHash } from 'node:crypto';
import { createPublicSourceReader } from '../lib/cora/source';
import { CoraStore } from '../lib/cora/store';
import { strategyModule, strategyState } from '../lib/cora/strategy';
import { previewStrategySource } from '../lib/cora/strategy-source';
import { weeklyAction, weeklyState } from '../lib/cora/weekly-service';

type Step = {
  status?: number;
  type?: string;
  encoding?: string;
  location?: string;
  chunks?: Buffer[];
  requestError?: Error;
  responseError?: Error;
  timeout?: boolean;
  aborted?: boolean;
};
const rawError = (code: string) =>
  Object.assign(new Error('sensitive raw error https://secret.test/private-token'), { code });
function fixture(steps: Step[], addresses = ['93.184.216.34'], dnsError?: Error) {
  let lookups = 0,
    requests = 0,
    destroys = 0,
    resumes = 0;
  const urls: string[] = [],
    pins: string[] = [],
    timeouts: number[] = [];
  const reader = createPublicSourceReader({
    lookup: (async () => {
      lookups++;
      if (dnsError) throw dnsError;
      return addresses.map(address => ({ address, family: 4 }));
    }) as unknown as typeof lookup,
    get: ((u: URL, options: https.RequestOptions, callback: (res: IncomingMessage) => void) => {
      const index = requests++;
      urls.push(u.href);
      (
        options.lookup as (
          h: string,
          o: unknown,
          cb: (e: unknown, a: string, f: number) => void
        ) => void
      )(u.hostname, {}, (e, address, family) => {
        assert.equal(e, null);
        assert.equal(family, 4);
        pins.push(address);
      });
      const step = steps[index];
      assert.ok(step, 'unexpected automatic request');
      let destroyed = false;
      const req = Object.assign(new EventEmitter(), {
        destroy(error?: Error) {
          destroys++;
          destroyed = true;
          if (error) queueMicrotask(() => req.emit('error', error));
          return req;
        },
        setTimeout(ms: number, callback: () => void) {
          timeouts.push(ms);
          if (step.timeout) queueMicrotask(callback);
          return req;
        },
      }) as unknown as ClientRequest;
      queueMicrotask(() => {
        if (step.timeout || destroyed) return;
        if (step.requestError) {
          req.emit('error', step.requestError);
          return;
        }
        let resumed = false;
        const res = Object.assign(new EventEmitter(), {
          statusCode: step.status ?? 200,
          headers: {
            ...(step.type === undefined ? {} : { 'content-type': step.type }),
            ...(step.location ? { location: step.location } : {}),
            ...(step.encoding ? { 'content-encoding': step.encoding } : {}),
          },
          resume() {
            resumes++;
            resumed = true;
            return res;
          },
        }) as unknown as IncomingMessage;
        callback(res);
        queueMicrotask(() => {
          if (resumed || destroyed) return;
          if (step.responseError) {
            res.emit('error', step.responseError);
            return;
          }
          if (step.aborted) {
            res.emit('aborted');
            return;
          }
          for (const chunk of step.chunks ?? [
            Buffer.from('충분한 원문 자료를 읽고 출처를 직접 확인합니다. 합성 예시입니다.'),
          ])
            res.emit('data', chunk);
          res.emit('end');
        });
      });
      return req;
    }) as typeof https.get,
  });
  return { reader, state: () => ({ lookups, requests, destroys, resumes, urls, pins, timeouts }) };
}
const normal = { type: 'text/plain; charset=utf-8' };
test('S132 access denial, missing source, rate limit and server HTTP failures have distinct safe guidance without body parsing or retry', async () => {
  for (const [status, pattern] of [
    [401, /접근.*제한/],
    [403, /접근.*제한/],
    [404, /찾을 수 없/],
    [410, /찾을 수 없/],
    [429, /요청.*제한/],
    [500, /서버.*오류/],
    [503, /서버.*오류/],
  ] as const) {
    const f = fixture([
      { ...normal, status, chunks: [Buffer.from('private body must not be parsed')] },
    ]);
    await assert.rejects(f.reader('https://example.test/'), e => {
      assert.match((e as Error).message, pattern);
      assert.match((e as Error).message, /직접/);
      assert.doesNotMatch((e as Error).message, /private body/);
      return true;
    });
    assert.equal(f.state().requests, 1);
    assert.equal(f.state().resumes, 1);
  }
});
test('S132 unsupported MIME, charset, encoding and malformed UTF8 are identified as format failures without replacement text', async () => {
  for (const step of [
    { type: 'application/json' },
    { type: 'application/octet-stream' },
    { type: 'text/plainish' },
    {},
  ]) {
    const f = fixture([step]);
    await assert.rejects(f.reader('https://example.test/'), /지원하지 않는 응답 형식/);
    assert.equal(f.state().requests, 1);
  }
  for (const step of [{ type: 'text/plain; charset=euc-kr' }, { ...normal, encoding: 'gzip' }]) {
    const f = fixture([step]);
    await assert.rejects(f.reader('https://example.test/'), /지원하지 않는.*(?:문자|압축)/);
    assert.equal(f.state().resumes, 1);
  }
  const f = fixture([
    { ...normal, chunks: [Buffer.concat([Buffer.from('a'.repeat(50)), Buffer.from([255])])] },
  ]);
  await assert.rejects(f.reader('https://example.test/'), /UTF-8/);
  assert.equal(f.state().requests, 1);
});
test('S132 DNS and connection or TLS failures hide raw provider details and do not retry', async () => {
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'OTHER']) {
    const f = fixture([], undefined, rawError(code));
    await assert.rejects(f.reader('https://example.test/'), e => {
      assert.match((e as Error).message, /주소.*확인/);
      assert.doesNotMatch((e as Error).message, /private-token|secret.test/);
      return true;
    });
    assert.equal(f.state().lookups, 1);
    assert.equal(f.state().requests, 0);
  }
  for (const [code, pattern] of [
    ['ECONNRESET', /연결/],
    ['CERT_HAS_EXPIRED', /HTTPS.*인증/],
    ['UNABLE_TO_VERIFY_LEAF_SIGNATURE', /HTTPS.*인증/],
  ] as const) {
    const f = fixture([{ requestError: rawError(code) }]);
    await assert.rejects(f.reader('https://example.test/'), e => {
      assert.match((e as Error).message, pattern);
      assert.doesNotMatch((e as Error).message, /private-token|secret.test/);
      return true;
    });
    assert.equal(f.state().requests, 1);
  }
});
test('S132 timeout, interrupted stream, excessive and insufficient body failures remain bounded with no late fallback', async () => {
  const timeout = fixture([{ timeout: true }]);
  await assert.rejects(timeout.reader('https://example.test/'), /시간 초과/);
  assert.deepEqual(timeout.state().timeouts, [10000]);
  assert.equal(timeout.state().requests, 1);
  const interrupted = fixture([{ ...normal, responseError: rawError('ECONNRESET') }]);
  await assert.rejects(interrupted.reader('https://example.test/'), /본문.*연결/);
  assert.equal(interrupted.state().requests, 1);
  const huge = fixture([{ ...normal, chunks: [Buffer.alloc(2_000_001, 97)] }]);
  await assert.rejects(huge.reader('https://example.test/'), /너무 큽니다/);
  assert.equal(huge.state().destroys, 1);
  const short = fixture([{ ...normal, chunks: [Buffer.from('짧은 원문')] }]);
  await assert.rejects(short.reader('https://example.test/'), /본문이 부족/);
  assert.equal(short.state().requests, 1);
});
test('S132 redirect failures are specific; redirects continue to check public addresses and pinned lookup before each request', async () => {
  const missing = fixture([{ status: 302 }]);
  await assert.rejects(missing.reader('https://example.test/'), /리디렉션.*주소/);
  assert.equal(missing.state().requests, 1);
  const loop = fixture(Array.from({ length: 4 }, () => ({ status: 302, location: '/loop' })));
  await assert.rejects(loop.reader('https://example.test/'), /리디렉션.*한도/);
  assert.equal(loop.state().requests, 4);
  for (const url of [
    'http://example.test/',
    'https://user:password@example.test/',
    'https://example.test:444/',
  ]) {
    const f = fixture([]);
    await assert.rejects(f.reader(url), /공개 HTTPS/);
    assert.equal(f.state().lookups, 0);
    assert.equal(f.state().requests, 0);
  }
  for (const ips of [['127.0.0.1'], ['10.0.0.1'], ['93.184.216.34', '192.168.1.2'], []]) {
    const f = fixture([], ips);
    await assert.rejects(f.reader('https://example.test/'), /내부 네트워크/);
    assert.equal(f.state().requests, 0);
  }
  const blocked = fixture([{ status: 302, location: 'http://example.test/' }]);
  await assert.rejects(blocked.reader('https://example.test/'), /공개 HTTPS/);
  assert.equal(blocked.state().requests, 1);
  const ok = fixture([{ status: 302, location: '/final' }, normal]);
  const out = await ok.reader('https://example.test/start');
  assert.equal(out.url, 'https://example.test/final');
  assert.equal(ok.state().lookups, 2);
  assert.deepEqual(ok.state().pins, ['93.184.216.34', '93.184.216.34']);
});
test('S132 successful HTML/text extraction and exact bounded return retain the prior parser contract', async () => {
  const html =
    '<title>원문 &amp; 제목</title><nav>navigation ignored</nav><main><p>자료의 원문과 행동 안내를 서로 구분합니다.</p><p>사람이 검토할 합성 문장입니다. &quot;그대로&quot;</p></main>';
  const f = fixture([{ type: 'text/html; charset=UTF-8', chunks: [Buffer.from(html)] }]);
  assert.deepEqual(await f.reader('https://example.test/'), {
    title: '원문 & 제목',
    text: '자료의 원문과 행동 안내를 서로 구분합니다.\n 사람이 검토할 합성 문장입니다. "그대로"',
    url: 'https://example.test/',
    truncated: false,
  });
  const original = 'a'.repeat(16001),
    long = fixture([{ ...normal, chunks: [Buffer.from(original)] }]);
  assert.deepEqual(await long.reader('https://example.test/path'), {
    title: 'example.test',
    text: original.slice(0, 16000),
    url: 'https://example.test/path',
    truncated: true,
  });
  assert.equal(long.state().requests, 1);
});
function snapshot(s: CoraStore) {
  return s.module('s132-read-only-hashes', db => ({
    schema: db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
    tables: Object.fromEntries(
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
          name: string;
        }[]
      ).map(({ name }) => [
        name,
        createHash('sha256')
          .update(
            JSON.stringify(db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"').all())
          )
          .digest('hex'),
      ])
    ),
  }));
}
test('S132 strategy preview and weekly URL failure preserve all initialized synthetic rows/schema, saved facts and prior source', async () => {
  const s = new CoraStore(':memory:');
  try {
    const u = s.signup('owner@s132.test', 'synthetic-password'),
      c = s.clients.save(u.id, {
        name: '합성 원문',
        audience: '독자',
        goal: '근거 확인',
        voice: '차분',
        visualRules: '여백',
        pillars: '자료',
        avoid: '과장',
        accent: '#205b4a',
      });
    strategyModule(s);
    strategyState(s, u.id, c.id);
    weeklyState(s, u.id, c.id);
    await weeklyAction(s, u.id, {
      action: 'source',
      clientId: c.id,
      source: {
        title: '기존 자료',
        text: '기존 원문을 보존하는 합성 자료입니다.',
        url: 'https://example.test/old',
        publishedOn: '',
      },
    });
    const before = snapshot(s),
      f = fixture([{ ...normal, status: 403 }]);
    await assert.rejects(
      previewStrategySource(s, u.id, c.id, { version: 0, url: 'https://example.test/' }, f.reader),
      /접근.*제한/
    );
    assert.deepEqual(snapshot(s), before);
    assert.equal(f.state().requests, 1);
    const second = fixture([{ ...normal, status: 429 }]);
    await assert.rejects(
      weeklyAction(
        s,
        u.id,
        { action: 'source', clientId: c.id, url: 'https://example.test/' },
        second.reader
      ),
      /요청.*제한/
    );
    assert.deepEqual(snapshot(s), before);
    assert.equal(second.state().requests, 1);
    assert.equal(s.generationCount(u.id), 0);
  } finally {
    s.close();
  }
});

test('S132 aborted response fails without retry or partial source fallback', async () => {
  const f = fixture([{ ...normal, aborted: true }]);
  await assert.rejects(f.reader('https://example.test/'), /본문.*연결/);
  assert.equal(f.state().requests, 1);
});
test('S132 malformed URL and synchronous transport failures give safe guidance before source delivery', async () => {
  const f = fixture([]);
  await assert.rejects(f.reader('malformed'), /주소.*확인/);
  assert.equal(f.state().lookups, 0);
  let calls = 0;
  const reader = createPublicSourceReader({
    lookup: (async () => [{ address: '93.184.216.34', family: 4 }]) as unknown as typeof lookup,
    get: (() => {
      calls++;
      throw rawError('ECONNRESET');
    }) as typeof https.get,
  });
  await assert.rejects(reader('https://example.test/'), e => {
    assert.match((e as Error).message, /연결/);
    assert.doesNotMatch((e as Error).message, /private-token|secret.test/);
    return true;
  });
  assert.equal(calls, 1);
});
test('S132 valid split UTF8 bytes and case-insensitive MIME preserve exact source text', async () => {
  const text = '한글 원문이 바이트 경계에서 나뉘어도 그대로 보존되는 충분한 합성 자료입니다.',
    bytes = Buffer.from(text);
  const f = fixture([
    { type: 'TEXT/PLAIN; charset="UTF-8"', chunks: [bytes.subarray(0, 1), bytes.subarray(1)] },
  ]);
  assert.deepEqual(await f.reader('https://example.test/'), {
    title: 'example.test',
    text,
    url: 'https://example.test/',
    truncated: false,
  });
  assert.equal(f.state().requests, 1);
});
