import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outline, ideasFor, sampleBrief, type Project } from '@/features/card-editor/utils/model';
import { reviewMedia } from '@/features/library/services/review-media';
import { reviewRequest, type Review } from '@/features/library/services/review-request';
import { CoraStore } from '@/lib/db/store';
function fixture() {
  const draft = outline(sampleBrief, ideasFor(sampleBrief)[0]);
  draft.slides = draft.slides.slice(0, 2).map((s, i) => ({
    ...s,
    seconds: i + 2,
    subtitle: i ? '' : '저장 자막',
    ...(i ? {} : { keyword: '저장' }),
  }));
  const b = Buffer.alloc(16044);
  b.write('RIFF');
  b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(16000, 40);
  return {
    ...draft,
    clientId: 'brand-1',
    id: 'project-1',
    version: 2,
    createdAt: '2026-10-13T00:00:00Z',
    updatedAt: '2026-10-13T00:00:00Z',
    design: {
      ratio: '9:16' as const,
      template: 'editorial' as const,
      font: 'sans' as const,
      textScale: 1,
    },
    backgroundAudio: {
      name: 'synthetic.wav',
      license: '합성 이용조건 메모',
      data: 'data:audio/wav;base64,' + b.toString('base64'),
      volume: 0.3,
      fadeOut: 2,
    },
  } satisfies Project;
}
const scope = { actorId: 'owner-1', clientId: 'brand-1' },
  review: Review = {
    id: 'review-1',
    client_id: 'brand-1',
    project_id: 'project-1',
    owner_id: 'owner-1',
    reviewer_id: 'reviewer-1',
    version: 2,
    current_version: 3,
    status: 'pending',
    effectiveStatus: 'stale',
    comment: '',
    owner_email: 'owner@example.test',
    reviewer_email: 'reviewer@example.test',
    snapshot: fixture(),
  };
const json = (v: unknown, status = 200) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } }),
  auth = (id = scope.actorId) => json({ user: { id } });
