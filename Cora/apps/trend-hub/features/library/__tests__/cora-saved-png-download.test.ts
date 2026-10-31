import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadSavedPng } from '@/features/library/services/saved-png-download';
import type { SavedExportScope } from '@/features/library/services/saved-export-download';
const scope: SavedExportScope = {
  actorId: 'actor-1',
  clientId: 'brand-1',
  projectId: 'project-1',
  version: 2,
};
const source = {
  format: 'cora-saved-png-source-v1',
  clientId: scope.clientId,
  projectId: scope.projectId,
  projectVersion: scope.version,
  width: 1080,
  height: 1350,
  cards: [
    '<svg width="1080" height="1350"><text>한글</text></svg>',
    '<svg width="1080" height="1350"><text>다음</text></svg>',
  ],
  caption: '합성 캡션',
  snapshotHash: 'a'.repeat(64),
};
const check = {
  format: 'cora-saved-png-check-v1',
  clientId: scope.clientId,
  projectId: scope.projectId,
  projectVersion: scope.version,
  snapshotHash: source.snapshotHash,
};
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });
// Header-only synthetic bytes test delivery guards; they are not browser render-quality evidence.
function header(width = 1080, height = 1350) {
  const b = new Uint8Array(33);
  b.set([137, 80, 78, 71, 13, 10, 26, 10]);
  b.set([73, 72, 68, 82], 12);
  const v = new DataView(b.buffer);
  v.setUint32(16, width);
  v.setUint32(20, height);
  return b;
}
function harness(
  responses: Response[] = [json(source), json(check), json({ user: { id: scope.actorId } })]
) {
  responses = [responses[0], json({ user: { id: scope.actorId } }), ...responses.slice(1)];
  const calls: string[] = [],
    saved: { bytes: ArrayBuffer; filename: string }[] = [],
    previews: Uint8Array[][] = [];
  let rendered = 0;
  return {
    calls,
    saved,
    previews,
    get rendered() {
      return rendered;
    },
    options: {
      signal: new AbortController().signal,
      current: () => true,
      save: (bytes: ArrayBuffer, filename: string) => saved.push({ bytes, filename }),
      preview: (cards: Uint8Array[]) => previews.push(cards),
      fontsReady: async () => {},
      rasterize: async () => {
        rendered++;
        return header();
      },
      fetcher: (async input => {
        calls.push(String(input));
        return responses.shift()!;
      }) as typeof fetch,
    },
  };
}
function unzip(bytes: ArrayBuffer) {
  const b = Buffer.from(bytes),
    files: Record<string, Buffer> = {};
  let i = 0;
  while (b.readUInt32LE(i) === 0x04034b50) {
    const n = b.readUInt16LE(i + 26),
      extra = b.readUInt16LE(i + 28),
      size = b.readUInt32LE(i + 18),
      start = i + 30 + n + extra;
    files[b.subarray(i + 30, i + 30 + n).toString()] = b.subarray(start, start + size);
    i = start + size;
  }
  return files;
}
test('PNG package has exact saved scope, all cards, caption and independent byte hashes after final rights/session checks', async () => {
  const h = harness();
  const backing = new Uint8Array(40);
  backing.set(header(), 4);
  assert.equal(
    await downloadSavedPng(scope, { ...h.options, rasterize: async () => backing.subarray(4, 37) }),
    true
  );
  assert.equal(h.calls.length, 4);
  assert.match(h.calls[0], /format=png-source$/);
  assert.equal(h.calls[1], '/api/cora/session');
  assert.match(h.calls[2], /format=png-check$/);
  assert.equal(h.calls[3], '/api/cora/session');
  assert.equal(h.saved[0].filename, 'cora-project-1-v2-png.zip');
  assert.equal(h.previews[0].length, 2);
  const files = unzip(h.saved[0].bytes),
    m = JSON.parse(files['manifest.json'].toString());
  assert.equal(Object.keys(files).length, 5);
  assert.equal(m.sourceSnapshotHash, source.snapshotHash);
  assert.equal(m.projectVersion, 2);
  assert.equal(files['caption.txt'].toString(), source.caption);
  for (const e of m.files) {
    assert.equal(files[e.name].length, e.bytes);
    assert.equal(createHash('sha256').update(files[e.name]).digest('hex'), e.sha256);
  }
  assert.deepEqual(m.policy, {
    publishing: false,
    approvalCopied: false,
    hosted: false,
    videoVerified: false,
  });
});

