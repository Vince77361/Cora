import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-plan-source-'));
process.env.CORA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
let S: typeof import('@/features/video/services/shorts'),
  store: typeof import('@/lib/db/store').store,
  videoStore: typeof import('@/features/video/services/db').videoStore;
before(async () => {
  S = await import('@/features/video/services/shorts');
  ({ store } = await import('@/lib/db/store'));
  ({ videoStore } = await import('@/features/video/services/db'));
});
const segments = Array.from({ length: 12 }, (_, i) => ({
  index: i + 1,
  start: i * 4,
  end: i * 4 + 3.8,
  text: '방법 먼저 다음 원문 ' + i,
}));
async function fixture() {
  const u = store().signup('snapshot-' + Math.random() + '@synthetic.test', 'synthetic-password'),
    v = videoStore(),
    src = v.addSource(u.id, '원본.mp4', 'mp4', 1);
  v.finishSource(u.id, src.id, { duration: 48, width: 1280, height: 720, hasAudio: false });
  v.setSourceSrt(u.id, src.id, segments);
  const plan = await S.planShorts(
    u.id,
    src.id,
    S.validatePlanInput({ theme: 'howto', count: 2, minSec: 8, maxSec: 16 }),
    'rules'
  );
  return { u, v, src, plan };
}
const current = (p: unknown) => (p as { sourceCurrent?: boolean } | null)?.sourceCurrent;
test('new rule plan reload retains the creation source fingerprint without changing source', async () => {
  const { u, v, src, plan } = await fixture(),
    before = v.getSource(u.id, src.id);
  assert.equal(current(plan), true);
  assert.match((plan as unknown as { sourceHash: string }).sourceHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(S.shortsPlans().get(u.id, plan.id), plan);
  assert.deepEqual(v.getSource(u.id, src.id), before);
});
test('changed subtitle text invalidates saved recommendations with identical IDs and timings', async () => {
  const { u, v, src, plan } = await fixture();
  v.setSourceSrt(
    u.id,
    src.id,
    segments.map(s => ({ ...s, text: s.text + ' 바뀐 사실' }))
  );
  const p = S.shortsPlans().get(u.id, plan.id);
  assert.equal(current(p), false);
  assert.deepEqual(p?.candidates, plan.candidates);
  assert.deepEqual(p?.input, plan.input);
});
test('changed subtitle boundaries or source duration invalidate recommendations', async () => {
  for (const timing of [true, false]) {
    const { u, v, src, plan } = await fixture();
    if (timing)
      v.setSourceSrt(
        u.id,
        src.id,
        segments.map(s => ({ ...s, end: s.end - 0.1 }))
      );
    else v.finishSource(u.id, src.id, { duration: 47, width: 1280, height: 720, hasAudio: false });
    assert.equal(current(S.shortsPlans().get(u.id, plan.id)), false);
  }
});
test('removed source leaves historical plan intact but unavailable as a current recommendation', async () => {
  const { u, v, src, plan } = await fixture();
  v.deleteSource(u.id, src.id);
  const p = S.shortsPlans().get(u.id, plan.id);
  assert.equal(current(p), false);
  assert.deepEqual(p?.candidates, plan.candidates);
});
test('legacy recommendations without a creation fingerprint cannot certify current source', async () => {
  const { u, src, plan } = await fixture();
  const old = S.shortsPlans().add(
    u.id,
    src.id,
    plan.input,
    'rules',
    { candidates: plan.candidates, rejected: [] },
    null
  );
  assert.equal(current(S.shortsPlans().get(u.id, old.id)), false);
});
test('other owner cannot read source fingerprint or recommendations', async () => {
  const { plan } = await fixture(),
    other = store().signup('other-' + Math.random() + '@synthetic.test', 'synthetic-password');
  assert.equal(S.shortsPlans().get(other.id, plan.id), null);
  assert.deepEqual(S.shortsPlans().list(other.id), []);
});

test('render preflight refuses changed source and legacy plans without rewriting history', async () => {
  const { u, v, src, plan } = await fixture();
  assert.deepEqual(S.currentShortsPlan(u.id, plan.id, src.id), plan);
  v.setSourceSrt(
    u.id,
    src.id,
    segments.map(s => ({ ...s, text: '바뀐 원문' }))
  );
  const before = S.shortsPlans().get(u.id, plan.id);
  assert.throws(() => S.currentShortsPlan(u.id, plan.id, src.id), /추천 당시/);
  assert.deepEqual(S.shortsPlans().get(u.id, plan.id), before);
  assert.throws(() => S.currentShortsPlan(u.id, plan.id, 'different-source'), /찾을 수/);
});
