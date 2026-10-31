import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  readSourceFile,
  requestSourcePreview,
  sourceOriginLabel,
  type PreviewOptions,
} from '../lib/cora/source-preview';
const scope = { actorId: 'actor', clientId: 'client', version: 2 },
  state = {
    client: { id: 'client', access: 'owner', version: 1 },
    profile: { version: 2, draft: { knowledge: [] } },
  };
const material = (kind = 'docx', name = 'brand.docx') => ({
  title: name,
  text: '확인된 합성 자료의 본문입니다.',
  url: '',
  origin: { kind, name, importedAt: '2026-10-13T00:00:00Z', truncated: false },
  warnings: ['본문만 추출했습니다.'],
  totalChars: 22,
});
const response = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
function setup(hook?: (n: number) => Promise<Response> | Response) {
  let n = 0;
  const calls: { url: string; init?: RequestInit }[] = [];
  const controller = new AbortController();
  let current = true;
  const options: PreviewOptions = {
    current: () => current,
    signal: controller.signal,
    fetcher: async (url, init) => {
      calls.push({ url: String(url), init });
      n++;
      return hook
        ? await hook(n)
        : response(n === 1 || n === 5 ? { user: { id: 'actor' } } : n === 3 ? material() : state);
    },
  };
  return {
    options,
    calls,
    controller,
    change: () => {
      current = false;
    },
  };
}
test('explicit DOCX preview checks session and full saved source before and after; no save or retry', async () => {
  const f = setup();
  assert.deepEqual(
    await requestSourcePreview(scope, { name: 'brand.docx', base64: 'YQ==' }, f.options),
    material()
  );
  assert.equal(f.calls.length, 5);
  const posts = f.calls.filter(x => x.init?.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].init!.body as string), {
    action: 'source-preview',
    ...scope,
    name: 'brand.docx',
    base64: 'YQ==',
  });
  assert.ok(f.calls.every(x => x.init?.signal === f.options.signal));
});
test('PPTX and old source kinds have distinct labels; screen accepts both office formats', () => {
  assert.deepEqual(
    ['url', 'text_file', 'pdf', 'docx', 'pptx'].map(x => sourceOriginLabel(x as 'url')),
    ['URL 추출', '텍스트 파일 추출', 'PDF 추출', 'DOCX 추출', 'PPTX 추출']
  );
  const source = readFileSync('components/cora/source-import.tsx', 'utf8');
  assert.match(source, /accept="\.txt,\.md,\.pdf,\.docx,\.pptx"/);
  assert.match(
    readFileSync('components/cora/brand-saved-materials.tsx', 'utf8'),
    /sourceOriginLabel\(item.origin.kind\)/
  );
});
test('blocked or aborted context makes no request', async () => {
  for (const abort of [false, true]) {
    const f = setup();
    if (abort) f.controller.abort();
    else f.change();
    assert.equal(
      await requestSourcePreview(scope, { name: 'brand.docx', base64: 'YQ==' }, f.options),
      null
    );
    assert.equal(f.calls.length, 0);
  }
});
test('changed current input discards success before JSON, after JSON, and late error', async () => {
  for (const mode of ['before-json', 'after-json', 'error']) {
    const f = setup(n => {
      if (n !== 3) return response(n === 1 ? { user: { id: 'actor' } } : state);
      if (mode === 'error') {
        f.change();
        throw new Error('late-error');
      }
      const r = response(material());
      if (mode === 'before-json') f.change();
      else
        r.json = async () => {
          f.change();
          return material();
        };
      return r;
    });
    assert.equal(await requestSourcePreview(scope, { name: 'brand.docx' }, f.options), null);
    assert.equal(f.calls.length, 3);
  }
});
test('new actor, revoked permission, version, full source mutation and expired final session refuse delivery', async () => {
  for (const mode of ['actor', 'owner', 'version', 'body', 'session']) {
    const f = setup(n =>
      response(
        n === 1
          ? { user: { id: mode === 'actor' ? 'other' : 'actor' } }
          : n === 3
            ? material()
            : n === 5
              ? { user: mode === 'session' ? null : { id: 'actor' } }
              : n === 4 && mode === 'body'
                ? { ...state, profile: { ...state.profile, draft: { knowledge: ['new'] } } }
                : n === 2 && mode === 'owner'
                  ? { ...state, client: { ...state.client, access: 'editor' } }
                  : n === 2 && mode === 'version'
                    ? { ...state, profile: { ...state.profile, version: 3 } }
                    : state
      )
    );
    await assert.rejects(
      requestSourcePreview(scope, { name: 'brand.docx' }, f.options),
      /바뀌었습니다/
    );
    assert.ok(f.calls.filter(x => x.init?.method === 'POST').length <= 1);
  }
});
test('a failed preview preserves error only after current state recheck; stale error gets context error', async () => {
  for (const stale of [false, true]) {
    const f = setup(n =>
      response(
        n === 1 || n === 5
          ? { user: { id: 'actor' } }
          : n === 3
            ? { error: '문서 원문을 직접 입력해 주세요.' }
            : n === 4 && stale
              ? { ...state, profile: { ...state.profile, version: 3 } }
              : state,
        n === 3 ? 400 : 200
      )
    );
    await assert.rejects(
      requestSourcePreview(scope, { name: 'brand.docx' }, f.options),
      stale ? /바뀌었습니다/ : /직접 입력/
    );
    assert.equal(f.calls.filter(x => x.init?.method === 'POST').length, 1);
  }
});
test('invalid or mismatched preview origin and malformed response are refused', async () => {
  for (const v of [
    { ...material(), origin: { ...material().origin, kind: 'url' } },
    { ...material(), origin: { ...material().origin, name: 'other.docx' } },
    { ...material(), warnings: [null] },
    { ...material(), text: 'short' },
    { ...material(), totalChars: 1 },
  ]) {
    const f = setup(n =>
      response(n === 1 || n === 5 ? { user: { id: 'actor' } } : n === 3 ? v : state)
    );
    await assert.rejects(
      requestSourcePreview(scope, { name: 'brand.docx' }, f.options),
      /형식과 출처/
    );
  }
});
test('file read handles literal bytes once and discards input change before POST', async () => {
  let reads = 0;
  const bytes = new TextEncoder().encode('합성 문서 파일');
  const f = setup();
  const value = await readSourceFile(
    {
      name: '자료.PPTX',
      size: bytes.length,
      arrayBuffer: async () => {
        reads++;
        return bytes.buffer as ArrayBuffer;
      },
    },
    f.options
  );
  assert.deepEqual(value, { name: '자료.PPTX', base64: Buffer.from(bytes).toString('base64') });
  assert.equal(reads, 1);
  assert.equal(f.calls.length, 0);
  const changed = await readSourceFile(
    {
      name: '자료.docx',
      size: bytes.length,
      arrayBuffer: async () => {
        f.change();
        return bytes.buffer as ArrayBuffer;
      },
    },
    f.options
  );
  assert.equal(changed, null);
  assert.equal(f.calls.length, 0);
});
test('unsupported old formats and oversized/empty files fail before bytes are read', async () => {
  for (const [name, size] of [
    ['old.doc', 1],
    ['old.ppt', 1],
    ['new.docx', 2000001],
    ['new.pptx', 0],
  ] as const) {
    const f = setup();
    let read = 0;
    await assert.rejects(
      readSourceFile(
        {
          name,
          size,
          arrayBuffer: async () => {
            read++;
            return new ArrayBuffer(size);
          },
        },
        f.options
      )
    );
    assert.equal(read, 0);
    assert.equal(f.calls.length, 0);
  }
});
test('URL and PPTX support remains explicit and validates source kind without aliases', async () => {
  for (const isUrl of [false, true]) {
    const m = isUrl
      ? { ...material('url', ''), title: '공개 합성 자료', url: 'https://example.test/final' }
      : material('pptx', 'brand.pptx');
    const f = setup(n =>
      response(n === 1 || n === 5 ? { user: { id: 'actor' } } : n === 3 ? m : state)
    );
    assert.deepEqual(
      await requestSourcePreview(
        scope,
        isUrl ? { url: 'https://example.test/start' } : { name: 'brand.pptx', base64: 'YQ==' },
        f.options
      ),
      m
    );
    assert.equal(f.calls.filter(x => x.init?.method === 'POST').length, 1);
  }
});
