import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  productionDocumentSource,
  savedDocumentInput,
  savedDocumentPackage,
  assertSavedDocumentCurrent,
} from '@/features/library/services/production-document';
import { releaseDenial } from '@/lib/http/release';
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@document.test', 'synthetic-password'),
    editor = s.signup('editor@document.test', 'synthetic-password'),
    other = s.signup('other@document.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '합성 문서',
    audience: '담당',
    goal: '편집',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const layer = {
    type: 'text' as const,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    fontSize: 28,
    color: '#ffffff',
    weight: 400 as const,
    align: 'left' as const,
  };
  const draft = {
    ...outline({ ...sampleBrief, material: 'PRIVATE_SOURCE' }, ideasFor(sampleBrief)[0]),
    clientId: client.id,
    reviewNotes: 'PRIVATE_REVIEW',
    caption: '  캡션 & <끝>\n\n탭\t보존 😀\rCR',
    slides: [
      {
        id: 'first',
        headline: '  첫 한글 & <제목>  ',
        body: '앞줄\n\n뒷줄\t 공백  ',
        subtitle: '자막\n둘째 줄',
        image: 'data:image/png;base64,iVBORw0KGgo=',
        layers: [
          { ...layer, id: 'higher', z: 9, text: '추가 글자 둘째' },
          { ...layer, id: 'hidden', z: 0, text: 'HIDDEN_TEXT', hidden: true },
          { ...layer, id: 'zero', z: 1, text: 'ZERO_TEXT', opacity: 0 },
          { ...layer, id: 'lower', z: 3, text: '  추가 첫째\n글자  ' },
        ],
      },
      { id: 'second', headline: '둘째', body: '원문 보존' },
    ],
  };
  const p = s.save(owner.id, draft)!,
    source = productionDocumentSource(s, owner.id, client.id, p.id, 1),
    body = {
      action: 'export-saved-document',
      confirm: true,
      actorId: owner.id,
      clientId: client.id,
      projectId: p.id,
      version: 1,
      snapshotHash: source.snapshotHash,
    };
  const invite = s.team.invite(owner.id, editor.email, 'editor', [], [client.id]),
    grant = s.team.respond(editor.id, invite.id, true, invite.version),
    db = s.module('document-test', db => db);
  const snapshot = () =>
    JSON.stringify(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all()) +
    JSON.stringify(db.prepare('SELECT * FROM projects').all()) +
    JSON.stringify(db.prepare('SELECT * FROM revisions').all());
  return { s, owner, editor, other, client, draft, p, source, body, grant, db, snapshot };
}
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    files: Record<string, string> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    assert.equal(b.readUInt16LE(i + 8), 0);
    const n = b.readUInt16LE(i + 26),
      extra = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      start = i + 30 + n + extra;
    files[b.subarray(i + 30, i + 30 + n).toString()] = b.subarray(start, start + size).toString();
    i = start + size;
  }
  assert.equal(b.readUInt32LE(i), 0x02014b50);
  return files;
}
test('DOCX contains ordinary editable runs, stored card order, exact spaces/breaks/tabs and visible text layers', () => {
  const f = fixture();
  try {
    const files = unzip(savedDocumentPackage(f.source).bytes),
      xml = files['word/document.xml'];
    assert.deepEqual(Object.keys(files), [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
    ]);
    assert.match(files['[Content_Types].xml'], /wordprocessingml.document.main\+xml/);
    assert.match(files['_rels/.rels'], /Target="word\/document.xml"/);
    assert.match(xml, /<w:t xml:space="preserve">  첫 한글 &amp; &lt;제목&gt;  <\/w:t>/);
    assert.match(xml, /앞줄<\/w:t><w:br\/><w:t xml:space="preserve"><\/w:t><w:br\/>/);
    assert.match(xml, /<w:tab\/>/);
    assert.match(xml, /😀&#13;CR/);
    assert.ok(xml.indexOf('카드 1') < xml.indexOf('카드 2'));
    assert.ok(xml.indexOf('추가 첫째') < xml.indexOf('추가 글자 둘째'));
    assert.equal(f.source.slides[0].body, f.draft.slides[0].body);
    assert.doesNotMatch(
      xml,
      /data:image|HIDDEN_TEXT|ZERO_TEXT|PRIVATE_REVIEW|PRIVATE_SOURCE|owner@|w:drawing|w:fld|w:object/
    );
    assert.doesNotMatch(files['_rels/.rels'], /External/);
  } finally {
    f.s.close();
  }
});
test('document read/package is deterministic without DDL, revisions, draft or approval edits, and ignores raster overflow/broken photos', () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      out = savedDocumentPackage(f.source);
    assert.deepEqual(
      savedDocumentPackage(productionDocumentSource(f.s, f.owner.id, f.client.id, f.p.id, 1)),
      out
    );
    assert.deepEqual(savedDocumentInput(f.s, f.owner.id, f.body), f.source);
    assert.equal(f.snapshot(), before);
    assert.equal(out.cardCount, 2);
    assert.equal(out.filename, `cora-${f.p.id}-v1.docx`);
    assert.match(out.sha256, /^[a-f0-9]{64}$/);
  } finally {
    f.s.close();
  }
});
test('strict document intent rejects arbitrary text/media/settings, bad scope/version, actor and stale source hash', () => {
  const f = fixture();
  try {
    for (const patch of [
      { text: 'forged' },
      { slides: [] },
      { url: 'https://invalid.test' },
      { confirm: false },
      { action: 'render' },
      { actorId: f.other.id },
      { version: 2 },
      { snapshotHash: '0'.repeat(64) },
    ])
      assert.throws(() => savedDocumentInput(f.s, f.owner.id, { ...f.body, ...patch }));
    for (const v of [0, NaN, Infinity, '1', 1.5, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(
        () => productionDocumentSource(f.s, f.owner.id, f.client.id, f.p.id, v),
        /INVALID_EXPORT/
      );
    assert.throws(
      () => productionDocumentSource(f.s, f.owner.id, '../client', f.p.id, 1),
      /INVALID_EXPORT/
    );
    assert.throws(
      () => savedDocumentInput(f.s, f.other.id, { ...f.body, actorId: f.other.id }),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});
test('final guard discards version, same-v text/media, actor expiration, grant loss, deletion and client move', () => {
  for (const mode of [
    'version',
    'same-text',
    'same-media',
    'session',
    'expired',
    'grant',
    'delete',
    'move',
  ]) {
    const f = fixture();
    try {
      let actor: string | undefined = f.editor.id;
      assertSavedDocumentCurrent(f.s, f.editor.id, f.source, () => actor);
      if (mode === 'version') f.s.save(f.owner.id, { ...f.draft, caption: 'changed' }, f.p.id, 1);
      if (mode === 'same-text' || mode === 'same-media')
        f.db.prepare('UPDATE projects SET body=? WHERE id=?').run(
          JSON.stringify({
            ...f.draft,
            ...(mode === 'same-text'
              ? { caption: 'changed' }
              : { reviewNotes: 'same-version-private-change' }),
          }),
          f.p.id
        );
      if (mode === 'session') actor = f.other.id;
      if (mode === 'expired') actor = undefined;
      if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
      if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
      if (mode === 'move') {
        const c = f.s.clients.save(f.owner.id, { ...f.client, name: '다른' });
        f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
      }
      assert.throws(() => assertSavedDocumentCurrent(f.s, f.editor.id, f.source, () => actor));
    } finally {
      f.s.close();
    }
  }
});
test('XML-invalid controls and unpaired surrogates fail without stripping original text or producing a partial document', () => {
  for (const value of ['bad\0text', 'bad\u000btext', 'bad\ud800text', 'bad\ufffetext']) {
    const f = fixture();
    try {
      f.db
        .prepare('UPDATE projects SET body=? WHERE id=?')
        .run(JSON.stringify({ ...f.draft, caption: value }), f.p.id);
      const before = f.snapshot();
      assert.throws(
        () => productionDocumentSource(f.s, f.owner.id, f.client.id, f.p.id, 1),
        /DOCUMENT_INVALID/
      );
      assert.equal(f.snapshot(), before);
    } finally {
      f.s.close();
    }
  }
});
test('malformed text/card/layer fields are refused, while old cards without layers/subtitles remain supported', () => {
  for (const slides of [
    [{ id: 'x', headline: 'x', body: 'x' }],
    [
      { id: 'x', headline: 'x', body: 'x' },
      { id: 'x', headline: 'x', body: 'x' },
    ],
    [
      { id: 'x', headline: 'x', body: 'x', layers: [{ id: 'y', type: 'text', z: 0, text: 5 }] },
      { id: 'z', headline: 'z', body: 'z' },
    ],
  ]) {
    const f = fixture();
    try {
      f.db
        .prepare('UPDATE projects SET body=? WHERE id=?')
        .run(JSON.stringify({ ...f.draft, slides }), f.p.id);
      assert.throws(
        () => productionDocumentSource(f.s, f.owner.id, f.client.id, f.p.id, 1),
        /DOCUMENT_INVALID/
      );
    } finally {
      f.s.close();
    }
  }
});
test('focused release permits only explicit saved document POST; other verbs and arbitrary actions remain blocked', () => {
  assert.equal(
    releaseDenial(
      '/api/cora/production-document',
      'POST',
      { action: 'export-saved-document' },
      'focused'
    ),
    null
  );
  for (const method of ['GET', 'PUT', 'DELETE'])
    assert.ok(releaseDenial('/api/cora/production-document', method, {}, 'focused'));
  assert.ok(
    releaseDenial('/api/cora/production-document', 'POST', { action: 'upload-document' }, 'focused')
  );
});