test('fresh actor is checked before fonts and any PNG conversion', async () => {
  let fonts = 0;
  const h = harness();
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = String(input);
    h.calls.push(url);
    return url === '/api/cora/session'
      ? json({ user: { id: 'actor-2' } })
      : url.endsWith('png-check')
        ? json(check)
        : json(source);
  }) as typeof fetch;
  await assert.rejects(
    downloadSavedPng(scope, {
      ...h.options,
      fetcher,
      fontsReady: async () => {
        fonts++;
      },
    }),
    /로그인 사용자/
  );
  assert.equal(fonts, 0);
  assert.equal(h.rendered, 0);
  assert.equal(h.saved.length, 0);
  assert.equal(h.previews.length, 0);
  assert.deepEqual(
    h.calls.map(v => (v.includes('png-source') ? 'source' : v)),
    ['source', '/api/cora/session']
  );
});
test('late first session response is discarded before parsing or conversion after the screen changes', async () => {
  let live = true,
    parses = 0,
    resolve!: (r: Response) => void,
    entered!: () => void;
  const ready = new Promise<void>(r => {
      entered = r;
    }),
    h = harness([json(source)]);
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/cora/session') {
      h.calls.push(String(input));
      entered();
      return new Promise<Response>(r => {
        resolve = r;
      });
    }
    h.calls.push(String(input));
    return String(input).endsWith('png-check') ? json(check) : json(source);
  }) as typeof fetch;
  const pending = downloadSavedPng(scope, { ...h.options, current: () => live, fetcher });
  await ready;
  live = false;
  resolve({
    ok: true,
    json: async () => {
      parses++;
      return { user: { id: scope.actorId } };
    },
  } as Response);
  assert.equal(await pending, false);
  assert.equal(parses, 0);
  assert.equal(h.rendered, 0);
  assert.equal(h.saved.length, 0);
});
test('malformed identity, external SVG media, bad dimensions or incomplete source fail before rasterization', async () => {
  for (const bad of [
    { ...source, projectVersion: 1 },
    { ...source, cards: [] },
    { ...source, width: 100 },
    {
      ...source,
      cards: [
        '<svg width="1080" height="1350"><image href="https://bad.invalid"/></svg>',
        source.cards[1],
      ],
    },
    {
      ...source,
      cards: ['<svg width="1080" height="1350"><script>bad</script></svg>', source.cards[1]],
    },
  ]) {
    const h = harness([json(bad)]);
    await assert.rejects(downloadSavedPng(scope, h.options));
    assert.equal(h.rendered, 0);
    assert.equal(h.saved.length, 0);
  }
});
test('one failed card or wrong PNG header blocks the entire package without retry', async () => {
  for (const rasterize of [
    async () => header(100),
    async () => new Uint8Array([1, 2]),
    async () => {
      throw new Error('render failed');
    },
  ]) {
    const h = harness();
    await assert.rejects(downloadSavedPng(scope, { ...h.options, rasterize }));
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
    assert.equal(h.calls.length, 2);
  }
  const h = harness();
  let n = 0;
  await assert.rejects(
    downloadSavedPng(scope, {
      ...h.options,
      rasterize: async () => {
        if (n++) throw new Error('second failed');
        return header();
      },
    })
  );
  assert.equal(n, 2);
  assert.equal(h.saved.length, 0);
  assert.equal(h.calls.length, 2);
});
test('version, deletion or revoked-access error after rasterization prevents preview and download without retry', async () => {
  for (const status of [403, 404, 409]) {
    const h = harness([json(source), json({ error: '현재 저장본을 다시 확인해 주세요.' }, status)]);
    await assert.rejects(downloadSavedPng(scope, h.options), /다시 확인/);
    assert.equal(h.rendered, 2);
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
  }
  const h = harness([json(source), json({ ...check, snapshotHash: 'b'.repeat(64) })]);
  await assert.rejects(downloadSavedPng(scope, h.options), /바뀌었/);
  assert.equal(h.saved.length, 0);
});
test('fresh session mismatch after rasterization never delivers another actor file', async () => {
  for (const id of [null, 'actor-2']) {
    const h = harness([json(source), json(check), json({ user: id ? { id } : null })]);
    await assert.rejects(downloadSavedPng(scope, h.options), /로그인 사용자/);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
    assert.equal(h.calls.length, 4);
  }
});
test('fonts are awaited and a changed screen or abort while waiting discards the old render', async () => {
  let live = true,
    resolve!: (v: unknown) => void;
  const h = harness(),
    pending = downloadSavedPng(scope, {
      ...h.options,
      current: () => live,
      fontsReady: () =>
        new Promise(r => {
          resolve = r;
        }),
    });
  await new Promise(r => setImmediate(r));
  assert.equal(h.rendered, 0);
  live = false;
  resolve(null);
  assert.equal(await pending, false);
  assert.equal(h.rendered, 0);
  assert.equal(h.saved.length, 0);
  const abort = new AbortController();
  abort.abort();
  const empty = harness([]);
  assert.equal(await downloadSavedPng(scope, { ...empty.options, signal: abort.signal }), false);
  assert.equal(empty.calls.length, 0);
});
test('late rasterization and final session responses are discarded after scope changes or abort', async () => {
  let live = true,
    resolve!: (v: Uint8Array) => void;
  const h = harness(),
    pending = downloadSavedPng(scope, {
      ...h.options,
      current: () => live,
      rasterize: () =>
        new Promise(r => {
          resolve = r;
        }),
    });
  await new Promise(r => setImmediate(r));
  live = false;
  resolve(header());
  assert.equal(await pending, false);
  assert.equal(h.calls.length, 2);
  assert.equal(h.saved.length, 0);
  const late = harness(),
    abort = new AbortController();
  let sessions = 0,
    deliver!: (v: Response) => void,
    entered!: () => void;
  const sessionEntered = new Promise<void>(r => {
    entered = r;
  });
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/cora/session' && ++sessions === 2) {
      late.calls.push(String(input));
      return new Promise<Response>(r => {
        deliver = r;
        entered();
      });
    }
    return late.options.fetcher(input, init);
  }) as typeof fetch;
  const p = downloadSavedPng(scope, { ...late.options, signal: abort.signal, fetcher });
  await sessionEntered;
  abort.abort();
  deliver(json({ user: { id: scope.actorId } }));
  assert.equal(await p, false);
  assert.equal(late.saved.length, 0);
  assert.equal(late.previews.length, 0);
});

