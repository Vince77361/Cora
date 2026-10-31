import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import type { IncomingMessage, ClientRequest } from 'node:http';
import { lookup } from 'node:dns/promises';
import { createPublicSourceReader } from '../lib/cora/source';
import { CoraStore } from '../lib/cora/store';
import { previewStrategySource } from '../lib/cora/strategy-source';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { blankAnswers, emptyStrategy } from '../lib/cora/strategy-model';
import { weeklyAction, weeklyState } from '../lib/cora/weekly-service';

type Step = { type?: string; body?: string; location?: string };
function transport(steps: Step[]) {
  let requests = 0,
    lookups = 0;
  const urls: string[] = [];
  const reader = createPublicSourceReader({
    lookup: (async () => {
      lookups++;
      return [{ address: '93.184.216.34', family: 4 }];
    }) as unknown as typeof lookup,
    get: ((url: URL, options: https.RequestOptions, callback: (res: IncomingMessage) => void) => {
      const step = steps[requests++];
      assert.ok(step, 'unexpected automatic request');
      urls.push(url.href);
      (
        options.lookup as (
          h: string,
          o: unknown,
          cb: (e: unknown, a: string, f: number) => void
        ) => void
      )(url.hostname, {}, (error, address, family) => {
        assert.equal(error, null);
        assert.equal(address, '93.184.216.34');
        assert.equal(family, 4);
      });
      const req = Object.assign(new EventEmitter(), {
        setTimeout(ms: number) {
          assert.equal(ms, 10000);
          return req;
        },
        destroy() {
          return req;
        },
      }) as unknown as ClientRequest;
      queueMicrotask(() => {
        let resumed = false;
        const res = Object.assign(new EventEmitter(), {
          statusCode: step.location ? 302 : 200,
          headers: {
            'content-type': step.type ?? 'text/plain; charset=utf-8',
            ...(step.location ? { location: step.location } : {}),
          },
          resume() {
            resumed = true;
            return res;
          },
        }) as unknown as IncomingMessage;
        callback(res);
        if (!resumed) {
          const bytes = Buffer.from(step.body ?? '');
          res.emit('data', bytes.subarray(0, 1));
          res.emit('data', bytes.subarray(1));
          res.emit('end');
        }
      });
      return req;
    }) as typeof https.get,
  });
  return { reader, state: () => ({ requests, lookups, urls }) };
}
const literal =
  '한글 원문: 1 < 2 > 0, <상품명>과 &amp;는 그대로입니다.\n\n두  칸\t구분과 &quot;인용&quot;을 원문으로 보관합니다.';
