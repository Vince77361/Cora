import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CoraStore, store } from '@/lib/db/store';
import { VideoStore } from '@/features/video/services/db';
import { ShortsPlans, shortsSourceHash } from '@/features/video/services/shorts';
import {
  ShortsHumanReviews,
  shortsScoreDefinition,
  shortsScoreUncertainty,
} from '@/features/video/utils/shorts-human-review';
import { AccountService } from '@/features/auth/services/account';
import type { DatabaseSync } from 'node:sqlite';
import { noParams } from '@/tests/support/route-params';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-human-shorts-'));
process.env.CORA_DATA_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const fields = {
  sentence: 'good',
  context: 'needs_work',
  goal: 'unreviewed',
  note: '  한국어 문장은 끝나지만 앞 장면의 대상을 다시 설명해야 합니다.\n확인한 원문을 보존합니다.  ',
} as const;
function setup(s = new CoraStore(':memory:')) {
  const u = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password'),
    other = s.signup(randomUUID() + '@synthetic.test', 'synthetic-password');
  const db = s.module('fixture-db', d => d),
    v = s.module('fixture-video', d => new VideoStore(d)),
    src = v.addSource(u.id, '한국어.mp4', 'mp4', 1);
  v.finishSource(u.id, src.id, { duration: 24, width: 1280, height: 720, hasAudio: false });
  v.setSourceSrt(u.id, src.id, [
    { index: 1, start: 0, end: 11, text: '핵심은 원문과 앞뒤 맥락입니다.' },
    { index: 2, start: 12, end: 23, text: '방법을 설명하고 문장을 마칩니다.' },
  ]);
  new ShortsPlans(db);
  const planId = randomUUID(),
    source = v.getSource(u.id, src.id)!;
  const candidate = {
    startIndex: 1,
    endIndex: 1,
    start: 0,
    end: 11,
    duration: 11,
    title: '한국어 문장',
    hook: '핵심은',
    reason: '목적 단어 1회',
    keyword: '핵심',
    score: 82,
  };
  const input = {
    theme: 'howto',
    custom: '',
    count: 1,
    minSec: 8,
    maxSec: 16,
    audience: '',
    _sourceHash: shortsSourceHash(source),
  };
  db.prepare('INSERT INTO video_short_plans VALUES(?,?,?,?,?,?,?,?,?,?)').run(
    planId,
    u.id,
    src.id,
    'howto',
    'rules',
    JSON.stringify(input),
    JSON.stringify([candidate]),
    '[]',
    null,
    '2026-10-13T00:00:00Z'
  );
  const h = s.module('fixture-reviews', d => new ShortsHumanReviews(s, d));
  return { s, u, other, db, v, src, planId, h, candidate };
}
const rows = (db: DatabaseSync) => db.prepare('SELECT * FROM video_short_plans ORDER BY id').all();
const schema = (db: DatabaseSync) =>
  db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
const present = (db: DatabaseSync) =>
  !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='video_short_reviews'").get();