test('first-card output delivers one exact standalone PNG view at each saved ratio after the same final checks', async () => {
  const { default: sharp } = await import('sharp');
  for (const height of [1080, 1350, 1920]) {
    const p = {
        ...source,
        height,
        cards: source.cards.map(svg => svg.replaceAll('1350', String(height))),
      },
      h = harness([json(p), json(check), json({ user: { id: scope.actorId } })]);
    const bytes = await sharp({
        create: { width: 1080, height, channels: 3, background: '#205b4a' },
      })
        .png()
        .toBuffer(),
      backing = new Uint8Array(bytes.length + 11);
    backing.fill(117);
    backing.set(bytes, 5);
    const rendered: string[] = [];
    assert.equal(
      await downloadSavedPng(scope, {
        ...h.options,
        output: 'first-card',
        rasterize: async svg => {
          rendered.push(svg);
          return backing.subarray(5, 5 + bytes.length);
        },
      }),
      true
    );
    assert.deepEqual(rendered, [p.cards[0]]);
    assert.equal(h.calls.length, 4);
    assert.equal(h.saved[0].filename, 'cora-project-1-v2-first-card.png');
    assert.equal(h.previews[0].length, 1);
    const delivered = Buffer.from(h.saved[0].bytes);
    assert.deepEqual(delivered, bytes);
    assert.equal(
      createHash('sha256').update(delivered).digest('hex'),
      createHash('sha256').update(bytes).digest('hex')
    );
    const metadata = await sharp(delivered).metadata();
    assert.equal(metadata.format, 'png');
    assert.equal(metadata.width, 1080);
    assert.equal(metadata.height, height);
  }
});
test('first-card output still rejects a damaged or unsafe second-card photo before any conversion', async () => {
  for (const svg of [
    '<svg width="1080" height="1350"><image href="data:image/png;base64,YmFk"/></svg>',
    '<svg width="1080" height="1350"><image href="https://invalid.example/photo"/></svg>',
  ]) {
    const h = harness([json({ ...source, cards: [source.cards[0], svg] })]);
    await assert.rejects(downloadSavedPng(scope, { ...h.options, output: 'first-card' }));
    assert.equal(h.rendered, 0);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
  }
});
test('first-card output blocks a changed actor before fonts or rasterization without retry', async () => {
  const h = harness();
  let fonts = 0;
  const fetcher = (async input => {
    h.calls.push(String(input));
    return String(input) === '/api/cora/session' ? json({ user: { id: 'other' } }) : json(source);
  }) as typeof fetch;
  await assert.rejects(
    downloadSavedPng(scope, {
      ...h.options,
      output: 'first-card',
      fetcher,
      fontsReady: async () => {
        fonts++;
      },
    }),
    /로그인 사용자/
  );
  assert.equal(fonts, 0);
  assert.equal(h.rendered, 0);
  assert.equal(h.calls.length, 2);
  assert.equal(h.saved.length, 0);
});
test('first-card output blocks final version/hash/access/session changes after exactly one conversion', async () => {
  for (const response of [
    json({ ...check, projectVersion: 3 }),
    json({ ...check, snapshotHash: 'b'.repeat(64) }),
    json({ error: '회수됨' }, 404),
    json({ error: '버전 변경' }, 409),
  ]) {
    const h = harness([json(source), response]);
    await assert.rejects(downloadSavedPng(scope, { ...h.options, output: 'first-card' }));
    assert.equal(h.rendered, 1);
    assert.equal(h.calls.length, 3);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
  }
  const h = harness([json(source), json(check), json({ user: { id: 'other' } })]);
  await assert.rejects(
    downloadSavedPng(scope, { ...h.options, output: 'first-card' }),
    /로그인 사용자/
  );
  assert.equal(h.rendered, 1);
  assert.equal(h.calls.length, 4);
  assert.equal(h.saved.length, 0);
  assert.equal(h.previews.length, 0);
});
test('first-card output discards late fonts, rasterization and final session responses after screen change or abort', async () => {
  for (const stage of ['fonts', 'render', 'session']) {
    const h = harness(),
      abort = new AbortController();
    let live = true,
      resolve!: (v: any) => void,
      entered!: () => void,
      sessions = 0;
    const ready = new Promise<void>(r => {
      entered = r;
    });
    const wait = () =>
      new Promise<any>(r => {
        resolve = r;
        entered();
      });
    const pending = downloadSavedPng(scope, {
      ...h.options,
      output: 'first-card',
      signal: abort.signal,
      current: () => live,
      fontsReady: stage === 'fonts' ? wait : h.options.fontsReady,
      rasterize: stage === 'render' ? wait : h.options.rasterize,
      fetcher: (async (input, init) => {
        if (stage === 'session' && String(input) === '/api/cora/session' && ++sessions === 2)
          return wait();
        return h.options.fetcher(input, init);
      }) as typeof fetch,
    });
    await ready;
    if (stage === 'session') abort.abort();
    else live = false;
    resolve(
      stage === 'render'
        ? header()
        : stage === 'session'
          ? json({ user: { id: scope.actorId } })
          : null
    );
    assert.equal(await pending, false);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
  }
});
test('first-card conversion failure never falls back to another card or starts another request', async () => {
  for (const rasterize of [
    async () => header(100),
    async () => new Uint8Array([1, 2]),
    async () => {
      throw new Error('first-card failed');
    },
  ]) {
    const h = harness();
    let renders = 0;
    await assert.rejects(
      downloadSavedPng(scope, {
        ...h.options,
        output: 'first-card',
        rasterize: async svg => {
          renders++;
          return rasterize();
        },
      })
    );
    assert.equal(renders, 1);
    assert.equal(h.calls.length, 2);
    assert.equal(h.saved.length, 0);
    assert.equal(h.previews.length, 0);
  }
});
test('unknown PNG output scope is refused before source requests', async () => {
  const h = harness();
  await assert.rejects(
    downloadSavedPng(scope, { ...h.options, output: 'other' as 'first-card' }),
    /출력 범위/
  );
  assert.equal(h.calls.length, 0);
  assert.equal(h.rendered, 0);
  assert.equal(h.saved.length, 0);
});
