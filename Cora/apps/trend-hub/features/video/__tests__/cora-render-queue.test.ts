// 작업 15: 서버 전체 FFmpeg 동시 작업 수를 제한하고, 넘치는 작업은 거절하지 않고 차례로 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withUserLock, renderQueue, BusyError } from '@/features/video/services/lock';

test('기본 1개씩: 다섯 사용자의 작업이 겹치지 않고 모두 끝난다', async () => {
  delete process.env.CORA_RENDER_CONCURRENCY;
  let now = 0,
    max = 0;
  const order: string[] = [];
  const job = (u: string) =>
    withUserLock(u, async () => {
      now++;
      max = Math.max(max, now);
      await new Promise(r => setTimeout(r, 15));
      order.push(u);
      now--;
      return u;
    });
  const out = await Promise.all(['a', 'b', 'c', 'd', 'e'].map(job));
  assert.deepEqual(out, ['a', 'b', 'c', 'd', 'e']);
  assert.equal(max, 1);
  assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(renderQueue(), { running: 0, waiting: 0 });
});
test('CORA_RENDER_CONCURRENCY=2면 둘까지 겹친다, 같은 사용자의 두 번째 작업은 바로 거절', async () => {
  process.env.CORA_RENDER_CONCURRENCY = '2';
  let now = 0,
    max = 0;
  const job = (u: string) =>
    withUserLock(u, async () => {
      now++;
      max = Math.max(max, now);
      await new Promise(r => setTimeout(r, 15));
      now--;
    });
  const p = Promise.all(['a', 'b', 'c', 'd'].map(job));
  await assert.rejects(
    withUserLock('a', async () => {}),
    BusyError
  );
  await p;
  assert.equal(max, 2);
  delete process.env.CORA_RENDER_CONCURRENCY;
});
test('작업이 실패해도 자리를 돌려준다', async () => {
  await assert.rejects(
    withUserLock('x', async () => {
      throw new Error('실패');
    }),
    /실패/
  );
  assert.deepEqual(renderQueue(), { running: 0, waiting: 0 });
  assert.equal(await withUserLock('x', async () => 1), 1);
});
