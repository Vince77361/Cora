import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { CoraStore } from '@/lib/db/store';
import {
  outline,
  ideasFor,
  sampleBrief,
  type Draft,
  type Design,
} from '@/features/card-editor/utils/model';
import { productionPngSource } from '@/features/library/services/production-export';
import { renderSavedPng } from '@/features/library/services/production-png';

const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const enc = new TextEncoder();
function crc(bytes: Uint8Array) {
  let n = 0xffffffff;
  for (const b of bytes) {
    n ^= b;
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
}
/** Inspect both physical entry order and central-directory references without the product ZIP helper. */
function inspectZip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    end = b.length - 22;
  assert.equal(b.readUInt32LE(end), 0x06054b50);
  assert.equal(b.readUInt16LE(end + 4), 0);
  assert.equal(b.readUInt16LE(end + 6), 0);
  assert.equal(b.readUInt16LE(end + 20), 0);
  const count = b.readUInt16LE(end + 10),
    central = b.readUInt32LE(end + 16);
  assert.equal(b.readUInt16LE(end + 8), count);
  assert.equal(central + b.readUInt32LE(end + 12), end);
  const local: { name: string; offset: number; data: Buffer; checksum: number }[] = [];
  let p = 0;
  while (p < central) {
    assert.equal(b.readUInt32LE(p), 0x04034b50);
    assert.equal(b.readUInt16LE(p + 6), 0x800);
    assert.equal(b.readUInt16LE(p + 8), 0);
    const size = b.readUInt32LE(p + 18),
      n = b.readUInt16LE(p + 26),
      extra = b.readUInt16LE(p + 28),
      start = p + 30 + n + extra;
    assert.equal(b.readUInt32LE(p + 22), size);
    assert.ok(start + size <= central);
    const name = b.subarray(p + 30, p + 30 + n).toString('utf8'),
      data = b.subarray(start, start + size),
      checksum = b.readUInt32LE(p + 14);
    assert.equal(crc(data), checksum);
    local.push({ name, offset: p, data, checksum });
    p = start + size;
  }
  assert.equal(p, central);
  assert.equal(local.length, count);
  assert.equal(new Set(local.map(e => e.name)).size, count);
  for (const e of local) {
    assert.equal(b.readUInt32LE(p), 0x02014b50);
    assert.equal(b.readUInt16LE(p + 8), 0x800);
    assert.equal(b.readUInt16LE(p + 10), 0);
    const n = b.readUInt16LE(p + 28),
      extra = b.readUInt16LE(p + 30),
      comment = b.readUInt16LE(p + 32);
    assert.equal(b.subarray(p + 46, p + 46 + n).toString('utf8'), e.name);
    assert.equal(b.readUInt32LE(p + 42), e.offset);
    assert.equal(b.readUInt32LE(p + 16), e.checksum);
    assert.equal(b.readUInt32LE(p + 20), e.data.length);
    assert.equal(b.readUInt32LE(p + 24), e.data.length);
    p += 46 + n + extra + comment;
  }
  assert.equal(p, end);
  return local;
}
function fixture(ratio: Design['ratio'], count = 3) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('order-owner@png.test', 'synthetic-password'),
    other = s.signup('order-other@png.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '순서 합성',
    audience: '담당',
    goal: '파일 순서 검수',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const colors = Array.from({ length: count }, (_, i) => [30 + i * 15, 70 + i * 7, 210 - i * 11]);
  const slides = colors.map((rgb, i) => ({
    id: 'stored-' + String(count - i).padStart(2, '0'),
    headline: '저장 카드 ' + (i + 1),
    body: '순서 표본 & <원문>',
    layers: [
      {
        id: 'pixel-' + i,
        type: 'shape' as const,
        x: 900,
        y: 820,
        w: 80,
        h: 80,
        z: 0,
        fill: '#' + rgb.map(n => n.toString(16).padStart(2, '0')).join(''),
        radius: 0,
      },
    ],
  }));
  const draft: Draft = {
    workStatus: 'draft',
    ...outline({ ...sampleBrief, material: 'PRIVATE_SOURCE_NOT_EXPORT' }, ideasFor(sampleBrief)[0]),
    clientId: client.id,
    design: { ratio, template: 'minimal', font: 'sans', textScale: 1 },
    caption: '한글 캡션 & <원문>\n#순서\n',
    slides,
  };
  const project = s.save(owner.id, draft)!;
  const db = s.module('png-order-inspector', db => db);
  const snapshot = () =>
    JSON.stringify(
      (
        db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all() as {
          type: string;
          name: string;
        }[]
      ).map(x => ({
        schema: x,
        rows:
          x.type === 'table'
            ? db
                .prepare('SELECT * FROM "' + x.name.replaceAll('"', '""') + '" ORDER BY rowid')
                .all()
            : [],
      }))
    );
  return { s, owner, other, client, draft, project, colors, snapshot, db };
}
async function verify(
  f: ReturnType<typeof fixture>,
  version: number,
  order: number[],
  artifact: string
) {
  const before = f.snapshot(),
    source = productionPngSource(f.s, f.owner.id, f.client.id, f.project.id, version),
    sourceJSON = JSON.stringify(source);
  const out = await renderSavedPng(source, f.owner.id),
    entries = inspectZip(out.bytes);
  const names = order.map((_, i) => 'cards/card-' + String(i + 1).padStart(2, '0') + '.png');
  assert.deepEqual(
    entries.map(e => e.name),
    [...names, 'caption.txt', 'manifest.json', 'README.txt']
  );
  assert.deepEqual(
    out.manifest.cards.map(e => e.name),
    names
  );
  assert.deepEqual(
    out.manifest.files.map(e => e.name),
    [...names, 'caption.txt']
  );
  const files = new Map(entries.map(e => [e.name, e.data]));
  assert.deepEqual(JSON.parse(files.get('manifest.json')!.toString('utf8')), out.manifest);
  assert.equal(files.get('caption.txt')!.toString('utf8'), f.draft.caption);
  const pixels: number[][] = [];
  for (const [i, name] of names.entries()) {
    const data = files.get(name)!,
      record = out.manifest.cards[i],
      digest = out.manifest.files[i];
    assert.equal(record.svgSha256, sha(enc.encode(source.cards[i])));
    assert.equal(digest.sha256, sha(data));
    assert.equal(digest.bytes, data.length);
    const meta = await sharp(data).metadata();
    assert.equal(meta.format, 'png');
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, source.height);
    assert.equal(record.width, 1080);
    assert.equal(record.height, source.height);
    const pixel = Array.from(
      await sharp(data)
        .extract({ left: 940, top: 860, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer()
    );
    assert.deepEqual(pixel, f.colors[order[i]]);
    pixels.push(pixel);
    assert.match(source.cards[i], new RegExp('저장 카드 ' + (order[i] + 1) + '<'));
    assert.match(source.cards[i], /순서 표본 &amp; &lt;원문&gt;/);
  }
  const captionRecord = out.manifest.files.at(-1)!;
  assert.equal(captionRecord.sha256, sha(files.get('caption.txt')!));
  assert.equal(captionRecord.bytes, files.get('caption.txt')!.length);
  assert.equal(out.manifest.projectVersion, version);
  assert.equal(out.manifest.snapshotHash, source.snapshotHash);
  assert.deepEqual(out.manifest.policy, {
    publishing: false,
    approvalCopied: false,
    hosted: false,
    fontPixelQualityVerified: false,
    browserPNGBytesEquivalentVerified: false,
  });
  assert.doesNotMatch(
    JSON.stringify(out.manifest),
    /PRIVATE_SOURCE_NOT_EXPORT|order-owner@|synthetic-password/
  );
  assert.match(files.get('README.txt')!.toString('utf8'), /전체 픽셀 품질 검증이 아닙니다/);
  assert.equal(JSON.stringify(source), sourceJSON);
  assert.equal(f.snapshot(), before);
  const proofDir = process.env.CORA_PNG_ORDER_PROOF_DIR;
  if (proofDir) {
    mkdirSync(proofDir, { recursive: true });
    writeFileSync(join(proofDir, artifact + '.zip'), out.bytes);
    writeFileSync(
      join(proofDir, artifact + '.json'),
      JSON.stringify(
        {
          version,
          order,
          names,
          pixels,
          zipBytes: out.bytes.length,
          zipSha256: sha(out.bytes),
          manifest: out.manifest,
          allInitializedSchemaRowsExact: true,
          sourceJSONExact: true,
        },
        null,
        2
      )
    );
  }
  return { out, entries };
}
for (const [ratio, height] of [
  ['1:1', 1080],
  ['4:5', 1350],
  ['9:16', 1920],
] as const)
  test(
    'saved PNG ZIP physical/central order, CRC, source hashes and independent color identity: ' +
      ratio,
    async () => {
      const f = fixture(ratio);
      try {
        const result = await verify(f, 1, [0, 1, 2], 'ratio-' + height);
        assert.equal(result.out.manifest.height, height);
      } finally {
        f.s.close();
      }
    }
  );
test('twelve stored cards use padded numeric file order; explicit v2 reorder changes pixels and source hashes while old project/revision/ZIP stay exact', async () => {
  const f = fixture('4:5', 12);
  try {
    const first = await verify(
        f,
        1,
        Array.from({ length: 12 }, (_, i) => i),
        'order-v1'
      ),
      oldBytes = Uint8Array.from(first.out.bytes),
      oldManifest = JSON.stringify(first.out.manifest);
    const oldRevision = f.db
        .prepare('SELECT * FROM revisions WHERE project_id=? AND version=1')
        .get(f.project.id),
      order = [11, 0, 10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    assert.ok(oldRevision);
    const draft = { ...f.draft, slides: order.map(i => f.draft.slides[i]) };
    const saved = f.s.save(f.owner.id, draft, f.project.id, 1)!;
    assert.equal(saved.version, 2);
    assert.equal(saved.workStatus, 'draft');
    assert.equal(saved.postedUrl, '');
    const before = f.snapshot();
    assert.throws(
      () => productionPngSource(f.s, f.owner.id, f.client.id, f.project.id, 1),
      /CONFLICT/
    );
    assert.throws(
      () => productionPngSource(f.s, f.other.id, f.client.id, f.project.id, 2),
      /NOT_FOUND/
    );
    assert.equal(f.snapshot(), before);
    const next = await verify(f, 2, order, 'order-v2');
    assert.notEqual(next.out.manifest.snapshotHash, first.out.manifest.snapshotHash);
    assert.notEqual(next.out.manifest.cards[0].svgSha256, first.out.manifest.cards[0].svgSha256);
    assert.deepEqual(
      f.db.prepare('SELECT * FROM revisions WHERE project_id=? AND version=1').get(f.project.id),
      oldRevision
    );
    assert.deepEqual(first.out.bytes, oldBytes);
    assert.equal(JSON.stringify(first.out.manifest), oldManifest);
  } finally {
    f.s.close();
  }
});
