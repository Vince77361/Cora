import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { StyleProfiles, styleProfiles, styleInstructions } from '../lib/cora/platform/style';
import { platformDb } from '../lib/cora/platform/db';

const sample =
  '오늘은 책을 소개해요. 한 문장씩 차분하게 읽어요. 독자가 궁금한 점을 먼저 생각해요. 근거가 있는 내용만 적어요. 즐겁게 함께 읽어요. '.repeat(
    3
  );
function pending() {
  let resolve!: (s: string) => void;
  const promise = new Promise<string>(r => (resolve = r));
  return { promise, resolve };
}
function fixture() {
  const s = new CoraStore(':memory:'),
    a = s.signup('style-owner@example.test', 'synthetic-password'),
    b = s.signup('style-other@example.test', 'synthetic-password');
  return { s, a, b, sp: styleProfiles(s), db: platformDb(s) };
}
function raw(db: ReturnType<typeof platformDb>, id: string, brand: string) {
  return db.prepare('SELECT * FROM style_profiles WHERE user_id=? AND brand=?').get(id, brand);
}

test('late summary cannot resurrect a successfully deleted style profile', async () => {
  const { s, a, sp } = fixture();
  try {
    await sp.learn(a.id, '책방', [sample]);
    const wait = pending();
    const learn = sp.learn(a.id, '책방', [sample, sample], () => wait.promise);
    assert.equal(sp.delete(a.id, '책방'), true);
    wait.resolve('삭제 전 늦은 요약');
    await assert.rejects(learn, /문체 프로필이 바뀌었습니다/);
    assert.equal(sp.get(a.id, '책방'), null);
    assert.equal(sp.list(a.id).length, 0);
    assert.equal(styleInstructions(a.id, '책방', s), '');
    const marker = JSON.parse((raw(platformDb(s), a.id, '책방') as { body: string }).body);
    assert.deepEqual(Object.keys(marker).sort(), ['_deleted', '_revision']);
    assert.equal(marker._deleted, true);
    assert.equal(sp.delete(a.id, '책방'), false);
  } finally {
    s.close();
  }
});
test('late summary cannot overwrite a newer explicit profile from another service instance', async () => {
  const { s, a, sp, db } = fixture();
  try {
    await sp.learn(a.id, '책방', [sample]);
    const wait = pending();
    const learn = sp.learn(a.id, '책방', [sample], () => wait.promise);
    const other = new StyleProfiles(db);
    const newest = await other.learn(a.id, '책방', [sample, sample]);
    const before = raw(db, a.id, '책방');
    wait.resolve('옛 요약');
    await assert.rejects(learn, /문체 프로필이 바뀌었습니다/);
    assert.deepEqual(raw(db, a.id, '책방'), before);
    assert.deepEqual(sp.get(a.id, '책방'), newest);
  } finally {
    s.close();
  }
});
test('two first learns cannot silently replace the first saved profile', async () => {
  const { s, a, sp, db } = fixture();
  try {
    const wait = pending();
    const late = sp.learn(a.id, '새 브랜드', [sample], () => wait.promise);
    const first = await new StyleProfiles(db).learn(a.id, '새 브랜드', [sample, sample]);
    const before = raw(db, a.id, '새 브랜드');
    wait.resolve('먼저 요청했지만 나중에 도착');
    await assert.rejects(late, /문체 프로필이 바뀌었습니다/);
    assert.deepEqual(raw(db, a.id, '새 브랜드'), before);
    assert.deepEqual(sp.get(a.id, '새 브랜드'), first);
  } finally {
    s.close();
  }
});
test('failed generator fallback also refuses a changed profile without a second generator call', async () => {
  const { s, a, sp, db } = fixture();
  try {
    await sp.learn(a.id, '책방', [sample]);
    let reject!: (e: Error) => void,
      calls = 0;
    const wait = new Promise<string>((_, r) => (reject = r));
    const late = sp.learn(a.id, '책방', [sample], () => {
      calls++;
      return wait;
    });
    await sp.learn(a.id, '책방', [sample, sample]);
    const before = raw(db, a.id, '책방');
    reject(new Error('synthetic provider failure'));
    await assert.rejects(late, /문체 프로필이 바뀌었습니다/);
    assert.equal(calls, 1);
    assert.deepEqual(raw(db, a.id, '책방'), before);
  } finally {
    s.close();
  }
});
test('other brands and actors do not invalidate current summary; public profiles expose no internal revision', async () => {
  const { s, a, b, sp } = fixture();
  try {
    const wait = pending();
    const current = sp.learn(a.id, '책방', [sample], () => wait.promise);
    await sp.learn(a.id, '다른 브랜드', [sample, sample]);
    await sp.learn(b.id, '책방', [sample, sample]);
    wait.resolve('해요체. 원문에 근거한 문체.');
    const out = await current;
    assert.equal(out.summary, '해요체. 원문에 근거한 문체.');
    assert.deepEqual(sp.get(a.id, '책방'), out);
    assert.ok(styleInstructions(a.id, '책방', s).includes(out.summary));
    for (const p of [out, ...sp.list(a.id), sp.get(a.id, '책방')!])
      assert.deepEqual(
        Object.keys(p).sort(),
        ['brand', 'llm', 'stats', 'summary', 'updatedAt'].sort()
      );
    assert.equal(sp.get(b.id, '책방')!.summary, '');
  } finally {
    s.close();
  }
});
test('delete then explicit fresh learn works; legacy JSON stays readable until a new explicit replacement', async () => {
  const { s, a, sp, db } = fixture();
  try {
    const legacy = await sp.learn(a.id, '책방', [sample]);
    db.prepare('UPDATE style_profiles SET body=? WHERE user_id=? AND brand=?').run(
      JSON.stringify(legacy),
      a.id,
      '책방'
    );
    const before = raw(db, a.id, '책방');
    assert.deepEqual(sp.get(a.id, '책방'), legacy);
    sp.list(a.id);
    styleInstructions(a.id, '책방', s);
    assert.deepEqual(raw(db, a.id, '책방'), before);
    assert.equal(sp.delete(a.id, '책방'), true);
    const fresh = await sp.learn(a.id, '책방', [sample, sample]);
    assert.deepEqual(sp.get(a.id, '책방'), fresh);
    assert.equal(fresh.stats.samples, 2);
  } finally {
    s.close();
  }
});

