import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { sampleBrief, type Layer } from '@/features/card-editor/utils/model';
import {
  productionPngSource,
  productionVideoSource,
} from '@/features/library/services/production-export';
import { renderSavedPng } from '@/features/library/services/production-png';
import { rasterSavedScenes } from '@/features/video/services/production-video';
import {
  retainSavedPngFile,
  retainSavedVideoFile,
} from '@/features/video/services/saved-video-files';
import {
  assertRenderImages,
  MAX_RENDER_IMAGE_PIXELS,
} from '@/features/card-editor/services/render-image-integrity';
import { withUserLock } from '@/features/video/services/lock';
let photo = '',
  broken = '',
  pngBytes: Buffer;
before(async () => {
  const raw = Buffer.alloc(32 * 16 * 3);
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 32; x++) {
      const i = (y * 32 + x) * 3;
      raw[i] = x < 16 ? 255 : 0;
      raw[i + 2] = x < 16 ? 0 : 255;
    }
  pngBytes = await sharp(raw, { raw: { width: 32, height: 16, channels: 3 } })
    .png()
    .toBuffer();
  photo = 'data:image/png;base64,' + pngBytes.toString('base64');
  broken = 'data:image/png;base64,' + pngBytes.subarray(0, 33).toString('base64');
});
const svg = (src: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350"><rect width="1080" height="1350" fill="white"/><image x="0" y="0" width="200" height="200" href="${src}"/></svg>`;
async function pixel(bytes: Buffer, x: number, y: number) {
  return [
    ...(await sharp(bytes)
      .ensureAlpha()
      .extract({ left: x, top: y, width: 1, height: 1 })
      .raw()
      .toBuffer()),
  ];
}
function unzip(bytes: Uint8Array) {
  const b = Buffer.from(bytes),
    files: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const n = b.readUInt16LE(i + 26),
      e = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      name = b.subarray(i + 30, i + 30 + n).toString(),
      start = i + 30 + n + e;
    files[name] = b.subarray(start, start + size);
    i = start + size;
  }
  return files;
}
function fixture(layers: Layer[] = [], lastImage?: string, ratio: '4:5' | '9:16' | '1:1' = '4:5') {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@raster.test', 'synthetic-password'),
    c = s.clients.save(owner.id, {
      name: '합성 사진',
      audience: '담당',
      goal: '검토',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
  const p = s.save(owner.id, {
    brief: sampleBrief,
    clientId: c.id,
    idea: '레이어 검사',
    origin: 'source-outline',
    postedUrl: '',
    caption: '합성',
    design: { ratio, template: 'minimal', font: 'sans', textScale: 1 },
    slides: [
      { id: 'one', headline: '한글 & 사진', body: '검토', seconds: 1, subtitle: '', layers },
      { id: 'two', headline: '다음', body: '검토', seconds: 2, subtitle: '', image: lastImage },
    ],
  })!;
  const png = productionPngSource(s, owner.id, c.id, p.id, 1),
    video = productionVideoSource(s, owner.id, c.id, p.id, 1),
    db = s.module('inspect-raster', db => db),
    snapshot = () =>
      JSON.stringify(
        db
          .prepare('SELECT name,sql FROM sqlite_master ORDER BY name')
          .all()
          .map(raw => {
            const t = raw as { name: string; sql: string };
            return {
              schema: t,
              rows: t.sql?.startsWith('CREATE TABLE')
                ? db.prepare('SELECT * FROM "' + t.name + '" ORDER BY rowid').all()
                : [],
            };
          })
      );
  return { s, owner, c, p, png, video, snapshot };
}
const layer = (
  id: string,
  type: 'image' | 'logo',
  x: number,
  y: number,
  extra: Partial<Layer> = {}
): Layer => ({ id, type, x, y, w: 200, h: 200, z: 1, src: photo, ...extra });
test('reproduces librsvg silently dropping truncated embedded PNG; full decode rejects it', async () => {
  const bytes = await sharp(Buffer.from(svg(broken)), { failOn: 'error' })
    .png()
    .toBuffer();
  assert.deepEqual(await pixel(bytes, 10, 10), [255, 255, 255, 255]);
  await assert.rejects(assertRenderImages([svg(broken)]), /RENDER_IMAGE_INVALID/);
  await assertRenderImages([svg(photo)]);
});
test('PNG/JPEG/WebP decode as declared; remote, noncanonical, mismatched MIME and damaged pixels are refused', async () => {
  for (const kind of ['png', 'jpeg', 'webp'] as const) {
    const bytes = await sharp(pngBytes).toFormat(kind).toBuffer();
    await assertRenderImages([svg('data:image/' + kind + ';base64,' + bytes.toString('base64'))]);
  }
  const damaged = Buffer.from(pngBytes);
  damaged[damaged.indexOf('IDAT') + 5] ^= 255;
  assert.equal((await sharp(damaged).metadata()).width, 32);
  await assert.rejects(
    assertRenderImages([svg('data:image/png;base64,' + damaged.toString('base64'))]),
    /RENDER_IMAGE_INVALID/
  );
  for (const src of [
    'https://invalid.test/photo.png',
    photo.replace('image/png', 'image/jpeg'),
    photo + '=',
    broken,
    'data:image/png;base64,eA==',
  ])
    await assert.rejects(assertRenderImages([svg(src)]), /RENDER_IMAGE_INVALID/);
});
test('all cards are checked before PNG or video raster; malformed last photo blocks the entire bundle', async () => {
  const f = fixture([layer('valid', 'image', 100, 800)], broken);
  try {
    const before = f.snapshot();
    await assert.rejects(renderSavedPng(f.png, f.owner.id), /RENDER_IMAGE_INVALID/);
    await assert.rejects(rasterSavedScenes(f.video), /RENDER_IMAGE_INVALID/);
    assert.equal(f.snapshot(), before);
    await withUserLock(f.owner.id, async () => {});
  } finally {
    f.s.close();
  }
});
test('hidden malformed logo stays saved but is absent from the raster SVG; visible malformed logo blocks', async () => {
  const f = fixture([
    layer('hidden', 'logo', 100, 800, { src: broken, hidden: true }),
    layer('shown', 'image', 100, 1000),
  ]);
  try {
    assert.ok(!f.png.cards[0].includes('href="' + broken + '"'));
    await assertRenderImages(f.png.cards);
    assert.equal(f.s.get(f.owner.id, f.p.id)!.slides[0].layers![0].src, broken);
  } finally {
    f.s.close();
  }
  const g = fixture([layer('shown', 'logo', 100, 800, { src: broken })]);
  try {
    await assert.rejects(assertRenderImages(g.png.cards), /RENDER_IMAGE_INVALID/);
  } finally {
    g.s.close();
  }
});
test('pixel decode is bounded before allocation without changing the stored source', async () => {
  assert.equal(MAX_RENDER_IMAGE_PIXELS, 16_000_000);
  const bytes = await sharp({
    create: { width: 4001, height: 4000, channels: 3, background: 'white' },
  })
    .png()
    .toBuffer();
  const src = 'data:image/png;base64,' + bytes.toString('base64');
  assert.ok(src.length < 400000);
  await assert.rejects(assertRenderImages([svg(src)]), /RENDER_IMAGE_LIMIT/);
});
test('actual PNG and video frames preserve image crop, logo contain, rotation, opacity and hidden layers', async () => {
  const f = fixture([
    layer('crop', 'image', 100, 800),
    layer('logo', 'logo', 400, 800),
    layer('rotate', 'image', 700, 800, { rotation: 90 }),
    layer('half', 'image', 100, 1100, { opacity: 0.5 }),
    layer('hidden', 'image', 400, 1100, { hidden: true }),
  ]);
  try {
    const before = f.snapshot(),
      out = await renderSavedPng(f.png, f.owner.id),
      png = unzip(out.bytes)['cards/card-01.png'],
      frames = await rasterSavedScenes(f.video),
      frame = Buffer.from(frames.frames[0].split(',')[1], 'base64');
    assert.deepEqual(frame, png);
    assert.deepEqual(await pixel(png, 125, 900), [255, 0, 0, 255]);
    assert.deepEqual(await pixel(png, 275, 900), [0, 0, 255, 255]);
    assert.deepEqual(await pixel(png, 425, 900), [255, 0, 0, 255]);
    assert.notDeepEqual(await pixel(png, 425, 815), [255, 0, 0, 255]);
    assert.deepEqual(await pixel(png, 800, 825), [255, 0, 0, 255]);
    assert.deepEqual(await pixel(png, 800, 975), [0, 0, 255, 255]);
    const half = await pixel(png, 125, 1200);
    assert.ok(half[0] > 240 && half[1] > 90 && half[1] < 150 && half[2] > 90 && half[2] < 150);
    assert.notDeepEqual(await pixel(png, 425, 1200), [255, 0, 0, 255]);
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('each supported canvas ratio keeps its geometry with fully decoded saved photos', async () => {
  for (const [ratio, height] of [
    ['1:1', 1080],
    ['4:5', 1350],
    ['9:16', 1920],
  ] as const) {
    const f = fixture([layer('photo', 'image', 100, 800)], undefined, ratio);
    try {
      const out = await renderSavedPng(f.png, f.owner.id),
        bytes = unzip(out.bytes)['cards/card-01.png'],
        meta = await sharp(bytes).metadata();
      assert.equal(meta.width, 1080);
      assert.equal(meta.height, height);
      assert.deepEqual(await pixel(bytes, 125, 900), [255, 0, 0, 255]);
    } finally {
      f.s.close();
    }
  }
});
test('invalid embedded pixels create no file DDL/receipt/BLOB for PNG or video retention; exact input remains intact', async () => {
  const f = fixture([], broken);
  try {
    const before = f.snapshot(),
      base = {
        confirm: true,
        actorId: f.owner.id,
        clientId: f.c.id,
        projectId: f.p.id,
        version: 1,
      };
    await assert.rejects(
      retainSavedPngFile(
        f.s,
        f.owner.id,
        {
          ...base,
          action: 'render-and-save-png',
          snapshotHash: f.png.snapshotHash,
          requestId: randomUUID(),
        },
        () => f.owner.id
      ),
      /RENDER_IMAGE_INVALID/
    );
    await assert.rejects(
      retainSavedVideoFile(
        f.s,
        f.owner.id,
        {
          ...base,
          action: 'render-and-save',
          snapshotHash: f.video.snapshotHash,
          requestId: randomUUID(),
        },
        () => f.owner.id
      ),
      /RENDER_IMAGE_INVALID/
    );
    assert.equal(f.snapshot(), before);
  } finally {
    f.s.close();
  }
});