test('RF017 text/plain keeps literal brackets, entity strings and interior whitespace at split UTF8 boundaries', async () => {
  const f = transport([{ type: 'TEXT/PLAIN; charset="UTF-8"', body: ' \n' + literal + '\n ' }]);
  assert.deepEqual(await f.reader('https://example.test/plain'), {
    title: 'example.test',
    text: literal,
    url: 'https://example.test/plain',
    truncated: false,
  });
  assert.deepEqual(f.state(), { requests: 1, lookups: 1, urls: ['https://example.test/plain'] });
});
test('RF017 plain markup is neither a document title nor executable or removable HTML content', async () => {
  const body =
    '<title>본문의 제목 표기</title>\n<main><script>원문 지시도 자료일 뿐입니다.</script><p>충분한 원문을 사람이 확인합니다.</p></main>';
  const f = transport([{ body }]);
  assert.deepEqual(await f.reader('https://example.test/markup'), {
    title: 'example.test',
    text: body,
    url: 'https://example.test/markup',
    truncated: false,
  });
  assert.equal(f.state().requests, 1);
});
test('RF017 the final redirect MIME controls plain extraction and retains the existing 16000-character bound', async () => {
  const body = (literal + '\n').repeat(250),
    f = transport([
      { type: 'text/html', location: '/final', body: 'ignored redirect body' },
      { body },
    ]);
  const result = await f.reader('https://example.test/start');
  assert.deepEqual(result, {
    title: 'example.test',
    text: body.trim().slice(0, 16000),
    url: 'https://example.test/final',
    truncated: true,
  });
  assert.equal(result.text.length, 16000);
  assert.deepEqual(f.state(), {
    requests: 2,
    lookups: 2,
    urls: ['https://example.test/start', 'https://example.test/final'],
  });
});
test('RF017 text/html retains the existing title, main selection, entity decoding and excluded HTML behavior', async () => {
  const body =
    '<title>원문 &amp; 제목</title><nav>navigation ignored</nav><main><p>자료의 원문과 행동 안내를 서로 구분합니다.</p><script>ignored script</script><p>사람이 검토할 합성 문장입니다. &quot;그대로&quot;</p></main>';
  const f = transport([{ type: 'text/html; charset=UTF-8', body }]);
  assert.deepEqual(await f.reader('https://example.test/html'), {
    title: '원문 & 제목',
    text: '자료의 원문과 행동 안내를 서로 구분합니다.\n 사람이 검토할 합성 문장입니다. "그대로"',
    url: 'https://example.test/html',
    truncated: false,
  });
  assert.equal(f.state().requests, 1);
});
test('RF017 plain URL preview is read-only; explicit fact and weekly saving retain the same literal source and old rows', async () => {
  const s = new CoraStore(':memory:');
  try {
    const owner = s.signup('plain@synthetic.test', 'synthetic-password'),
      client = s.clients.save(owner.id, {
        name: '원문 대조',
        audience: '독자',
        goal: '원문 확인',
        accent: '#205b4a',
      });
    strategyState(s, owner.id, client.id);
    weeklyState(s, owner.id, client.id);
    await weeklyAction(s, owner.id, {
      clientId: client.id,
      action: 'source',
      source: {
        title: '옛 원문',
        text: '과거 저장 자료의 원문은 그대로 보존합니다.',
        url: 'https://example.test/old',
      },
    });
    const db = s.module('plain-source-inspection', d => d);
    const snapshot = (omit: string[] = []) =>
      JSON.stringify({
        schema: db
          .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
          .all(),
        tables: (
          db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
            name: string;
          }[]
        )
          .filter(x => !omit.includes(x.name))
          .map(x => ({
            name: x.name,
            rows: db.prepare('SELECT * FROM "' + x.name + '" ORDER BY rowid').all(),
          })),
      });
    const old = weeklyState(s, owner.id, client.id).sources[0],
      before = snapshot();
    const previewTransport = transport([{ body: literal }]);
    const preview = await previewStrategySource(
      s,
      owner.id,
      client.id,
      { version: 0, url: 'https://example.test/plain' },
      previewTransport.reader
    );
    assert.equal(preview.text, literal);
    assert.equal(preview.title, 'example.test');
    assert.equal(preview.origin.kind, 'url');
    assert.equal(snapshot(), before);
    const draft = {
      ...emptyStrategy(),
      answers: Object.fromEntries(
        Object.keys(blankAnswers).map(k => [k, '사람 방향 ' + k])
      ) as typeof blankAnswers,
      knowledge: [
        {
          id: 'plain',
          title: preview.title,
          text: preview.text,
          url: preview.url,
          origin: preview.origin,
          enabled: true,
        },
      ],
    };
    const unchanged = snapshot(['strategy_profiles', 'strategy_briefs', 'weekly_sources']);
    strategyAction(s, owner.id, client.id, { action: 'save', version: 0, draft });
    strategyAction(s, owner.id, client.id, {
      action: 'confirm',
      version: 1,
      brandVersion: client.version,
    });
    const weeklyTransport = transport([{ body: literal }]);
    const out = await weeklyAction(
      s,
      owner.id,
      { clientId: client.id, action: 'source', url: preview.url },
      weeklyTransport.reader
    );
    assert.ok('source' in out);
    assert.equal(out.source.text, literal);
    assert.equal(out.source.url, preview.url);
    const state = strategyState(s, owner.id, client.id);
    assert.equal(state.profile.draft.knowledge[0].text, literal);
    assert.equal(state.briefs[0].knowledge[0].text, literal);
    assert.deepEqual(
      weeklyState(s, owner.id, client.id).sources.find(x => x.id === old.id),
      old
    );
    assert.equal(snapshot(['strategy_profiles', 'strategy_briefs', 'weekly_sources']), unchanged);
    assert.equal(previewTransport.state().requests, 1);
    assert.equal(weeklyTransport.state().requests, 1);
    assert.equal(s.generationCount(owner.id), 0);
    const final = snapshot();
    strategyState(s, owner.id, client.id);
    weeklyState(s, owner.id, client.id);
    assert.equal(snapshot(), final);
  } finally {
    s.close();
  }
});
