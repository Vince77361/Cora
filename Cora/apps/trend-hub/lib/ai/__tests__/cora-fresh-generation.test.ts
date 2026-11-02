// 11/2: '다시 쓰기·다시 만들기'가 같은 결과만 돌려주던 문제. 사람이 누른 새 제작(fresh)은 저장해 둔 답을 쓰지 않고
// 약간의 변화(temperature)를 허용한다. 검수·번역·자동 실행 같은 확인 작업은 예전처럼 같은 입력에 같은 답(캐시)이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { portableGeneration, reviewModel, FRESH_TEMPERATURE } from '@/lib/ai/portable-gateway';

const key = 'synthetic-not-a-real-key';
const response = (content: string) =>
  new Response(
    JSON.stringify({
      model: reviewModel,
      choices: [{ finish_reason: 'stop', message: { content } }],
    })
  );

test('새 제작(fresh)은 같은 요청이어도 매번 새로 묻고, 변화를 허용한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-fresh-'));
  try {
    const temps: number[] = [];
    let n = 0;
    const fetcher: typeof fetch = async (_u, o) => {
      temps.push(JSON.parse(String(o?.body)).temperature);
      return response(`{"v":${++n}}`);
    };
    const opts = { fetch: fetcher, key, cacheDir: dir };
    // 확인 작업(기본): 한 번 묻고 저장한 답을 다시 쓴다.
    const a = await portableGeneration('owner', 'p', 'json', 'sys', opts);
    const b = await portableGeneration('owner', 'p', 'json', 'sys', opts);
    assert.equal(a.text, b.text);
    assert.equal(n, 1);
    // 새 제작: 저장한 답이 있어도 다시 묻고, 매번 다른 답을 받을 수 있다.
    const c = await portableGeneration('owner', 'p', 'json', 'sys', { ...opts, fresh: true });
    const d = await portableGeneration('owner', 'p', 'json', 'sys', { ...opts, fresh: true });
    assert.equal(n, 3);
    assert.notEqual(c.text, d.text);
    assert.notEqual(c.text, a.text);
    assert.deepEqual(temps, [0, FRESH_TEMPERATURE, FRESH_TEMPERATURE]);
    assert.ok(FRESH_TEMPERATURE > 0 && FRESH_TEMPERATURE <= 1.3);
    // 새 제작의 답은 확인 작업 캐시를 바꾸지 않는다.
    const e = await portableGeneration('owner', 'p', 'json', 'sys', opts);
    assert.equal(e.text, a.text);
    assert.equal(n, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
