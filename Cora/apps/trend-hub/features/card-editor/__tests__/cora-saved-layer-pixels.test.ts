import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { CoraStore } from '@/lib/db/store';
import {
  sampleBrief,
  type Draft,
  type Design,
  type Layer,
} from '@/features/card-editor/utils/model';
import { studioDraft } from '@/features/card-editor/utils/studio-draft';
import { updateLayer, toggleLocked } from '@/features/card-editor/utils/layers';
import { restoreRevision } from '@/features/card-editor/utils/revisions';
import { artwork } from '@/features/card-editor/services/artwork';
import { productionPngSource } from '@/features/library/services/production-export';
import { renderSavedPng } from '@/features/library/services/production-png';

const sha = (v: Uint8Array | string) => createHash('sha256').update(v).digest('hex');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const crc = (b: Uint8Array) => {
  let n = 0xffffffff;
  for (const x of b) {
    n ^= x;
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
};
function image() {
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.from(type),
      n = Buffer.alloc(4),
      c = Buffer.alloc(4);
    n.writeUInt32BE(data.length);
    c.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([n, t, data, c]);
  };
  const h = Buffer.alloc(13);
  h.writeUInt32BE(4);
  h.writeUInt32BE(4, 4);
  h[8] = 8;
  h[9] = 6;
  const rows = Buffer.concat(
    Array.from({ length: 4 }, () =>
      Buffer.from([0, ...Array.from({ length: 4 }, () => [0, 255, 238, 255]).flat()])
    )
  );
  return (
    'data:image/png;base64,' +
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk('IHDR', h),
      chunk('IDAT', deflateSync(rows)),
      chunk('IEND', Buffer.alloc(0)),
    ]).toString('base64')
  );
}
/** Local stored entries and CRC, independently of the exporter ZIP helper. */
function entries(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    map = new Map<string, Buffer>();
  let p = 0;
  while (b.readUInt32LE(p) === 0x04034b50) {
    assert.equal(b.readUInt16LE(p + 6), 0x800);
    assert.equal(b.readUInt16LE(p + 8), 0);
    const size = b.readUInt32LE(p + 18),
      n = b.readUInt16LE(p + 26),
      e = b.readUInt16LE(p + 28),
      start = p + 30 + n + e,
      name = b.subarray(p + 30, p + 30 + n).toString();
    assert.equal(b.readUInt32LE(p + 22), size);
    assert.ok(start + size <= b.length);
    assert.ok(!map.has(name));
    const data = b.subarray(start, start + size);
    assert.equal(crc(data), b.readUInt32LE(p + 14));
    map.set(name, data);
    p = start + size;
  }
  assert.equal(b.readUInt32LE(p), 0x02014b50);
  return map;
}
function fixture(ratio: Design['ratio'], height: number) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('pixel-owner@synthetic.test', 'synthetic-password'),
    other = s.signup('pixel-other@synthetic.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
      name: '편집 좌표 합성',
      audience: '담당',
      goal: '저장 비교',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    }),
    src = image();
  const layers: Layer[] = [
    {
      id: 'marker',
      type: 'shape',
      x: 20,
      y: height - 200,
      w: 100,
      h: 60,
      z: 0,
      fill: '#ff0000',
      radius: 0,
    },
    {
      id: 'custom-text',
      type: 'text',
      x: 150,
      y: height - 500,
      w: 700,
      h: 200,
      z: 1,
      text: 'ABgj · 한글 원문',
      fontSize: 40,
      color: '#c000ff',
      weight: 600,
      align: 'left',
    },
    { id: 'photo', type: 'image', x: 900, y: height - 200, w: 80, h: 80, z: 2, src },
    { id: 'logo', type: 'logo', x: 900, y: height - 300, w: 60, h: 60, z: 3, src },
    {
      id: 'hidden',
      type: 'shape',
      x: 20,
      y: height - 200,
      w: 100,
      h: 60,
      z: 4,
      fill: '#00ff00',
      radius: 0,
      hidden: true,
    },
    {
      id: 'transparent',
      type: 'shape',
      x: 20,
      y: height - 200,
      w: 100,
      h: 60,
      z: 5,
      fill: '#0000ff',
      radius: 0,
      opacity: 0,
    },
    {
      id: 'locked',
      type: 'text',
      x: 40,
      y: height - 650,
      w: 400,
      h: 100,
      z: 6,
      text: 'LOCK · 잠금 원문',
      fontSize: 24,
      color: '#ff8800',
      weight: 700,
      align: 'left',
      locked: true,
    },
  ];
  const draft: Draft = {
    clientId: client.id,
    brief: { ...sampleBrief },
    idea: '사람 원문',
    origin: 'source-outline',
    postedUrl: '',
    workStatus: 'draft',
    reviewNotes: '',
    caption: '원문 캡션 & <보존>\n',
    design: { ratio, template: 'minimal', font: 'sans', textScale: 1 },
    slides: [
      { id: 'stored-card', headline: '표본', body: '저장 원문', layers },
      { id: 'second-card', headline: '둘째', body: '보존할 기본 문안' },
    ],
  };
  const p = s.save(owner.id, draft)!,
    db = s.module('pixel-proof', x => x);
  const snapshot = () =>
    JSON.stringify(
      (
        db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all() as {
          type: string;
          name: string;
          tbl_name: string;
          sql: string | null;
        }[]
      ).map(row => ({
        ...row,
        rows:
          row.type === 'table'
            ? db
                .prepare(
                  'SELECT * FROM "' + String(row.name).replaceAll('"', '""') + '" ORDER BY rowid'
                )
                .all()
            : [],
      }))
    );
  return { s, owner, other, client, p, db, snapshot, height };
}
async function raster(f: ReturnType<typeof fixture>, v: number, expected: Draft, label: string) {
  const before = f.snapshot(),
    source = productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, v),
    input = JSON.stringify(source),
    out = await renderSavedPng(source, f.owner.id);
  assert.deepEqual(
    source.cards,
    expected.slides.map((s, i) => artwork(s, expected, i).svg)
  );
  const files = entries(out.bytes);
  assert.deepEqual(
    [...files.keys()],
    ['cards/card-01.png', 'cards/card-02.png', 'caption.txt', 'manifest.json', 'README.txt']
  );
  const png = files.get('cards/card-01.png')!;
  assert.equal(out.manifest.cards[0].svgSha256, sha(source.cards[0]));
  assert.equal(out.manifest.files[0].sha256, sha(png));
  assert.equal(files.get('caption.txt')!.toString(), expected.caption);
  assert.deepEqual(JSON.parse(files.get('manifest.json')!.toString()), out.manifest);
  assert.equal(out.manifest.policy.fontPixelQualityVerified, false);
  assert.equal(out.manifest.policy.browserPNGBytesEquivalentVerified, false);
  const decoded = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(decoded.info.width, 1080);
  assert.equal(decoded.info.height, f.height);
  assert.equal(decoded.info.channels, 3);
  const pixel = (x: number, y: number) =>
    Array.from(decoded.data.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3));
  const ink = (rgb: number[]) => {
    let n = 0,
      minX = 1080,
      minY = f.height,
      maxX = -1,
      maxY = -1;
    for (let y = f.height - 530; y < f.height - 230; y++)
      for (let x = 100; x < 1000; x++) {
        const p = (y * 1080 + x) * 3;
        if (rgb.every((v, i) => decoded.data[p + i] === v)) {
          n++;
          minX = Math.min(minX, x);
          minY = Math.min(minY, y);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
        }
      }
    return { pixels: n, minX, minY, maxX, maxY };
  };
  assert.equal(f.snapshot(), before);
  assert.equal(JSON.stringify(source), input);
  const result = { out, png, secondPNG: files.get('cards/card-02.png')!, source, pixel, ink };
  const dir = process.env.CORA_LAYER_PIXEL_PROOF_DIR;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, label + '.zip'), out.bytes);
    writeFileSync(
      join(dir, label + '.json'),
      JSON.stringify(
        {
          version: v,
          height: f.height,
          svg: source.cards[0],
          manifest: out.manifest,
          zipSHA256: sha(out.bytes),
          initializedSchemaRowsExact: true,
        },
        null,
        2
      )
    );
  }
  return result;
}
for (const [ratio, height] of [
  ['1:1', 1080],
  ['4:5', 1350],
  ['9:16', 1920],
] as const)
  test(
    'saved custom-layer edit and reopen preserve declared font/geometry and server raster pixels: ' +
      ratio,
    async () => {
      const f = fixture(ratio, height);
      try {
        const d1 = studioDraft(f.s.get(f.owner.id, f.p.id)!),
          oldProject = JSON.stringify(f.s.get(f.owner.id, f.p.id)),
          oldRevision = f.db
            .prepare('SELECT * FROM revisions WHERE project_id=? AND version=1')
            .get(f.p.id);
        const first = await raster(f, 1, d1, 'ratio-' + height + '-v1'),
          oldZip = Uint8Array.from(first.out.bytes),
          oldManifest = JSON.stringify(first.out.manifest);
        assert.deepEqual(first.pixel(70, height - 170), [255, 0, 0]);
        assert.deepEqual(first.pixel(940, height - 160), [0, 255, 238]);
        assert.deepEqual(first.pixel(930, height - 270), [0, 255, 238]);
        const oldInk = first.ink([192, 0, 255]);
        assert.ok(oldInk.pixels > 20);
        assert.ok(oldInk.minX >= 150 && oldInk.maxX < 850);
        assert.throws(() => updateLayer(d1.slides[0], 'locked', { text: '잘못된 수정' }), /잠긴/);
        let edited = updateLayer(d1.slides[0], 'marker', { x: 600, rotation: 90 });
        edited = updateLayer(edited, 'custom-text', {
          x: 200,
          y: height - 480,
          fontSize: 44,
          color: '#0055dd',
          weight: 800,
          align: 'right',
        });
        edited = updateLayer(edited, 'photo', { x: 700 });
        const d2: Draft = {
            ...d1,
            design: { ...d1.design!, font: 'serif' },
            slides: [edited, d1.slides[1]],
          },
          beforeEdit = JSON.stringify(d1);
        const p2 = f.s.save(f.owner.id, d2, f.p.id, 1)!,
          reopened = f.s.get(f.owner.id, f.p.id)!;
        assert.equal(p2.version, 2);
        assert.deepEqual(studioDraft(reopened), d2);
        assert.equal(JSON.stringify(d1), beforeEdit);
        assert.equal(oldProject, JSON.stringify(f.p));
        assert.equal(
          reopened.slides[0].layers!.find(l => l.id === 'locked')!.text,
          'LOCK · 잠금 원문'
        );
        assert.equal(reopened.postedUrl, '');
        assert.equal(reopened.workStatus, 'draft');
        const next = await raster(f, 2, d2, 'ratio-' + height + '-v2');
        assert.match(next.source.cards[0], /font-family="Georgia/);
        assert.match(next.source.cards[0], /rotate\(90 650 /);
        assert.match(
          next.source.cards[0],
          /text-anchor="end" fill="#0055dd" font-size="44" font-weight="800"/
        );
        assert.deepEqual(next.pixel(650, height - 170), [255, 0, 0]);
        assert.notDeepEqual(next.pixel(70, height - 170), [255, 0, 0]);
        assert.deepEqual(next.pixel(740, height - 160), [0, 255, 238]);
        assert.notDeepEqual(next.pixel(940, height - 160), [0, 255, 238]);
        assert.deepEqual(next.pixel(930, height - 270), first.pixel(930, height - 270));
        assert.equal(next.ink([192, 0, 255]).pixels, 0);
        const newInk = next.ink([0, 85, 221]);
        assert.ok(newInk.pixels > 20);
        assert.ok(newInk.minX >= 200 && newInk.maxX <= 900);
        assert.notDeepEqual(newInk, oldInk);
        assert.deepEqual(d2.slides[1], d1.slides[1]);
        assert.notEqual(sha(next.secondPNG), sha(first.secondPNG));
        assert.notEqual(next.source.cards[1], first.source.cards[1]);
        assert.notEqual(sha(next.png), sha(first.png));
        assert.notEqual(next.out.manifest.snapshotHash, first.out.manifest.snapshotHash);
        const before = f.snapshot();
        assert.throws(
          () => productionPngSource(f.s, f.owner.id, f.client.id, f.p.id, 1),
          /CONFLICT/
        );
        assert.throws(
          () => productionPngSource(f.s, f.other.id, f.client.id, f.p.id, 2),
          /NOT_FOUND/
        );
        const restored = restoreRevision(f.s, f.owner.id, f.p.id, 1, 2);
        assert.deepEqual(restored.draft.slides, d1.slides);
        assert.deepEqual(restored.draft.design, d1.design);
        assert.equal(
          artwork(restored.draft.slides[0], restored.draft, 0).svg,
          first.source.cards[0]
        );
        assert.equal(f.snapshot(), before);
        assert.deepEqual(
          f.db.prepare('SELECT * FROM revisions WHERE project_id=? AND version=1').get(f.p.id),
          oldRevision
        );
        assert.deepEqual(first.out.bytes, oldZip);
        assert.equal(JSON.stringify(first.out.manifest), oldManifest);
        const dir = process.env.CORA_LAYER_PIXEL_PROOF_DIR;
        if (dir)
          writeFileSync(
            join(dir, 'ratio-' + height + '-pixels.json'),
            JSON.stringify(
              {
                height,
                ratio,
                oldInk,
                newInk,
                oldMarker: first.pixel(70, height - 170),
                newMarker: next.pixel(650, height - 170),
                oldPhoto: first.pixel(940, height - 160),
                newPhoto: next.pixel(740, height - 160),
                oldRevisionExact: true,
                readRestoreRowsExact: true,
                realGlyphQualityCertified: false,
              },
              null,
              2
            )
          );
      } finally {
        f.s.close();
      }
    }
  );
