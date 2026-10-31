import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-plan-range-'));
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
const lines = Array.from({ length: 30 }, (_, i) => ({
  index: i + 1,
  start: i * 4,
  end: i * 4 + 3.8,
  text:
    i < 10
      ? 'OUTSIDE_BEFORE_SENTINEL 핵심 중요'
      : i >= 20
        ? 'OUTSIDE_AFTER_SENTINEL 핵심 중요'
        : 'INSIDE_SENTINEL 방법 먼저 다음 ' + i,
}));
const range = () =>
  S.validatePlanInput({
    theme: 'howto',
    count: 2,
    minSec: 8,
    maxSec: 16,
    rangeStart: 40,
    rangeEnd: 80,
  });
const output = (startIndex: number, endIndex: number) =>
  JSON.stringify({
    clips: [
      {
        startIndex,
        endIndex,
        title: '선택 범위',
        hook: '확인하세요',
        reason: '현재 원문',
        keyword: '방법',
        score: 90,
      },
    ],
  });
function source() {
  const u = store().signup('range-' + Math.random() + '@synthetic.test', 'synthetic-password'),
    v = videoStore(),
    row = v.addSource(u.id, '합성 시간 위치.mp4', 'mp4', 1);
  v.finishSource(u.id, row.id, { duration: 120, width: 1280, height: 720, hasAudio: false });
  v.setSourceSrt(u.id, row.id, lines);
  return { u, v, row };
}
test('explicit range keeps fractional seconds and rejects incomplete, reversed or nonnumeric bounds', () => {
  const b = S.validatePlanInput({ rangeStart: '40.25', rangeEnd: '79.75' });
  assert.equal(b.rangeStart, 40.25);
  assert.equal(b.rangeEnd, 79.75);
  for (const x of [
    { rangeStart: 40 },
    { rangeEnd: 80 },
    { rangeStart: 40, rangeEnd: 40 },
    { rangeStart: -1, rangeEnd: 80 },
    { rangeStart: '', rangeEnd: 80 },
    { rangeStart: false, rangeEnd: 80 },
    { rangeStart: null, rangeEnd: 80 },
    { rangeStart: 40, rangeEnd: Infinity },
  ])
    assert.throws(() => S.validatePlanInput(x), /구간/);
  assert.equal('rangeStart' in S.validatePlanInput({}), false);
});
test('rule candidates stay within the selected range and do not mutate or renumber transcript', () => {
  const before = JSON.stringify(lines),
    r = S.rulePlan(lines, range());
  assert.ok(r.candidates.length);
  for (const c of r.candidates) {
    assert.ok(c.start >= 40 && c.end <= 80);
    assert.ok(c.startIndex >= 11 && c.endIndex <= 20);
    assert.ok(c.duration >= 8 && c.duration <= 16);
  }
  assert.equal(JSON.stringify(lines), before);
});
test('AI prompt excludes partial boundary lines and both outside passages while keeping original indices', () => {
  const input = S.validatePlanInput({ minSec: 8, maxSec: 16, rangeStart: 42, rangeEnd: 78 });
  const prompt = S.planPrompt(lines, input);
  assert.doesNotMatch(prompt, /OUTSIDE_BEFORE_SENTINEL|OUTSIDE_AFTER_SENTINEL|\[11\]|\[20\]/);
  assert.match(prompt, /\[12\]/);
  assert.match(prompt, /42.*78/);
});
test('AI index proposals cannot snap or extend beyond the explicit range; impossible lengths are not relaxed', () => {
  const input = range();
  for (const raw of [output(1, 3), output(20, 22)])
    assert.equal(S.parsePlan(raw, lines, input).candidates.length, 0);
  const good = S.parsePlan(output(11, 12), lines, input).candidates[0];
  assert.ok(good.start >= 40 && good.end <= 80);
  assert.ok(good.duration >= 8);
  assert.equal(S.snap([{ index: 1, start: 0, end: 8, text: '단일 문장' }], 1, 1, 10, 20), null);
  assert.equal(
    S.snap([{ index: 1, start: 0, end: 20.01, text: '너무 긴 문장' }], 1, 1, 8, 20),
    null
  );
});
test('impossible source ranges or sentence-boundary lengths reject before provider and plan writes', async () => {
  const { u, row } = source();
  let calls = 0;
  const before = S.shortsPlans().list(u.id);
  for (const b of [
    { rangeStart: 40, rangeEnd: 46 },
    { rangeStart: 40, rangeEnd: 121 },
    { rangeStart: 117, rangeEnd: 120 },
  ]) {
    await assert.rejects(
      S.planShorts(
        u.id,
        row.id,
        S.validatePlanInput({ minSec: 8, maxSec: 16, ...b }),
        'ai',
        async () => {
          calls++;
          return { text: output(11, 13), provider: 'fixture', model: 'local', cost: null };
        }
      ),
      /구간|길이/
    );
  }
  assert.equal(calls, 0);
  assert.deepEqual(S.shortsPlans().list(u.id), before);
});
test('rule plan retains range and source timestamps through saved reload with ownership isolation', async () => {
  const { u, row, v } = source(),
    before = v.getSource(u.id, row.id);
  const plan = await S.planShorts(u.id, row.id, range(), 'rules');
  assert.equal(plan.input.rangeStart, 40);
  assert.equal(plan.input.rangeEnd, 80);
  assert.deepEqual(S.shortsPlans().get(u.id, plan.id), plan);
  assert.deepEqual(v.getSource(u.id, row.id), before);
  const other = store().signup('other-' + Math.random() + '@synthetic.test', 'synthetic-password');
  assert.equal(S.shortsPlans().get(other.id, plan.id), null);
  await assert.rejects(S.planShorts(other.id, row.id, range(), 'rules'), /찾을 수/);
});
test('an explicit AI plan uses only bounded transcript and makes one injected call without fallback', async () => {
  const { u, row } = source();
  let calls = 0,
    prompt = '';
  const plan = await S.planShorts(u.id, row.id, range(), 'ai', async (_user, p) => {
    calls++;
    prompt = p;
    return { text: output(11, 13), provider: 'fixture', model: 'local', cost: null };
  });
  assert.equal(calls, 1);
  assert.doesNotMatch(prompt, /OUTSIDE_/);
  assert.ok(plan.candidates.every(c => c.start >= 40 && c.end <= 80));
  assert.equal(plan.provider, 'fixture/local');
  await assert.rejects(
    S.planShorts(u.id, row.id, range(), 'ai', async () => {
      calls++;
      return { text: output(1, 3), provider: 'fixture', model: 'local', cost: null };
    }),
    /구간/
  );
  assert.equal(calls, 2);
  assert.equal(S.shortsPlans().list(u.id).length, 1);
});
test('transcript changes or source removal during the sole response discard the old plan without retry', async () => {
  for (const remove of [false, true]) {
    const { u, row, v } = source();
    let calls = 0;
    await assert.rejects(
      S.planShorts(u.id, row.id, range(), 'ai', async () => {
        calls++;
        if (remove) v.deleteSource(u.id, row.id);
        else
          v.setSourceSrt(
            u.id,
            row.id,
            lines.map(s => ({ ...s, text: 'CHANGED ' + s.text }))
          );
        return { text: output(11, 13), provider: 'fixture', model: 'local', cost: null };
      }),
      /바뀌|찾을 수/
    );
    assert.equal(calls, 1);
    assert.equal(S.shortsPlans().list(u.id).length, 0);
  }
});
