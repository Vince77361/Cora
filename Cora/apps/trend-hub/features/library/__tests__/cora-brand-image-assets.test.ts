import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  brandImageAssets,
  productionImageAssets,
} from '@/features/library/services/production-image-assets';
const src =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
function fixture() {
  const s = new CoraStore(':memory:'),
    o = s.signup('owner@brand-images.test', 'synthetic-password'),
    e = s.signup('editor@brand-images.test', 'synthetic-password'),
    x = s.signup('other@brand-images.test', 'synthetic-password'),
    input = {
      name: '合성 브랜드',
      audience: '팀',
      goal: '검수',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    },
    c = s.clients.save(o.id, input),
    other = s.clients.save(o.id, { ...input, name: '다른 브랜드' }),
    draft = {
      ...outline({ ...sampleBrief, material: 'PRIVATE_MATERIAL' }, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      idea: '한글 사진',
      slides: [
        {
          id: 'one',
          headline: '원문 제목',
          body: 'PRIVATE_BODY',
          image: src,
          layers: [
            {
              id: 'hidden',
              type: 'logo' as const,
              src,
              x: 0,
              y: 0,
              w: 30,
              h: 30,
              z: 0,
              hidden: true,
            },
          ],
        },
        { id: 'two', headline: '다음', body: '본문' },
      ],
    },
    p = s.save(o.id, draft)!,
    db = s.module('brand-image-test-inspector', db => db);
  const snapshot = () =>
    JSON.stringify(
      db
        .prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name')
        .all()
        .map((t: any) => ({
          t,
          rows: t.type !== 'table' ? [] : db.prepare('SELECT * FROM "' + t.name + '"').all(),
        }))
    );
  return { s, o, e, x, c, other, draft, p, db, snapshot };
}
test('brand images report current scoped content metadata including empty rows, with no bytes/source text/DDL/writes', () => {
  const f = fixture();
  try {
    f.s.save(f.o.id, {
      ...f.draft,
      idea: '빈 콘텐츠',
      slides: f.draft.slides.map(({ image, layers, ...s }) => s),
    });
    f.s.save(f.o.id, { ...f.draft, clientId: f.other.id, idea: 'SECRET_OTHER_BRAND' });
    f.s.save(f.x.id, { ...f.draft, clientId: undefined, idea: 'SECRET_OTHER_OWNER' });
    const before = f.snapshot(),
      r = brandImageAssets(f.s, f.o.id, f.c.id);
    assert.equal(r.total, 2);
    assert.equal(r.items.length, 2);
    assert.equal(r.items[0].status, 'empty');
    assert.equal(r.items[1].status, 'available');
    const a = r.items[1];
    assert.equal(a.assetCount, 1);
    assert.equal(a.referenceCount, 2);
    assert.equal(
      a.snapshotHash,
      productionImageAssets(f.s, f.o.id, f.c.id, f.p.id, 1).source.snapshotHash
    );
    assert.doesNotMatch(JSON.stringify(r), /data:image|PRIVATE_|SECRET_|owner@|body|caption/);
    assert.equal(r.policy.originalUploadRecovered, false);
    assert.equal(r.policy.imageDecodeQualityVerified, false);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('brand images require current owner or accepted client-scoped editor; invitation/reviewer/revoked grants deny', () => {
  const f = fixture();
  try {
    assert.throws(() => brandImageAssets(f.s, f.x.id, f.c.id), /NOT_FOUND/);
    const invitation = f.s.team.invite(f.o.id, f.e.email, 'editor', [], [f.c.id]);
    assert.throws(() => brandImageAssets(f.s, f.e.id, f.c.id), /NOT_FOUND/);
    const active = f.s.team.respond(f.e.id, invitation.id, true, invitation.version);
    assert.equal(brandImageAssets(f.s, f.e.id, f.c.id).total, 1);
    assert.throws(() => brandImageAssets(f.s, f.e.id, f.other.id), /NOT_FOUND/);
    f.s.team.remove(f.o.id, active.id, active.version);
    assert.throws(() => brandImageAssets(f.s, f.e.id, f.c.id), /NOT_FOUND/);
    const review = f.s.team.invite(f.o.id, f.e.email, 'reviewer', [], [f.c.id]);
    f.s.team.respond(f.e.id, review.id, true, review.version);
    assert.throws(() => brandImageAssets(f.s, f.e.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('ten-content registration-order pages retain whole counts and scope/search-bound anchors, without duplicates', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 22; i++) f.s.save(f.o.id, { ...f.draft, idea: '일치 ' + i });
    let r = brandImageAssets(f.s, f.o.id, f.c.id),
      ids = r.items.map(p => p.projectId);
    assert.equal(r.total, 23);
    assert.equal(r.items.length, 10);
    assert.ok(r.nextCursor);
    const cursor = r.nextCursor!;
    assert.throws(() => brandImageAssets(f.s, f.o.id, f.other.id, { cursor }), /INVALID_EXPORT/);
    assert.throws(
      () => brandImageAssets(f.s, f.o.id, f.c.id, { cursor, search: '일치' }),
      /INVALID_EXPORT/
    );
    r = brandImageAssets(f.s, f.o.id, f.c.id, { cursor });
    ids.push(...r.items.map(p => p.projectId));
    assert.equal(r.total, 23);
    r = brandImageAssets(f.s, f.o.id, f.c.id, { cursor: r.nextCursor! });
    ids.push(...r.items.map(p => p.projectId));
    assert.equal(r.items.length, 3);
    assert.equal(r.nextCursor, null);
    assert.equal(new Set(ids).size, 23);
    assert.equal(brandImageAssets(f.s, f.o.id, f.c.id, { search: ' 일치 ' }).total, 22);
    assert.equal(brandImageAssets(f.s, f.o.id, f.c.id, { search: '%' }).total, 0);
  } finally {
    f.s.close();
  }
});
test('saved edits change current version/hash, moves/deletion remove current assets, vanished cursors force refresh', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 11; i++) f.s.save(f.o.id, { ...f.draft, idea: 'page ' + i });
    const first = brandImageAssets(f.s, f.o.id, f.c.id),
      cursor = first.nextCursor!,
      anchor = JSON.parse(Buffer.from(cursor, 'base64url').toString()).id;
    const p = f.s.save(
      f.o.id,
      { ...f.draft, idea: '현재 제목', slides: f.draft.slides.map(({ image, layers, ...s }) => s) },
      f.p.id,
      1
    )!;
    const item = brandImageAssets(f.s, f.o.id, f.c.id, { search: '현재 제목' }).items[0];
    assert.equal(item.projectVersion, 2);
    assert.equal(item.status, 'empty');
    assert.throws(() => productionImageAssets(f.s, f.o.id, f.c.id, p.id, 1), /CONFLICT/);
    f.s.save(f.o.id, { ...f.draft, clientId: f.other.id }, p.id, 2);
    assert.equal(brandImageAssets(f.s, f.o.id, f.c.id, { search: '현재 제목' }).total, 0);
    f.s.delete(f.o.id, anchor, 1);
    assert.throws(() => brandImageAssets(f.s, f.o.id, f.c.id, { cursor }), /CONFLICT/);
  } finally {
    f.s.close();
  }
});
test('invalid scoped images remain explicit unavailable rows; unrelated corrupt JSON does not fail or leak', () => {
  const f = fixture();
  try {
    const bad = f.s.save(f.o.id, { ...f.draft, idea: '손상 사진' })!,
      unrelated = f.s.save(f.o.id, { ...f.draft, clientId: f.other.id })!;
    f.db.prepare('UPDATE projects SET body=? WHERE id=?').run(
      JSON.stringify({
        ...f.draft,
        idea: '손상 사진',
        slides: [{ ...f.draft.slides[0], image: 'data:image/png;base64,eA==' }, f.draft.slides[1]],
      }),
      bad.id
    );
    f.db.prepare('UPDATE projects SET body=? WHERE id=?').run('{invalid', unrelated.id);
    const before = f.snapshot(),
      r = brandImageAssets(f.s, f.o.id, f.c.id);
    assert.equal(r.total, 2);
    assert.equal(r.items[0].status, 'unavailable');
    assert.equal(r.items[0].reason, 'invalid_saved_images');
    assert.equal(r.items[1].status, 'available');
    assert.equal(r.policy.unscopedCorruptRowsIncluded, false);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('invalid brand/search/cursor inputs fail without writes; empty current brand returns an honest empty page', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    assert.equal(brandImageAssets(f.s, f.o.id, f.other.id).total, 0);
    for (const client of [null, '../x', 3])
      assert.throws(() => brandImageAssets(f.s, f.o.id, client), /INVALID_EXPORT/);
    for (const options of [
      { search: 3 },
      { search: 'x'.repeat(81) },
      { cursor: '' },
      { cursor: 'x'.repeat(513) },
      { cursor: Buffer.from('null').toString('base64url') },
      {
        cursor: Buffer.from(
          JSON.stringify({ clientId: f.c.id, search: '', id: '../bad' })
        ).toString('base64url'),
      },
    ])
      assert.throws(() => brandImageAssets(f.s, f.o.id, f.c.id, options), /INVALID_EXPORT/);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
