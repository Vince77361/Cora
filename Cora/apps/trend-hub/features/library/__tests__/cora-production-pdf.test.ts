import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import { productionPngSource } from '@/features/library/services/production-export';
import {
  cardImagesPdf,
  savedPdfInput,
  assertSavedPdfCurrent,
  renderSavedPdf,
} from '@/features/library/services/production-pdf';
import { releaseDenial } from '@/lib/http/release';
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@pdf.test', 'synthetic-password'),
    editor = s.signup('editor@pdf.test', 'synthetic-password'),
    other = s.signup('other@pdf.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 PDF',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const draft = {
      ...outline({ ...sampleBrief, material: 'PRIVATE_SOURCE' }, ideasFor(sampleBrief)[0]),
      clientId: c.id,
      caption: '합성 PDF 캡션',
      slides: [
        { id: 'one', headline: '첫 한글 카드', body: '원문 보존' },
        { id: 'two', headline: '둘째 카드', body: '순서 보존' },
      ],
    },
    p = s.save(owner.id, draft)!;
  const source = productionPngSource(s, owner.id, c.id, p.id, 1),
    b = {
      action: 'render-saved-pdf',
      confirm: true,
      actorId: owner.id,
      clientId: c.id,
      projectId: p.id,
      version: 1,
      snapshotHash: source.snapshotHash,
    };
  const invitation = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]),
    grant = s.team.respond(editor.id, invitation.id, true, invitation.version),
    db = s.module('pdf-test', db => db);
  const snapshot = () =>
    JSON.stringify(db.prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all()) +
    JSON.stringify(db.prepare('SELECT * FROM projects').all()) +
    JSON.stringify(db.prepare('SELECT * FROM revisions').all());
  return { s, owner, editor, other, c, draft, p, source, b, grant, db, snapshot };
}
test('lossless PDF xref offsets, page dimensions/count and decompressed RGB order survive all ratios', () => {
  for (const height of [1080, 1350, 1920]) {
    const a = Buffer.alloc(1080 * height * 3, 17),
      b = Buffer.alloc(1080 * height * 3, 201),
      pdf = Buffer.from(cardImagesPdf([a, b], 1080, height)),
      text = pdf.toString('latin1');
    assert.match(text, /^%PDF-1\.4/);
    assert.match(text, /\/Count 2/);
    assert.equal(text.split('/Type /Page ').length - 1, 2);
    assert.equal(text.split(`/MediaBox [0 0 1080 ${height}]`).length - 1, 2);
    const xref = Number(/startxref\n(\d+)/.exec(text)![1]);
    assert.equal(pdf.subarray(xref, xref + 4).toString(), 'xref');
    const entries = text.slice(xref).split('\n').slice(3, 11);
    entries.forEach((line, i) =>
      assert.equal(
        pdf.subarray(Number(line.slice(0, 10)), Number(line.slice(0, 10)) + 7).toString(),
        `${i + 1} 0 obj`
      )
    );
    const decoded: Buffer[] = [];
    const re = /\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index + m[0].length;
      decoded.push(inflateSync(pdf.subarray(start, start + Number(m[1]))));
    }
    assert.deepEqual(decoded, [a, b]);
    assert.deepEqual(Buffer.from(cardImagesPdf([a, b], 1080, height)), pdf);
  }
  for (const [pages, w, h] of [
    [[], 1080, 1350],
    [[new Uint8Array(3)], 1080, 1350],
    [[new Uint8Array(3), new Uint8Array(3)], 99, 99],
  ] as [Uint8Array[], number, number][])
    assert.throws(() => cardImagesPdf(pages, w, h), /PDF_GEOMETRY/);
});
test('strict saved source refuses arbitrary SVG/URLs/settings/actor/hash and reads without DDL or original edits', () => {
  const f = fixture();
  try {
    const before = f.snapshot();
    assert.deepEqual(savedPdfInput(f.s, f.owner.id, f.b), f.source);
    assert.equal(f.snapshot(), before);
    for (const patch of [
      { cards: [] },
      { url: 'https://invalid.test' },
      { ratio: '1:1' },
      { confirm: false },
      { action: 'render' },
      { actorId: f.other.id },
      { version: 2 },
      { snapshotHash: '0'.repeat(64) },
    ])
      assert.throws(() => savedPdfInput(f.s, f.owner.id, { ...f.b, ...patch }));
    assert.throws(
      () => savedPdfInput(f.s, f.other.id, { ...f.b, actorId: f.other.id }),
      /NOT_FOUND/
    );
    assert.doesNotMatch(JSON.stringify(f.source), /PRIVATE_SOURCE|owner@|synthetic-password/);
  } finally {
    f.s.close();
  }
});
test('current guard rejects changed version/same-v bytes/session/grant/deletion/move after a captured source', () => {
  for (const mode of ['version', 'same-version', 'session', 'grant', 'delete', 'move']) {
    const f = fixture();
    try {
      let actor = f.editor.id;
      const source = savedPdfInput(f.s, actor, { ...f.b, actorId: actor });
      assertSavedPdfCurrent(f.s, actor, source, () => actor);
      if (mode === 'version') f.s.save(f.owner.id, { ...f.draft, caption: 'changed' }, f.p.id, 1);
      if (mode === 'same-version')
        f.db
          .prepare('UPDATE projects SET body=? WHERE id=?')
          .run(JSON.stringify({ ...f.draft, caption: 'changed' }), f.p.id);
      if (mode === 'session') actor = f.other.id;
      if (mode === 'grant') f.s.team.remove(f.owner.id, f.grant.id, f.grant.version);
      if (mode === 'delete') f.s.delete(f.owner.id, f.p.id, 1);
      if (mode === 'move') {
        const c = f.s.clients.save(f.owner.id, { ...f.c, name: '다른' });
        f.s.save(f.owner.id, { ...f.draft, clientId: c.id }, f.p.id, 1);
      }
      assert.throws(() => assertSavedPdfCurrent(f.s, f.editor.id, source, () => actor));
    } finally {
      f.s.close();
    }
  }
});
test('real server raster PDF has two pages; repeat bytes identical and no new DDL, project or revision writes', async () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      current = () => assertSavedPdfCurrent(f.s, f.owner.id, f.source, () => f.owner.id),
      out = await renderSavedPdf(f.source, f.owner.id, current);
    assert.equal(out.pageCount, 2);
    assert.match(out.sha256, /^[a-f0-9]{64}$/);
    assert.equal(out.filename, `cora-${f.p.id}-v1.pdf`);
    assert.deepEqual((await renderSavedPdf(f.source, f.owner.id, current)).bytes, out.bytes);
    assert.equal(f.snapshot(), before);
    assert.doesNotMatch(
      Buffer.from(out.bytes).toString(),
      /PRIVATE_SOURCE|\/Font|\/JavaScript|\/URI|owner@/
    );
  } finally {
    f.s.close();
  }
});
test('broken second embedded image prevents all PDF output and a guard failure releases the shared render lock', async () => {
  const f = fixture();
  try {
    const broken = {
      ...f.source,
      cards: [
        f.source.cards[0],
        '<svg width="1080" height="1350"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>',
      ],
    };
    await assert.rejects(
      renderSavedPdf(broken, f.owner.id, () => {}),
      /RENDER_IMAGE_INVALID/
    );
    let calls = 0;
    await assert.rejects(
      renderSavedPdf(f.source, f.owner.id, () => {
        if (++calls === 2) throw new Error('late-current');
      }),
      /late-current/
    );
    assert.equal((await renderSavedPdf(f.source, f.owner.id, () => {})).pageCount, 2);
  } finally {
    f.s.close();
  }
});
test('focused release exposes only explicit saved PDF POST action', () => {
  assert.equal(
    releaseDenial('/api/cora/production-pdf', 'POST', { action: 'render-saved-pdf' }, 'focused'),
    null
  );
  for (const method of ['GET', 'PUT', 'DELETE'])
    assert.ok(releaseDenial('/api/cora/production-pdf', method, {}, 'focused'));
  assert.ok(releaseDenial('/api/cora/production-pdf', 'POST', { action: 'upload-pdf' }, 'focused'));
});
test('a current check after card rasterization discards the PDF and a later explicit request can proceed', async () => {
  const f = fixture();
  try {
    let calls = 0;
    await assert.rejects(
      renderSavedPdf(f.source, f.owner.id, () => {
        if (++calls === 4) throw new Error('after-raster-current');
      }),
      /after-raster-current/
    );
    assert.equal(calls, 4);
    assert.equal((await renderSavedPdf(f.source, f.owner.id, () => {})).pageCount, 2);
  } finally {
    f.s.close();
  }
});