test('empty lookup and unauthorized first save create no review table or other schema', () => {
  const f = setup();
  try {
    const before = schema(f.db),
      old = rows(f.db),
      ctx = f.h.get(f.u.id, f.planId, 0);
    assert.equal(ctx.version, 0);
    assert.deepEqual(ctx.reviews, []);
    assert.equal(present(f.db), false);
    assert.throws(() => f.h.get(f.other.id, f.planId, 0), /NOT_FOUND/);
    assert.throws(
      () => f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, fields, () => false),
      /UNAUTHORIZED/
    );
    assert.throws(
      () =>
        f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, {
          ...fields,
          context: 'unreviewed',
          sentence: 'unreviewed',
        }),
      /하나 이상/
    );
    assert.deepEqual(schema(f.db), before);
    assert.deepEqual(rows(f.db), old);
  } finally {
    f.s.close();
  }
});
test('explicit observations append versions and keep exact text, plan, score, source and old assessment', () => {
  const f = setup();
  try {
    const raw = rows(f.db),
      src = f.v.getSource(f.u.id, f.src.id),
      ctx = f.h.get(f.u.id, f.planId, 0),
      r1 = f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, fields);
    assert.equal(r1.note, fields.note);
    assert.deepEqual(r1.candidate, f.candidate);
    assert.equal(r1.version, 1);
    const r2 = f.h.save(f.u.id, f.planId, 0, 1, ctx.planHash, {
      ...fields,
      note: '한국어 맥락을 사람이 다시 확인했습니다.',
      context: 'good',
    });
    assert.equal(r2.version, 2);
    const hist = f.h.get(f.u.id, f.planId, 0);
    assert.deepEqual(hist.reviews[1], { ...r1, current: true });
    assert.equal(hist.version, 2);
    assert.throws(() => f.h.save(f.u.id, f.planId, 0, 1, ctx.planHash, fields), /STALE/);
    assert.equal(f.h.get(f.u.id, f.planId, 0).version, 2);
    assert.deepEqual(rows(f.db), raw);
    assert.deepEqual(f.v.getSource(f.u.id, f.src.id), src);
  } finally {
    f.s.close();
  }
});
test('wrong owner, candidate, hash, enum, version and overlong notes reject before first DDL', () => {
  const f = setup();
  try {
    const before = schema(f.db),
      ctx = f.h.get(f.u.id, f.planId, 0);
    for (const [actor, i, v, h, fieldsValue] of [
      [f.other.id, 0, 0, ctx.planHash, fields],
      [f.u.id, 1, 0, ctx.planHash, fields],
      [f.u.id, 0, 0, 'a'.repeat(64), fields],
      [f.u.id, 0, -1, ctx.planHash, fields],
      [f.u.id, 0, 0, ctx.planHash, { ...fields, sentence: 'yes' }],
      [f.u.id, 0, 0, ctx.planHash, { ...fields, note: '가'.repeat(2001) }],
    ]) {
      assert.throws(() => f.h.save(actor as string, f.planId, i, v, h, fieldsValue));
    }
    assert.throws(() => f.h.get(f.u.id, f.planId, -1));
    assert.throws(() => f.h.get(f.u.id, f.planId, 0.5));
    assert.equal(present(f.db), false);
    assert.deepEqual(schema(f.db), before);
  } finally {
    f.s.close();
  }
});
test('changed or removed source and legacy hashless plans retain history but refuse new assessments', () => {
  for (const mode of ['text', 'duration', 'deleted', 'legacy']) {
    const f = setup();
    try {
      const ctx = f.h.get(f.u.id, f.planId, 0),
        r = f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, fields);
      if (mode === 'text')
        f.v.setSourceSrt(f.u.id, f.src.id, [
          { index: 1, start: 0, end: 11, text: '바뀐 한국어 원문입니다.' },
        ]);
      if (mode === 'duration')
        f.v.finishSource(f.u.id, f.src.id, {
          duration: 23,
          width: 1280,
          height: 720,
          hasAudio: false,
        });
      if (mode === 'deleted') f.v.deleteSource(f.u.id, f.src.id);
      if (mode === 'legacy')
        f.db
          .prepare('UPDATE video_short_plans SET input=? WHERE id=?')
          .run(JSON.stringify({ ...ctx.input }), f.planId);
      const cur = f.h.get(f.u.id, f.planId, 0);
      assert.equal(cur.sourceCurrent, false);
      assert.deepEqual(cur.reviews[0], { ...r, current: false });
      assert.throws(() => f.h.save(f.u.id, f.planId, 0, 1, cur.planHash, fields), /STALE/);
      assert.equal(f.h.get(f.u.id, f.planId, 0).version, 1);
    } finally {
      f.s.close();
    }
  }
});
test('full stored plan fingerprint detects changed candidate text and keeps observations on their original snapshot', () => {
  const f = setup();
  try {
    const ctx = f.h.get(f.u.id, f.planId, 0),
      r = f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, fields);
    f.db
      .prepare('UPDATE video_short_plans SET candidates=? WHERE id=?')
      .run(JSON.stringify([{ ...f.candidate, title: '다른 제목', score: 31 }]), f.planId);
    const cur = f.h.get(f.u.id, f.planId, 0);
    assert.notEqual(cur.planHash, ctx.planHash);
    assert.equal(cur.reviews[0].current, false);
    assert.deepEqual(cur.reviews[0].candidate, r.candidate);
    assert.throws(() => f.h.save(f.u.id, f.planId, 0, 1, ctx.planHash, fields), /STALE/);
  } finally {
    f.s.close();
  }
});
test('authorization revoked after insertion rolls back first table and review together', () => {
  const f = setup();
  try {
    const ctx = f.h.get(f.u.id, f.planId, 0),
      before = schema(f.db);
    let checks = 0;
    assert.throws(
      () => f.h.save(f.u.id, f.planId, 0, 0, ctx.planHash, fields, () => ++checks === 1),
      /UNAUTHORIZED/
    );
    assert.equal(checks, 2);
    assert.deepEqual(schema(f.db), before);
    assert.deepEqual(f.h.get(f.u.id, f.planId, 0).reviews, []);
  } finally {
    f.s.close();
  }
});
test('another SQLite connection cannot overwrite a separately committed human assessment', () => {
  const file = path.join(dir, randomUUID() + '.sqlite'),
    f = setup(new CoraStore(file)),
    s2 = new CoraStore(file),
    h2 = s2.module('reviews', db => new ShortsHumanReviews(s2, db));
  try {
    const c = f.h.get(f.u.id, f.planId, 0);
    assert.equal(h2.get(f.u.id, f.planId, 0).version, 0);
    f.h.save(f.u.id, f.planId, 0, 0, c.planHash, fields);
    assert.throws(() => h2.save(f.u.id, f.planId, 0, 0, c.planHash, fields), /STALE/);
    assert.equal(h2.get(f.u.id, f.planId, 0).reviews.length, 1);
  } finally {
    s2.close();
    f.s.close();
  }
});
test('existing account export and deletion include only owned human observations', async () => {
  const f = setup();
  try {
    const c = f.h.get(f.u.id, f.planId, 0),
      r = f.h.save(f.u.id, f.planId, 0, 0, c.planHash, fields),
      a = f.s.module('account', db => new AccountService(db));
    const exported = a.export(f.u.id).tables.video_short_reviews as { body: string }[];
    assert.equal(JSON.parse(exported[0].body).note, r.note);
    assert.equal(a.export(f.other.id).tables.video_short_reviews, undefined);
    const deleted = await a.delete(f.u.id);
    assert.equal(deleted.deleted.video_short_reviews, 1);
    assert.equal(
      (f.db.prepare('SELECT COUNT(*) n FROM video_short_reviews').get() as { n: number }).n,
      0
    );
  } finally {
    f.s.close();
  }
});
test('score definition separates rule-relative ranking, AI judgement and unvalidated outcome probability', () => {
  assert.match(shortsScoreDefinition('rules'), /同|같은 추천 요청/);
  assert.match(shortsScoreDefinition('rules'), /가장 높은.*100/);
  assert.match(shortsScoreDefinition('ai'), /AI가 제시한 0~100/);
  assert.match(shortsScoreUncertainty, /조회수·바이럴·성공 확률이 아니/);
  const src = readFileSync('features/video/utils/shorts-human-review.ts', 'utf8');
  assert.ok(!src.includes('generateText('));
  assert.ok(!src.includes('renderShort('));
});
test('direct route functions enforce session, same-origin, exact selection and post-body login expiry', async () => {
  const f = setup(store()),
    { NextRequest } = await import('next/server'),
    route = await import('@/app/api/cora/video-shorts/route'),
    token = f.s.createSession(f.u.id);
  const required = (r: Response | undefined) => {
    assert.ok(r);
    return r;
  };
  const origin = 'http://localhost:3212',
    headers = {
      'content-type': 'application/json',
      origin,
      host: 'localhost:3212',
      cookie: 'cora_session=' + token,
    };
  const url = origin + '/api/cora/video-shorts',
    query = '?planId=' + f.planId + '&candidateIndex=0';
  const get = await route.GET(new NextRequest(url + query, { headers }), noParams);
  assert.ok(get);
  assert.equal(get.status, 200);
  const ctx = await get.json();
  const payload = {
    action: 'human-review',
    planId: f.planId,
    candidateIndex: 0,
    expectedVersion: 0,
    planHash: ctx.planHash,
    fields,
  };
  const denied = await route.POST(
    new NextRequest(url, {
      method: 'POST',
      headers: { ...headers, origin: 'http://wrong.test' },
      body: JSON.stringify(payload),
    }),
    noParams
  );
  assert.ok(denied);
  assert.equal(denied.status, 403);
  const ok = await route.POST(
    new NextRequest(url, { method: 'POST', headers, body: JSON.stringify(payload) }),
    noParams
  );
  assert.ok(ok);
  assert.equal(ok.status, 201);
  const stale = await route.POST(
    new NextRequest(url, { method: 'POST', headers, body: JSON.stringify(payload) }),
    noParams
  );
  assert.ok(stale);
  assert.equal(stale.status, 409);
  const missing = await route.GET(
    new NextRequest(url + '?planId=' + f.planId, { headers }),
    noParams
  );
  assert.ok(missing);
  assert.equal(missing.status, 400);
  const otherToken = f.s.createSession(f.other.id);
  assert.equal(
    required(
      await route.GET(
        new NextRequest(url + query, {
          headers: { ...headers, cookie: 'cora_session=' + otherToken },
        }),
        noParams
      )
    ).status,
    404
  );
  const legacy = await route.GET(new NextRequest(url, { headers }), noParams);
  assert.ok(legacy);
  assert.equal(legacy.status, 200);
  assert.deepEqual(Object.keys(await legacy.json()).sort(), ['plans', 'themes', 'whisper']);
  let pendingBody!: ReadableStreamDefaultController<Uint8Array>;
  const waiting = route.POST(
    new NextRequest(url, {
      method: 'POST',
      headers,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          pendingBody = c;
        },
      }),
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]),
    noParams
  );
  // POST has synchronously authenticated and is now awaiting the body.
  f.s.logout(token);
  pendingBody.enqueue(new TextEncoder().encode(JSON.stringify({ ...payload, expectedVersion: 1 })));
  pendingBody.close();
  const expired = await waiting;
  assert.ok(expired);
  assert.equal(expired.status, 401);
  assert.equal(
    required(await route.GET(new NextRequest(url + query, { headers }), noParams)).status,
    401
  );
  assert.equal(f.h.get(f.u.id, f.planId, 0).version, 1);
  f.s.logout(otherToken);
});
