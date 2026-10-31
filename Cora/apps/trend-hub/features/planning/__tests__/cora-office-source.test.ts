import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  savedMaterialAssets,
  savedMaterialText,
} from '@/features/brands/services/saved-material-assets';
import { listSavedMaterials } from '@/features/library/services/saved-material-download';
import { zip } from '@/features/card-editor/services/export';
import { CoraStore } from '@/lib/db/store';
import { previewStrategySource } from '@/features/planning/services/strategy-source';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { emptyStrategy, validateStrategy } from '@/features/planning/services/strategy-model';
import { validateStrategyRecovery } from '@/features/planning/services/strategy-recovery-model';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  P = 'http://schemas.openxmlformats.org/presentationml/2006/main',
  A = 'http://schemas.openxmlformats.org/drawingml/2006/main',
  R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  PKG = 'http://schemas.openxmlformats.org/package/2006/relationships',
  CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const docType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  pptType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  slideType = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
type Entry = { name: string; text?: string; bytes?: Buffer };
function crc(b: Buffer) {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
// Independent fixtures include DEFLATE and streaming data descriptors, not just the product's ZIP writer.
function archive(entries: Entry[], compressed = true, descriptor = false) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const n = Buffer.from(e.name),
      b = e.bytes ?? Buffer.from(e.text ?? ''),
      z = compressed ? deflateRawSync(b) : b,
      c = crc(b),
      flag = 0x800 | (descriptor ? 8 : 0),
      h = Buffer.alloc(30 + n.length);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(flag, 6);
    h.writeUInt16LE(compressed ? 8 : 0, 8);
    if (!descriptor) {
      h.writeUInt32LE(c, 14);
      h.writeUInt32LE(z.length, 18);
      h.writeUInt32LE(b.length, 22);
    }
    h.writeUInt16LE(n.length, 26);
    n.copy(h, 30);
    const d = Buffer.alloc(46 + n.length);
    d.writeUInt32LE(0x02014b50);
    d.writeUInt16LE(20, 4);
    d.writeUInt16LE(20, 6);
    d.writeUInt16LE(flag, 8);
    d.writeUInt16LE(compressed ? 8 : 0, 10);
    d.writeUInt32LE(c, 16);
    d.writeUInt32LE(z.length, 20);
    d.writeUInt32LE(b.length, 24);
    d.writeUInt16LE(n.length, 28);
    d.writeUInt32LE(offset, 42);
    n.copy(d, 46);
    let tail = Buffer.alloc(0);
    if (descriptor) {
      tail = Buffer.alloc(16);
      tail.writeUInt32LE(0x08074b50);
      tail.writeUInt32LE(c, 4);
      tail.writeUInt32LE(z.length, 8);
      tail.writeUInt32LE(b.length, 12);
    }
    local.push(h, z, tail);
    central.push(d);
    offset += h.length + z.length + tail.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(
    central.reduce((n, b) => n + b.length, 0),
    12
  );
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
function doc(
  body = '<w:p><w:r><w:t>브랜드 원문 &amp; 정확한 근거</w:t><w:tab/><w:t>검수</w:t><w:br/><w:t>둘째 줄 &#x1F600;</w:t></w:r></w:p>',
  extra: Entry[] = []
): Entry[] {
  return [
    {
      name: '[Content_Types].xml',
      text:
        '<Types xmlns="' +
        CT +
        '"><Override PartName="/word/document.xml" ContentType="' +
        docType +
        '"/></Types>',
    },
    {
      name: '_rels/.rels',
      text:
        '<Relationships xmlns="' +
        PKG +
        '"><Relationship Id="root" Type="' +
        R +
        '/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: 'word/document.xml',
      text: '<w:document xmlns:w="' + W + '"><w:body>' + body + '</w:body></w:document>',
    },
    ...extra,
  ];
}
function ppt(): Entry[] {
  return [
    {
      name: '[Content_Types].xml',
      text:
        '<Types xmlns="' +
        CT +
        '"><Override PartName="/ppt/presentation.xml" ContentType="' +
        pptType +
        '"/><Override PartName="/ppt/slides/slide1.xml" ContentType="' +
        slideType +
        '"/><Override PartName="/ppt/slides/slide2.xml" ContentType="' +
        slideType +
        '"/></Types>',
    },
    {
      name: '_rels/.rels',
      text:
        '<Relationships xmlns="' +
        PKG +
        '"><Relationship Id="root" Type="' +
        R +
        '/officeDocument" Target="ppt/presentation.xml"/></Relationships>',
    },
    {
      name: 'ppt/presentation.xml',
      text:
        '<p:presentation xmlns:p="' +
        P +
        '" xmlns:r="' +
        R +
        '"><p:sldIdLst><p:sldId id="257" r:id="second"/><p:sldId id="256" r:id="first"/></p:sldIdLst></p:presentation>',
    },
    {
      name: 'ppt/_rels/presentation.xml.rels',
      text:
        '<Relationships xmlns="' +
        PKG +
        '"><Relationship Id="first" Type="' +
        R +
        '/slide" Target="slides/slide1.xml"/><Relationship Id="second" Type="' +
        R +
        '/slide" Target="slides/slide2.xml"/></Relationships>',
    },
    ...['파일 첫째 순서의 원문', '화면 첫째 순서의 원문'].map((t, i) => ({
      name: 'ppt/slides/slide' + (i + 1) + '.xml',
      text:
        '<p:sld xmlns:p="' +
        P +
        '" xmlns:a="' +
        A +
        '"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>' +
        t +
        '</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
    })),
  ];
}
const brand = {
  name: '합성 브랜드',
  audience: '독자',
  goal: '설명',
  voice: '차분',
  visualRules: '여백',
  pillars: '근거',
  avoid: '과장',
  accent: '#205b4a',
};
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('office@source.test', 'synthetic-password'),
    other = s.signup('other@office.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  strategyState(s, owner.id, c.id);
  return { s, owner, other, c };
}
const input = (bytes: Buffer, name = 'brand.docx', version = 0) => ({
  name,
  base64: bytes.toString('base64'),
  version,
});
const read = (f: ReturnType<typeof setup>, b: Buffer, name = 'brand.docx') =>
  previewStrategySource(f.s, f.owner.id, f.c.id, input(b, name));
test('DOCX main-body runs, entities, tabs and breaks preview with explicit DOCX provenance only', async () => {
  const f = setup();
  try {
    const b = archive(doc()),
      hash = createHash('sha256').update(b).digest('hex'),
      v = await read(f, b);
    assert.equal(v.text, '브랜드 원문 & 정확한 근거\t검수\n둘째 줄 😀');
    assert.equal(v.origin.kind, 'docx');
    assert.equal(v.origin.name, 'brand.docx');
    assert.equal(v.origin.truncated, false);
    assert.ok(v.warnings.some(x => x.includes('OCR')));
    assert.equal(createHash('sha256').update(b).digest('hex'), hash);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('PPTX follows declared slide relationships rather than ZIP or slide filename order', async () => {
  const f = setup();
  try {
    const v = await read(f, archive(ppt()), 'brand.pptx');
    assert.equal(v.text, '화면 첫째 순서의 원문\n\n파일 첫째 순서의 원문');
    assert.equal(v.origin.kind, 'pptx');
    assert.ok(v.warnings.some(x => x.includes('발표자')));
  } finally {
    f.s.close();
  }
});
test('stored ZIP and DEFLATE data-descriptor packages retain literal text without external hyperlinks', async () => {
  const f = setup();
  try {
    const extra = [
      {
        name: 'word/_rels/document.xml.rels',
        text:
          '<Relationships xmlns="' +
          PKG +
          '"><Relationship Id="link" Type="' +
          R +
          '/hyperlink" Target="https://example.test/private" TargetMode="External"/></Relationships>',
      },
    ];
    for (const b of [
      archive(doc(undefined, extra), false),
      archive(doc(undefined, extra), true, true),
    ])
      assert.equal((await read(f, b)).text, '브랜드 원문 & 정확한 근거\t검수\n둘째 줄 😀');
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('new document origins survive explicit human save and unsaved recovery; previews never save', async () => {
  const f = setup();
  try {
    const v = await read(f, archive(doc()));
    const draft = validateStrategy({
      ...emptyStrategy(),
      knowledge: [
        { id: 'doc', title: v.title, text: v.text, url: '', enabled: true, origin: v.origin },
      ],
    });
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft });
    assert.deepEqual(
      strategyState(f.s, f.owner.id, f.c.id).profile.draft.knowledge[0].origin,
      v.origin
    );
    const recovered = validateStrategyRecovery({
      version: 1,
      draft,
      proposal: null,
      expectedProposal: null,
      material: { title: v.title, text: v.text, url: '', origin: v.origin },
      snapshotText: '',
      updatedAt: new Date().toISOString(),
    });
    assert.deepEqual(recovered.material.origin, v.origin);
  } finally {
    f.s.close();
  }
});
test('malformed package and extension mismatch reject before any material save or AI', async () => {
  const f = setup();
  try {
    for (const [b, name] of [
      [archive(doc()).subarray(0, 100), 'a.docx'],
      [archive(ppt()), 'a.docx'],
      [archive(doc()), 'a.pptx'],
      [Buffer.from('충분한 텍스트이지만 ZIP이 아닙니다.'), 'a.docx'],
    ] as const)
      await assert.rejects(read(f, b, name));
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});

function snapshot(f: ReturnType<typeof setup>) {
  const db = (f.s as unknown as { db: DatabaseSync }).db;
  const schema = db
    .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
    .all();
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all() as { name: string }[];
  return {
    schema,
    tables: rows.map(({ name }) => [
      name,
      db.prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '" ORDER BY rowid').all(),
    ]),
  };
}
test('ZIP corruption, duplicates, traversal, encryption, ZIP64 and expansion limits leave initialized tables unchanged', async () => {
  const f = setup();
  try {
    const before = snapshot(f),
      base = archive(doc(), false),
      cd = base.readUInt32LE(base.length - 6);
    const edits: (() => Buffer)[] = [
      () => {
        const b = Buffer.from(base);
        b[50] ^= 1;
        return b;
      },
      () => archive(doc(undefined, [doc()[2]])),
      () => archive(doc(undefined, [{ name: '../escape.xml', text: 'unsafe' }])),
      () => {
        const b = Buffer.from(base);
        b.writeUInt16LE(0x801, 6);
        b.writeUInt16LE(0x801, cd + 8);
        return b;
      },
      () => {
        const b = Buffer.from(base);
        b.writeUInt16LE(45, 4);
        b.writeUInt16LE(45, cd + 6);
        return b;
      },
      () => archive(doc(undefined, [{ name: 'huge.xml', text: 'x'.repeat(4_000_001) }])),
      () => archive(doc(undefined, [{ name: 'word/vbaProject.bin', text: 'macro' }])),
      () => {
        const b = Buffer.from(base);
        b.writeUInt32LE(0xffffffff, cd + 42);
        return b;
      },
    ];
    for (const edit of edits) await assert.rejects(read(f, edit()), /문서|압축/);
    assert.deepEqual(snapshot(f), before);
  } finally {
    f.s.close();
  }
});
test('DTD, unknown entities, malformed XML, wrong namespace, UTF8 and unresolved tracked changes reject atomically', async () => {
  const f = setup();
  try {
    const before = snapshot(f);
    for (const body of [
      '<!DOCTYPE w:p [<!ENTITY theft SYSTEM "file:///etc/passwd">]><w:p><w:r><w:t>&theft;</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>&toString;</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>충분한 원문입니다.</w:p>',
      '<w:p><w:r><w:t>&#0;잘못된 원문입니다.</w:t></w:r></w:p>',
      '<w:ins><w:p><w:r><w:t>아직 확정되지 않은 수정본입니다.</w:t></w:r></w:p></w:ins>',
      '<w:p><w:fldSimple><w:r><w:t>필드 결과는 평가하지 않습니다.</w:t></w:r></w:fldSimple></w:p>',
      '<w:p xmlns:w="https://spoof.test"><w:r><w:t>이름공간이 다른 텍스트입니다.</w:t></w:r></w:p>',
    ])
      await assert.rejects(read(f, archive(doc(body))));
    const bad = doc();
    bad[2] = { name: bad[2].name, bytes: Buffer.from([0xff, 0xfe, 0, 0]) };
    await assert.rejects(read(f, archive(bad)), /UTF-8/);
    assert.deepEqual(snapshot(f), before);
  } finally {
    f.s.close();
  }
});
test('PPTX missing, duplicate and external slide relationships reject the whole deck instead of partial success', async () => {
  const f = setup();
  try {
    const before = snapshot(f);
    const sets: Entry[][] = [];
    let v = ppt();
    v.splice(5, 1);
    sets.push(v);
    v = ppt();
    v[2].text = v[2].text!.replace('r:id="first"', 'r:id="second"');
    sets.push(v);
    v = ppt();
    v[3].text = v[3].text!.replace(
      'Target="slides/slide2.xml"',
      'Target="https://example.test/leak" TargetMode="External"'
    );
    sets.push(v);
    v = ppt();
    v[5].text = v[5].text!.replace('</a:t>', '</wrong>');
    sets.push(v);
    for (const v of sets) await assert.rejects(read(f, archive(v), 'a.pptx'));
    assert.deepEqual(snapshot(f), before);
  } finally {
    f.s.close();
  }
});
test('6000-character preview truncation preserves type and original total without saving the package', async () => {
  const f = setup();
  try {
    const text = '근거원문 '.repeat(1600),
      v = await read(
        f,
        archive(doc('<w:p><w:r><w:t xml:space="preserve">' + text + '</w:t></w:r></w:p>'))
      );
    assert.equal(v.text.length, 6000);
    assert.equal(v.totalChars, text.trim().length);
    assert.equal(v.origin.truncated, true);
    assert.equal(v.origin.kind, 'docx');
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.draft.knowledge.length, 0);
  } finally {
    f.s.close();
  }
});
test('existing owner/client/version checks reject document previews before parsing; original stored text survives', async () => {
  const f = setup();
  try {
    const old = validateStrategy({
      ...emptyStrategy(),
      knowledge: [
        {
          id: 'old',
          title: '옛 자료',
          text: '이전에 사람이 저장한 원문을 그대로 보존합니다.',
          url: '',
          enabled: false,
          origin: {
            kind: 'text_file',
            name: 'old.md',
            importedAt: '2026-10-01T00:00:00.000Z',
            truncated: false,
          },
        },
      ],
    });
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft: old });
    const before = snapshot(f);
    await assert.rejects(
      previewStrategySource(f.s, f.other.id, f.c.id, input(Buffer.from('invalid'))),
      /NOT_FOUND/
    );
    await assert.rejects(
      previewStrategySource(f.s, f.owner.id, f.c.id, input(Buffer.from('invalid'))),
      /CONFLICT/
    );
    await assert.rejects(
      previewStrategySource(f.s, f.owner.id, f.c.id, input(archive(doc()), 'old.doc', 1)),
      /옛 DOC/
    );
    assert.deepEqual(snapshot(f), before);
    assert.equal(
      strategyState(f.s, f.owner.id, f.c.id).profile.draft.knowledge[0].text,
      old.knowledge[0].text
    );
  } finally {
    f.s.close();
  }
});

test('product STORED ZIP writer, namespace aliases, XML declaration and CDATA yield the same literal text', async () => {
  const f = setup();
  try {
    const entries = doc(
      '<w:p><w:r><w:t><![CDATA[브랜드 원문 <기호> & 정확한 텍스트]]></w:t></w:r></w:p>'
    );
    entries[2].text =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      entries[2].text!.replaceAll('w:', 'literal:').replace('xmlns:w=', 'xmlns:literal=');
    const b = Buffer.from(zip(entries.map(e => ({ name: e.name, bytes: Buffer.from(e.text!) }))));
    assert.equal((await read(f, b)).text, '브랜드 원문 <기호> & 정확한 텍스트');
    const alternate = doc(
      '<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice><w:p><w:r><w:t>선택 본문입니다.</w:t></w:r></w:p></mc:Choice><mc:Fallback><w:p><w:r><w:t>대체 본문입니다.</w:t></w:r></w:p></mc:Fallback></mc:AlternateContent>'
    );
    await assert.rejects(read(f, archive(alternate)), /대체 본문/);
  } finally {
    f.s.close();
  }
});
test('explicit DOCX/PPTX saves are readable as exact text assets and pass existing browser response validation', async () => {
  const f = setup();
  try {
    const docs = await read(f, archive(doc())),
      slides = await read(f, archive(ppt()), 'brand.pptx');
    const draft = validateStrategy({
      ...emptyStrategy(),
      knowledge: [docs, slides].map((v, i) => ({
        id: 'office-' + i,
        title: v.title,
        text: v.text,
        url: '',
        enabled: i === 0,
        origin: v.origin,
      })),
    });
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft });
    const page = savedMaterialAssets(f.s, f.owner.id, f.c.id);
    const before = snapshot(f);
    let calls = 0;
    const fetcher = (async (url: RequestInfo | URL) => {
      calls++;
      const u = String(url);
      return new Response(
        JSON.stringify(u === '/api/cora/session' ? { user: { id: f.owner.id } } : page),
        { headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;
    const listed = await listSavedMaterials(
      { actorId: f.owner.id, clientId: f.c.id },
      { current: () => true, signal: new AbortController().signal, fetcher }
    );
    assert.equal(listed?.items.length, 2);
    assert.equal(calls, 2);
    for (const item of page.items) {
      const v = savedMaterialText(f.s, f.owner.id, f.c.id, 'knowledge', item.id, item.snapshotHash);
      const input = docs.origin.kind === item.origin?.kind ? docs : slides;
      assert.equal(v.bytes.toString(), input.text);
      assert.deepEqual(v.source.origin, input.origin);
      assert.equal(v.source.policy.originalUploadRecovered, false);
    }
    assert.deepEqual(snapshot(f), before);
  } finally {
    f.s.close();
  }
});
