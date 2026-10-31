import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertBrowserRenderImages,
  MAX_BROWSER_IMAGE_PIXELS,
} from '@/features/card-editor/services/browser-render-images';
import { png, artwork } from '@/features/card-editor/services/artwork';
import { sampleBrief, type Draft } from '@/features/card-editor/utils/model';
import { downloadSavedPng } from '@/features/library/services/saved-png-download';
const image =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const svg = (src: string) => `<svg width="1080" height="1350"><image href="${src}"/></svg>`;
const scope = { actorId: 'actor-1', clientId: 'brand-1', projectId: 'project-1', version: 1 },
  source = {
    format: 'cora-saved-png-source-v1',
    clientId: scope.clientId,
    projectId: scope.projectId,
    projectVersion: 1,
    width: 1080,
    height: 1350,
    cards: ['<svg width="1080" height="1350"/>', svg(image)],
    caption: '합성',
    snapshotHash: 'a'.repeat(64),
  };
async function withImages(
  fn: (src: string) => Promise<{ width: number; height: number }>,
  work: () => Promise<void>
) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  let released = 0;
  class ImageMock {
    src = '';
    naturalWidth = 0;
    naturalHeight = 0;
    async decode() {
      const d = await fn(this.src);
      this.naturalWidth = d.width;
      this.naturalHeight = d.height;
    }
    removeAttribute() {
      released++;
      this.src = '';
    }
  }
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: ImageMock });
  try {
    await work();
    return released;
  } finally {
    if (old) Object.defineProperty(globalThis, 'Image', old);
    else delete (globalThis as { Image?: unknown }).Image;
  }
}
test('the whole SVG bundle decodes duplicate embedded photos once and never loads external resources', async () => {
  let n = 0;
  await assertBrowserRenderImages([svg(image), svg(image)], async src => {
    assert.equal(src, image);
    n++;
    return { width: 1, height: 1 };
  });
  assert.equal(n, 1);
  await assert.rejects(
    assertBrowserRenderImages([svg('https://invalid.test/photo.png')], async () => {
      n++;
      return { width: 1, height: 1 };
    }),
    /사진/
  );
  assert.equal(n, 1);
});
test('noncanonical base64, declared MIME mismatch and invalid image headers fail before browser decode', async () => {
  let n = 0;
  for (const src of [
    image + '=',
    image.replace('image/png', 'image/jpeg'),
    'data:image/png;base64,eA==',
    'data:image/webp;base64,eA==',
  ])
    await assert.rejects(
      assertBrowserRenderImages([svg(src)], async () => {
        n++;
        return { width: 1, height: 1 };
      }),
      /사진/
    );
  assert.equal(n, 0);
});
test('valid header with failed pixel decode is rejected; decoded zero/invalid dimensions are also refused', async () => {
  await assert.rejects(
    assertBrowserRenderImages([svg(image)], async () => {
      throw new Error('pixel decode failed');
    }),
    /사진/
  );
  for (const d of [
    { width: 0, height: 1 },
    { width: NaN, height: 1 },
    { width: 1.5, height: 1 },
  ])
    await assert.rejects(
      assertBrowserRenderImages([svg(image)], async () => d),
      /사진/
    );
});
test('PNG declared pixel bounds block before decode, while other format bounds use decoded dimensions', async () => {
  assert.equal(MAX_BROWSER_IMAGE_PIXELS, 16_000_000);
  const bytes = Uint8Array.from(atob(image.split(',')[1]), c => c.charCodeAt(0));
  const v = new DataView(bytes.buffer);
  v.setUint32(16, 4001);
  v.setUint32(20, 4000);
  const src = 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));
  let n = 0;
  await assert.rejects(
    assertBrowserRenderImages([svg(src)], async () => {
      n++;
      return { width: 1, height: 1 };
    }),
    /한도/
  );
  assert.equal(n, 0);
  await assert.rejects(
    assertBrowserRenderImages([svg('data:image/jpeg;base64,/9j/2Q==')], async () => ({
      width: 4001,
      height: 4000,
    })),
    /한도/
  );
});
test('hidden malformed logo remains in draft but is absent from generated raster inputs', async () => {
  const draft: Draft = {
    brief: sampleBrief,
    idea: '검토',
    origin: 'source-outline',
    postedUrl: '',
    caption: '',
    slides: [
      {
        id: 'one',
        headline: '한글',
        body: '검토',
        layers: [
          {
            id: 'logo',
            type: 'logo',
            src: 'data:image/png;base64,eA==',
            x: 10,
            y: 10,
            w: 10,
            h: 10,
            z: 0,
            hidden: true,
          },
        ],
      },
      { id: 'two', headline: '다음', body: '검토' },
    ],
  };
  const before = JSON.stringify(draft);
  await assertBrowserRenderImages(
    draft.slides.map((s, i) => artwork(s, draft, i).svg),
    async () => {
      throw new Error('hidden image decoded');
    }
  );
  assert.equal(JSON.stringify(draft), before);
});
test('ordinary png export stops before creating an SVG object URL or canvas when an embedded photo fails', async () => {
  const old = URL.createObjectURL;
  let urls = 0;
  URL.createObjectURL = () => {
    urls++;
    throw new Error('must not rasterize');
  };
  try {
    const released = await withImages(
      async () => {
        throw new Error('invalid image pixels');
      },
      async () => {
        await assert.rejects(png(svg(image)), /사진/);
      }
    );
    assert.equal(urls, 0);
    assert.equal(released, 1);
  } finally {
    URL.createObjectURL = old;
  }
});
test('saved PNG preflights a later card before any canvas, preview, final requests or delivery, without retry', async () => {
  let rasters = 0,
    requests = 0,
    delivered = 0,
    preview = 0;
  await withImages(
    async () => {
      throw new Error('bad last card');
    },
    async () => {
      await assert.rejects(
        downloadSavedPng(scope, {
          current: () => true,
          signal: new AbortController().signal,
          save: () => {
            delivered++;
          },
          preview: () => {
            preview++;
          },
          rasterize: async () => {
            rasters++;
            return new Uint8Array();
          },
          fontsReady: async () => {},
          fetcher: (async input => {
            requests++;
            return Response.json(
              String(input) === '/api/cora/session' ? { user: { id: scope.actorId } } : source
            );
          }) as typeof fetch,
        }),
        /사진/
      );
    }
  );
  assert.equal(rasters, 0);
  assert.equal(delivered, 0);
  assert.equal(preview, 0);
  assert.equal(requests, 2);
});
test('scope change or abort during embedded-image decode discards the late rejection without old-screen errors', async () => {
  for (const mode of ['scope', 'abort']) {
    let live = true,
      entered!: () => void,
      reject!: (error: Error) => void;
    const enteredPromise = new Promise<void>(r => {
        entered = r;
      }),
      abort = new AbortController();
    let rasters = 0,
      delivered = 0;
    await withImages(
      () => {
        entered();
        return new Promise((_, r) => {
          reject = r;
        });
      },
      async () => {
        const p = downloadSavedPng(scope, {
          current: () => live,
          signal: abort.signal,
          save: () => {
            delivered++;
          },
          rasterize: async () => {
            rasters++;
            return new Uint8Array();
          },
          fontsReady: async () => {},
          fetcher: (async input =>
            Response.json(
              String(input) === '/api/cora/session' ? { user: { id: scope.actorId } } : source
            )) as typeof fetch,
        });
        await enteredPromise;
        if (mode === 'scope') live = false;
        else abort.abort();
        reject(new Error('late failure'));
        assert.equal(await p, false);
      }
    );
    assert.equal(rasters, 0);
    assert.equal(delivered, 0);
  }
});
