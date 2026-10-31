import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { strategyModule } from '@/features/planning/services/strategy';
import { emptyStrategy } from '@/features/planning/services/strategy-model';
import { WeeklyStore } from '@/features/planning/services/weekly';
import {
  savedMaterialAssets,
  savedMaterialText,
} from '@/features/brands/services/saved-material-assets';
function fixture() {
  const s = new CoraStore(':memory:'),
    o = s.signup('owner@materials.test', 'synthetic-password'),
    e = s.signup('editor@materials.test', 'synthetic-password'),
    x = s.signup('other@materials.test', 'synthetic-password'),
    input = {
      name: '합성 브랜드',
      audience: '독자',
      goal: '검수',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    },
    c = s.clients.save(o.id, input),
    other = s.clients.save(o.id, { ...input, name: '다른 브랜드' }),
    db = s.module('material-test-db', db => db),
    snapshot = () =>
      JSON.stringify(
        db
          .prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name')
          .all()
          .map((t: any) => ({
            t,
            rows: t.type !== 'table' ? [] : db.prepare('SELECT * FROM "' + t.name + '"').all(),
          }))
      );
  return { s, o, e, x, c, other, db, snapshot };
}
function seed(f: ReturnType<typeof fixture>) {
  const m = strategyModule(f.s),
    draft = {
      ...emptyStrategy(),
      knowledge: [
        {
          id: 'fact-one',
          title: '한글 자료',
          text: 'PRIVATE_TEXT 한글 & 기호\n둘째 줄',
          url: 'https://example.test/source',
          enabled: false,
          origin: {
            kind: 'pdf' as const,
            name: '합성.pdf',
            importedAt: '2026-10-12T00:00:00Z',
            truncated: true,
          },
        },
      ],
    };
  m.save(f.o.id, f.c.id, 0, draft);
  const weekly = f.s.module('weekly', db => new WeeklyStore(db));
  const source = weekly.addSource(f.o.id, f.c.id, {
    title: '주간 소재',
    text: 'PRIVATE_WEEKLY 원문 줄바꿈\n끝',
    url: '',
    publishedOn: '',
  });
  return { m, draft, weekly, source };
}
test('missing material modules return empty without table initialization or data writes', () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      r = savedMaterialAssets(f.s, f.o.id, f.c.id);
    assert.equal(r.total, 0);
    assert.deepEqual(r.unavailableModules, []);
    assert.equal(r.policy.originalUploadRecovered, false);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('combined metadata excludes raw text; explicit source and text return exact UTF8 bytes and retained provenance', () => {
  const f = fixture();
  try {
    const { draft } = seed(f),
      before = f.snapshot(),
      r = savedMaterialAssets(f.s, f.o.id, f.c.id);
    assert.equal(r.total, 2);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_|owner@materials/);
    const item = r.items.find(i => i.kind === 'knowledge')!,
      out = savedMaterialText(f.s, f.o.id, f.c.id, item.kind, item.id, item.snapshotHash);
    assert.equal(out.source.text, draft.knowledge[0].text);
    assert.equal(out.source.enabled, false);
    assert.equal(out.source.origin?.truncated, true);
    assert.equal(out.source.profileVersion, 1);
    assert.deepEqual(out.bytes, Buffer.from(draft.knowledge[0].text));
    assert.equal(item.textSha256, createHash('sha256').update(out.bytes).digest('hex'));
    assert.equal(item.textBytes, out.bytes.length);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('accepted client editor can read; invitation, reviewer, other client and revoked editor cannot', () => {
  const f = fixture();
  try {
    seed(f);
    assert.throws(() => savedMaterialAssets(f.s, f.x.id, f.c.id), /NOT_FOUND/);
    const invite = f.s.team.invite(f.o.id, f.e.email, 'editor', [], [f.c.id]);
    assert.throws(() => savedMaterialAssets(f.s, f.e.id, f.c.id), /NOT_FOUND/);
    const active = f.s.team.respond(f.e.id, invite.id, true, invite.version),
      item = savedMaterialAssets(f.s, f.e.id, f.c.id).items[0];
    assert.equal(
      savedMaterialText(f.s, f.e.id, f.c.id, item.kind, item.id, item.snapshotHash).source.id,
      item.id
    );
    assert.throws(() => savedMaterialAssets(f.s, f.e.id, f.other.id), /NOT_FOUND/);
    f.s.team.remove(f.o.id, active.id, active.version);
    assert.throws(
      () => savedMaterialText(f.s, f.e.id, f.c.id, item.kind, item.id, item.snapshotHash),
      /NOT_FOUND/
    );
    const review = f.s.team.invite(f.o.id, f.e.email, 'reviewer', [], [f.c.id]);
    f.s.team.respond(f.e.id, review.id, true, review.version);
    assert.throws(() => savedMaterialAssets(f.s, f.e.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('current profile version/hash and removed material block old selections', () => {
  const f = fixture();
  try {
    const { m, draft } = seed(f),
      item = savedMaterialAssets(f.s, f.o.id, f.c.id).items[0];
    m.save(f.o.id, f.c.id, 1, {
      ...draft,
      knowledge: [{ ...draft.knowledge[0], text: '바뀐 현재 원문' }],
    });
    assert.throws(
      () => savedMaterialText(f.s, f.o.id, f.c.id, item.kind, item.id, item.snapshotHash),
      /CONFLICT/
    );
    const now = savedMaterialAssets(f.s, f.o.id, f.c.id).items[0];
    assert.equal(now.profileVersion, 2);
    m.save(f.o.id, f.c.id, 2, { ...draft, knowledge: [] });
    assert.throws(
      () => savedMaterialText(f.s, f.o.id, f.c.id, item.kind, item.id, item.snapshotHash),
      /NOT_FOUND/
    );
    assert.equal(m.briefs(f.o.id, f.c.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('title search and twenty-row cursors bind complete snapshot, scope and search; edits force explicit refresh', () => {
  const f = fixture();
  try {
    const { weekly, source } = seed(f);
    for (let n = 0; n < 23; n++)
      weekly.addSource(f.o.id, f.c.id, {
        title: '찾을 소재 ' + n,
        text: 'PRIVATE ' + n + ' 합성 원문 충분한 길이',
      });
    const first = savedMaterialAssets(f.s, f.o.id, f.c.id, { search: '찾을' });
    assert.equal(first.total, 23);
    assert.equal(first.items.length, 20);
    const last = savedMaterialAssets(f.s, f.o.id, f.c.id, {
      search: '찾을',
      cursor: first.nextCursor,
    });
    assert.equal(last.items.length, 3);
    assert.equal(new Set([...first.items, ...last.items].map(i => i.id)).size, 23);
    assert.throws(
      () =>
        savedMaterialAssets(f.s, f.o.id, f.other.id, { search: '찾을', cursor: first.nextCursor }),
      /INVALID_EXPORT/
    );
    assert.throws(
      () => savedMaterialAssets(f.s, f.o.id, f.c.id, { cursor: first.nextCursor }),
      /INVALID_EXPORT/
    );
    assert.equal(savedMaterialAssets(f.s, f.o.id, f.c.id, { search: '%' }).total, 0);
    assert.equal(savedMaterialAssets(f.s, f.o.id, f.c.id, { search: 'PRIVATE' }).total, 0);
    f.db.prepare('DELETE FROM weekly_sources WHERE id=?').run(source.id);
    assert.throws(
      () => savedMaterialAssets(f.s, f.o.id, f.c.id, { search: '찾을', cursor: first.nextCursor }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('scoped corruption stays unavailable without exposing malformed text; unrelated brand corruption is excluded', () => {
  const f = fixture();
  try {
    const { weekly, source } = seed(f),
      other = weekly.addSource(f.o.id, f.other.id, {
        title: 'OTHER_SECRET',
        text: 'OTHER_SECRET_RAW 원문',
      });
    f.db
      .prepare('UPDATE weekly_sources SET body=? WHERE id IN (?,?)')
      .run('{PRIVATE_BROKEN', source.id, other.id);
    f.db
      .prepare('UPDATE strategy_profiles SET body=? WHERE client_id=?')
      .run('{PRIVATE_PROFILE', f.c.id);
    const before = f.snapshot(),
      r = savedMaterialAssets(f.s, f.o.id, f.c.id);
    assert.equal(r.total, 1);
    assert.equal(r.items[0].status, 'unavailable');
    assert.deepEqual(r.unavailableModules, ['knowledge']);
    assert.doesNotMatch(JSON.stringify(r), /PRIVATE_|OTHER_SECRET/);
    assert.throws(
      () => savedMaterialText(f.s, f.o.id, f.c.id, 'weekly', source.id, 'a'.repeat(64)),
      /MATERIAL_INVALID/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('input limits and stored long weekly URLs are preserved; unknown module JSON is not repaired', () => {
  const f = fixture();
  try {
    const { weekly } = seed(f),
      url = 'https://example.test/' + 'x'.repeat(1100);
    weekly.addSource(f.o.id, f.c.id, { title: '긴 주소', text: '현재 저장 자료 충분한 길이', url });
    assert.equal(savedMaterialAssets(f.s, f.o.id, f.c.id, { search: '긴 주소' }).items[0].url, url);
    const before = f.snapshot();
    for (const opt of [
      { search: 1 },
      { search: 'x'.repeat(81) },
      { cursor: '' },
      { cursor: Buffer.from('null').toString('base64url') },
    ])
      assert.throws(() => savedMaterialAssets(f.s, f.o.id, f.c.id, opt), /INVALID_EXPORT/);
    assert.throws(
      () => savedMaterialText(f.s, f.o.id, f.c.id, 'weekly', 'x', 'bad'),
      /INVALID_EXPORT/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});

test('same-version stored changes invalidate exact hash; duplicate knowledge IDs become an unavailable module', () => {
  const f = fixture();
  try {
    const { draft, source } = seed(f),
      item = savedMaterialAssets(f.s, f.o.id, f.c.id).items.find(i => i.kind === 'weekly')!;
    const v = JSON.parse(
      String(
        (
          f.db.prepare('SELECT body FROM weekly_sources WHERE id=?').get(source.id) as {
            body: string;
          }
        ).body
      )
    );
    f.db
      .prepare('UPDATE weekly_sources SET body=? WHERE id=?')
      .run(JSON.stringify({ ...v, text: '同じ版の改変 원문' }), source.id);
    assert.throws(
      () => savedMaterialText(f.s, f.o.id, f.c.id, 'weekly', source.id, item.snapshotHash),
      /CONFLICT/
    );
    f.db
      .prepare('UPDATE strategy_profiles SET body=? WHERE client_id=?')
      .run(
        JSON.stringify({ ...draft, knowledge: [draft.knowledge[0], draft.knowledge[0]] }),
        f.c.id
      );
    const before = f.snapshot(),
      r = savedMaterialAssets(f.s, f.o.id, f.c.id);
    assert.deepEqual(r.unavailableModules, ['knowledge']);
    assert.equal(
      r.items.some(i => i.kind === 'knowledge'),
      false
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
