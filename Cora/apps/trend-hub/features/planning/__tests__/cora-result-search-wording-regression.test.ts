import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, sampleBrief, ideasFor } from '@/features/card-editor/utils/model';
import { preparationModules } from '@/features/planning/services/preparation-service';
import { resultLibrary } from '@/features/library/services/result-library';

function fixture() {
  const s = new CoraStore(':memory:'),
    actor = s.signup('independent@search.test', 'synthetic-password');
  const client = s.clients.save(actor.id, {
    name: '검색 검수',
    audience: '사람',
    goal: '확인',
    voice: '담백',
    visualRules: '여백',
    pillars: '자료',
    avoid: '성과 보장',
    accent: '#205b4a',
  });
  const p = preparationModules(s).p,
    run = p.reserve(actor.id, client.id, 'fixture', 'batch', {}, Date.now());
  p.finish(actor.id, run.id, 'succeeded', '', {}, Date.now());
  const save = (body: string) =>
    s.save(actor.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: client.id,
      idea: '독립 제목',
      caption: '독립 캡션',
      slides: [
        { id: 'first', headline: '첫 카드', body },
        { id: 'second', headline: '둘째', body: '설명' },
      ],
    })!;
  const add = (project: string | null, title = '독립 후보') =>
    p.addItem(
      actor.id,
      client.id,
      run.id,
      project as string,
      { title, reason: '저장 이유', sourceIds: [] },
      Date.now()
    );
  const find = (q: string, other: Parameters<typeof resultLibrary>[3] = {}) =>
    resultLibrary(s, actor.id, client.id, { q, ...other });
  const snapshot = () =>
    s.module('search-snapshot', db => () => ({
      schema: db
        .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
        .all(),
      tables: db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
        .all()
        .map(raw => {
          const row = raw as { name: string };
          return [
            row.name,
            db
              .prepare(
                'SELECT * FROM "' + String(row.name).replaceAll('"', '""') + '" ORDER BY rowid'
              )
              .all(),
          ];
        }),
    }))();
  return { s, actor, client, p, save, add, find, snapshot };
}

test('decoded wording filters counts and older pages before limit, without changing any initialized row', () => {
  const f = fixture();
  try {
    const project = f.save('본문에 "목표"를 기록합니다.');
    const ids = [];
    for (let i = 0; i < 25; i++) {
      const id = f.add(project.id);
      ids.push(id);
      f.p.classify(f.actor.id, f.client.id, id, 1, { folder: '검수', tags: ['자료'] });
      if (i === 0) f.p.decide(f.actor.id, f.client.id, id, 2, 'held');
    }
    const noise = f.save('검색하지 않는 문안');
    for (let i = 0; i < 22; i++) f.add(noise.id);
    f.find('');
    const before = f.snapshot();
    const a = f.find('"목표"', { folder: '검수', tag: '자료' }),
      b = f.find('"목표"', { folder: '검수', tag: '자료', before: a.next! });
    assert.equal(a.items.length, 20);
    assert.equal(b.items.length, 5);
    assert.equal(b.next, null);
    assert.deepEqual(
      [...a.items, ...b.items].map(x => x.id),
      ids.reverse()
    );
    assert.equal(
      a.counts.reduce((n, x) => n + x.count, 0),
      25
    );
    assert.equal(f.find('"목표"', { status: 'held' }).items.length, 1);
    assert.equal(
      f.find('"목표"', { status: 'held' }).counts.reduce((n, x) => n + x.count, 0),
      25
    );
    assert.deepEqual(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});

test('metadata-like text and literal newlines/backslashes match only when stored in wording', () => {
  const f = fixture();
  try {
    const text = 'headline base64 #112233 {자료}: \\문안\n다음 줄 "그대로" % _';
    f.add(f.save(text).id);
    for (const q of [
      'headline',
      'base64',
      '#112233',
      '{자료}:',
      '\\문안\n다음 줄',
      '"그대로"',
      '%',
      '_',
    ])
      assert.equal(f.find(q).items.length, 1, q);
    for (const q of ['"body"', 'first', '"type"', 'missing'])
      assert.equal(f.find(q).items.length, 0, q);
  } finally {
    f.s.close();
  }
});

test('current revision wording changes search; historical revision and unavailable candidate stay preserved', () => {
  const f = fixture();
  try {
    const first = f.save('옛 "문안"'),
      id = f.add(first.id);
    f.find('');
    const old = f.s.module(
      'old-revision-snapshot',
      db => () => db.prepare('SELECT * FROM revisions ORDER BY rowid').all()
    )();
    const { id: pid, version, createdAt, updatedAt, ...draft } = first;
    const second = f.s.save(
      f.actor.id,
      { ...draft, slides: draft.slides.map((x, i) => (i === 0 ? { ...x, body: '새 "문안"' } : x)) },
      pid,
      version
    )!;
    assert.equal(f.find('옛 "문안"').items.length, 0);
    assert.equal(f.find('새 "문안"').items[0].id, id);
    const rows = f.s.module(
      'all-revision-snapshot',
      db => () => db.prepare('SELECT * FROM revisions ORDER BY rowid').all()
    )();
    assert.deepEqual(rows.slice(0, old.length), old);
    f.s.delete(f.actor.id, pid, second.version);
    const before = f.snapshot();
    assert.equal(f.find('새 "문안"').items.length, 0);
    const unavailable = f.find('독립 후보', { availability: 'unavailable' });
    assert.equal(unavailable.items[0].project, null);
    assert.equal(unavailable.items[0].id, id);
    assert.deepEqual(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