test('identical public saves in the same clock tick still invalidate an older pending summary', async t => {
  const { s, a, sp, db } = fixture();
  try {
    t.mock.method(Date.prototype, 'toISOString', () => '2026-10-13T01:37:43.155Z');
    const first = await sp.learn(a.id, '책방', [sample]);
    const wait = pending();
    const late = sp.learn(a.id, '책방', [sample], () => wait.promise);
    assert.equal(sp.delete(a.id, '책방'), true);
    const recreated = await new StyleProfiles(db).learn(a.id, '책방', [sample]);
    assert.deepEqual(recreated, first);
    const before = raw(db, a.id, '책방');
    wait.resolve('삭제 전 요청의 뒤늦은 요약');
    await assert.rejects(late, /문체 프로필이 바뀌었습니다/);
    assert.deepEqual(raw(db, a.id, '책방'), before);
  } finally {
    s.close();
  }
});

test('a first pending learn cannot return after another learn was saved and explicitly deleted', async () => {
  const { s, a, sp, db } = fixture();
  try {
    const wait = pending();
    const late = sp.learn(a.id, '새 브랜드', [sample], () => wait.promise);
    const other = new StyleProfiles(db);
    await other.learn(a.id, '새 브랜드', [sample, sample]);
    assert.equal(other.delete(a.id, '새 브랜드'), true);
    const before = raw(db, a.id, '새 브랜드');
    wait.resolve('처음 요청의 늦은 요약');
    await assert.rejects(late, /문체 프로필이 바뀌었습니다/);
    assert.equal(sp.get(a.id, '새 브랜드'), null);
    assert.deepEqual(raw(db, a.id, '새 브랜드'), before);
  } finally {
    s.close();
  }
});

test('another SQLite connection can save and delete while first learn awaits, without resurrection', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cora-style-current-')),
    file = join(dir, 'synthetic.sqlite'),
    s = new CoraStore(file);
  let other: CoraStore | undefined;
  try {
    const a = s.signup('connection@example.test', 'synthetic-password'),
      sp = styleProfiles(s),
      wait = pending();
    const late = sp.learn(a.id, '책방', [sample], () => wait.promise);
    other = new CoraStore(file);
    const otherProfiles = styleProfiles(other);
    await otherProfiles.learn(a.id, '책방', [sample, sample]);
    assert.equal(otherProfiles.delete(a.id, '책방'), true);
    const before = raw(platformDb(other), a.id, '책방');
    wait.resolve('다른 연결에서 삭제한 뒤 늦은 요약');
    await assert.rejects(late, /문체 프로필이 바뀌었습니다/);
    assert.equal(sp.get(a.id, '책방'), null);
    assert.deepEqual(raw(platformDb(s), a.id, '책방'), before);
  } finally {
    other?.close();
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
