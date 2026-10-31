import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadReviewVideo } from '@/features/video/services/review-video-download';
const scope = { actorId: 'reviewer-1', clientId: 'brand-1', reviewId: 'review-1', version: 2 },
  bytes = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]),
  sha = createHash('sha256').update(bytes).digest('hex');
const check = {
  format: 'cora-review-video-check-v1',
  ...scope,
  projectId: 'project-1',
  projectVersion: 2,
  currentProjectVersion: 3,
  snapshotHash: 'a'.repeat(64),
  file: {
    id: 'file-1',
    filename: 'cora-project-1-v2-video.zip',
    bytes: 16,
    sha256: sha,
    videoBytes: 16,
    videoSha256: sha,
  },
};
const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } }),
  auth = (id = scope.actorId) => json({ user: { id } });
const bin = (format = 'mp4', data = bytes) =>
  new Response(data, {
    headers: {
      'content-type': format === 'mp4' ? 'video/mp4' : 'application/zip',
      'content-disposition':
        format === 'mp4'
          ? 'inline; filename="cora-project-1-v2-review.mp4"'
          : 'attachment; filename="cora-project-1-v2-video.zip"',
      'x-cora-file-sha256': sha,
    },
  });
function harness(responses: Response[]) {
  let live = true;
  const calls: string[] = [],
    received: { bytes: ArrayBuffer; filename: string }[] = [],
    controller = new AbortController();
  return {
    calls,
    received,
    controller,
    change: () => (live = false),
    o: {
      signal: controller.signal,
      current: () => live,
      receive: (bytes: ArrayBuffer, filename: string) => received.push({ bytes, filename }),
      fetcher: async function (this: unknown, url) {
        assert.equal(this, undefined);
        calls.push(String(url));
        return responses.shift()!;
      } as typeof fetch,
    },
  };
}
test('explicit review video reads exact old version, hashes bytes and rechecks current file/session before delivery', async () => {
  for (const format of ['mp4', 'zip'] as const) {
    const f = harness([auth(), json(check), bin(format), json(check), auth()]);
    assert.equal(await downloadReviewVideo(scope, format, f.o), true);
    assert.equal(f.calls.length, 5);
    assert.ok(f.calls.every(x => !x.includes('production-video')));
    assert.deepEqual(new Uint8Array(f.received[0].bytes), bytes);
    assert.equal(
      f.received[0].filename,
      format === 'mp4' ? 'cora-project-1-v2-review.mp4' : check.file.filename
    );
  }
});
test('missing video, bad identity/metadata and absent/changed browser actor never deliver or generate', async () => {
  for (const responses of [
    [auth('other')],
    [auth(), json({ ...check, file: null })],
    [auth(), json({ ...check, clientId: 'other' })],
    [auth(), json({ ...check, projectVersion: 3 })],
    [auth(), json({ ...check, file: { ...check.file, videoBytes: 20_000_001 } })],
    [auth(), json(check), bin(), json(check), auth('other')],
  ]) {
    const f = harness(responses);
    await assert.rejects(downloadReviewVideo(scope, 'mp4', f.o));
    assert.equal(f.received.length, 0);
    assert.ok(f.calls.length <= 5);
  }
});
test('wrong response headers, byte length/hash, cancelled permission and changed file block delivery without retry', async () => {
  for (const responses of [
    [auth(), json(check), bin('zip')],
    [auth(), json(check), bin('mp4', bytes.slice(0, 8))],
    [auth(), json(check), bin('mp4', new Uint8Array(16))],
    [auth(), json(check), json({ error: '회수된 검토' }, 404)],
    [auth(), json(check), bin(), json({ error: '회수된 검토' }, 404)],
    [auth(), json(check), bin(), json({ ...check, file: { ...check.file, id: 'file-2' } })],
  ]) {
    const f = harness(responses);
    await assert.rejects(downloadReviewVideo(scope, 'mp4', f.o));
    assert.equal(f.received.length, 0);
    assert.ok(f.calls.length <= 4);
  }
});
test('late fetch/body responses after key change or abort are discarded at every request/body boundary', async () => {
  for (let stage = 0; stage < 10; stage++)
    for (const abort of [false, true]) {
      const f = harness([auth(), json(check), bin(), json(check), auth()]);
      let n = 0,
        entered!: () => void,
        resume!: () => void;
      const gate = new Promise<void>(r => (entered = r)),
        hold = new Promise<void>(r => (resume = r)),
        pause = async () => {
          if (n++ === stage) {
            entered();
            await hold;
          }
        },
        original = f.o.fetcher;
      const fetcher = (async (url, init) => {
        const r = await original(url, init);
        await pause();
        for (const k of ['json', 'arrayBuffer'] as const) {
          const read = r[k].bind(r);
          r[k] = (async () => {
            const v = await read();
            await pause();
            return v;
          }) as (typeof r)[typeof k];
        }
        return r;
      }) as typeof fetch;
      const pending = downloadReviewVideo(scope, 'mp4', { ...f.o, fetcher });
      await gate;
      if (abort) f.controller.abort();
      else f.change();
      resume();
      assert.equal(await pending, false);
      assert.equal(f.received.length, 0);
    }
});