function harness(responses: Response[]) {
  let live = true;
  const controller = new AbortController(),
    calls: { url: string; init?: RequestInit }[] = [];
  return {
    calls,
    controller,
    change: () => (live = false),
    o: {
      current: () => live,
      signal: controller.signal,
      fetcher: async function (this: unknown, url, init) {
        assert.equal(this, undefined);
        calls.push({ url: String(url), init });
        return responses.shift()!;
      } as typeof fetch,
    },
  };
}
test('review media describes exact snapshot order, timing, empty subtitles and validated PCM without editing', () => {
  const p = fixture(),
    before = JSON.stringify(p),
    m = reviewMedia(p);
  assert.equal(m.totalSeconds, 5);
  assert.equal(m.ratio, '9:16');
  assert.deepEqual(
    m.scenes.map(s => [s.number, s.seconds, s.subtitle, s.keyword]),
    [
      [1, 2, '저장 자막', '저장'],
      [2, 3, '', ''],
    ]
  );
  assert.equal(m.audio?.duration, 1);
  assert.equal(m.audio?.volume, 0.3);
  assert.equal(m.audio?.fadeOut, 2);
  assert.equal(m.audio?.data, p.backgroundAudio.data);
  assert.equal(JSON.stringify(p), before);
});
test('legacy missing times and subtitles are not repaired; damaged/URL audio never enters player', () => {
  const p = fixture();
  for (const patch of [
    { seconds: undefined },
    { subtitle: undefined },
    { seconds: 11 },
    { keyword: '없는 단어' },
  ]) {
    const m = reviewMedia({ ...p, slides: p.slides.map((s, i) => (i ? s : { ...s, ...patch })) });
    assert.equal(m.totalSeconds, null);
  }
  for (const data of ['https://example.test/audio.wav', 'data:audio/wav;base64,YmFk']) {
    const m = reviewMedia({ ...p, backgroundAudio: { ...p.backgroundAudio, data } });
    assert.equal(m.audio, null);
    assert.equal(m.audioError, true);
  }
  const { backgroundAudio, ...silent } = p;
  void backgroundAudio;
  assert.equal(reviewMedia(silent).audio, null);
  assert.equal(reviewMedia(silent).audioError, false);
});
test('read and decision check fresh actor, server scope and snapshot version; native fetch is unbound', async () => {
  for (const data of [
    undefined,
    { action: 'decide', id: review.id, status: 'approved', comment: '합성 확인' },
  ]) {
    const f = harness([auth(), json({ review }), auth()]);
    assert.deepEqual(await reviewRequest(scope, f.o, data, review.id), { review });
    assert.equal(f.calls.length, 3);
    const url = new URL(f.calls[1].url, 'http://local');
    assert.equal(url.searchParams.get('actorId'), scope.actorId);
    assert.equal(url.searchParams.get('clientId'), scope.clientId);
    if (data) assert.deepEqual(JSON.parse(f.calls[1].init!.body as string), { ...data, ...scope });
  }
});
test('wrong participant/client/snapshot id/version and browser actor changes are blocked with no write retry', async () => {
  for (const r of [
    { ...review, owner_id: 'other' },
    { ...review, client_id: 'other' },
    { ...review, snapshot: { ...fixture(), clientId: 'other' } },
    { ...review, snapshot: { ...fixture(), id: 'other' } },
    { ...review, snapshot: { ...fixture(), version: 1 } },
  ]) {
    const f = harness([auth(), json({ review: r })]);
    await assert.rejects(reviewRequest(scope, f.o, undefined, review.id));
    assert.equal(f.calls.length, 2);
  }
  for (const responses of [
    [auth('other')],
    [auth(), json({ review }), auth('other')],
    [auth(), json({ error: '状态 변경' }, 409)],
  ]) {
    const f = harness(responses);
    await assert.rejects(
      reviewRequest(scope, f.o, { action: 'decide', id: review.id, status: 'approved' })
    );
    assert.ok(f.calls.length <= 3);
    assert.ok(f.calls.filter(c => c.init?.method === 'POST').length <= 1);
  }
});
test('late responses after scope change or abort are discarded at every fetch/json boundary', async () => {
  for (let stage = 0; stage < 6; stage++)
    for (const aborting of [false, true]) {
      const f = harness([auth(), json({ review }), auth()]);
      let entered!: () => void,
        resume!: () => void,
        n = 0;
      const gate = new Promise<void>(r => (entered = r)),
        hold = new Promise<void>(r => (resume = r)),
        original = f.o.fetcher;
      const pause = async () => {
        if (n++ === stage) {
          entered();
          await hold;
        }
      };
      const fetcher = (async (url, init) => {
        const r = await original(url, init);
        await pause();
        const read = r.json.bind(r);
        r.json = async () => {
          const v = await read();
          await pause();
          return v;
        };
        return r;
      }) as typeof fetch;
      const pending = reviewRequest(scope, { ...f.o, fetcher }, undefined, review.id);
      await gate;
      if (aborting) f.controller.abort();
      else f.change();
      resume();
      assert.equal(await pending, null);
      assert.equal(f.calls.filter(c => c.init?.method === 'POST').length, 0);
    }
});
test('invalid scope starts no request; list and cancelled responses retain explicit contracts', async () => {
  const f = harness([]);
  f.change();
  assert.equal(await reviewRequest(scope, f.o), null);
  assert.equal(f.calls.length, 0);
  for (const value of [{ reviews: [review] }, { reviews: [] }, { cancelled: true }]) {
    const h = harness([auth(), json(value), auth()]);
    assert.deepEqual(await reviewRequest(scope, h.o), value);
  }
});
test('review snapshot retains original audio/timing after new edit; wrong scope, stale approval and revoked review are blocked', () => {
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('owner@media-review.test', 'synthetic-password'),
      b = s.signup('reviewer@media-review.test', 'synthetic-password'),
      { clientId, ...draft } = fixture();
    void clientId;
    const p = s.save(a.id, draft)!;
    const r = s.requestReview(a.id, p.id, p.version, b.email)!;
    const m = reviewMedia(r.snapshot);
    assert.throws(
      () => s.decideReview(b.id, String(r.id), 'approved', '', 'foreign-brand'),
      /NOT_FOUND/
    );
    assert.equal(s.cancelReview(a.id, String(r.id), 'foreign-brand'), false);
    assert.equal(s.review(b.id, String(r.id))!.status, 'pending');
    s.save(
      a.id,
      {
        ...p,
        backgroundAudio: { ...p.backgroundAudio!, volume: 0.8 },
        slides: p.slides.map(x => ({ ...x, seconds: 4, subtitle: '새 자막' })),
      },
      p.id,
      p.version
    );
    const old = s.review(b.id, String(r.id))!;
    assert.deepEqual(reviewMedia(old.snapshot), m);
    assert.equal(old.effectiveStatus, 'stale');
    assert.throws(() => s.decideReview(b.id, String(r.id), 'approved', ''), /CONFLICT/);
    s.cancelReview(a.id, String(r.id));
    assert.equal(s.review(b.id, String(r.id)), null);
  } finally {
    s.close();
  }
});
