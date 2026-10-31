import { inflateRawSync } from 'node:zlib';
const advice = ' 원문을 직접 붙여 넣거나 DOCX·PPTX 파일을 다시 확인해 주세요.';
function fail(reason: string): never {
  throw new Error(reason + advice);
}
const partLimit = 4_000_000,
  totalLimit = 12_000_000;
function crc32(b: Buffer) {
  let c = 0xffffffff;
  for (const x of b) {
    c ^= x;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
/** In-memory, bounded ZIP subset. No filesystem extraction, external fetch, repair or retry. */
function parts(b: Buffer): Map<string, Buffer> {
  if (b.length < 22 || b.length > 2_000_000) fail('문서 파일 크기를 확인해 주세요.');
  const u16 = (p: number) => {
    if (p < 0 || p + 2 > b.length) fail('문서 압축 구조가 손상되었습니다.');
    return b.readUInt16LE(p);
  };
  const u32 = (p: number) => {
    if (p < 0 || p + 4 > b.length) fail('문서 압축 구조가 손상되었습니다.');
    return b.readUInt32LE(p);
  };
  let end = -1;
  for (let p = b.length - 22; p >= Math.max(0, b.length - 65557); p--)
    if (u32(p) === 0x06054b50 && p + 22 + u16(p + 20) === b.length) {
      end = p;
      break;
    }
  if (end < 0 || u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10))
    fail('분할·손상 압축 문서는 읽지 못합니다.');
  const count = u16(end + 10),
    size = u32(end + 12),
    start = u32(end + 16);
  if (!count || count > 512 || start + size !== end)
    fail('문서 압축 항목 수나 구조를 확인해 주세요.');
  const out = new Map<string, Buffer>(),
    ranges: { start: number; end: number }[] = [];
  let p = start,
    total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > end || u32(p) !== 0x02014b50) fail('문서 압축 목록이 손상되었습니다.');
    const flags = u16(p + 8),
      method = u16(p + 10),
      crc = u32(p + 16),
      packed = u32(p + 20),
      length = u32(p + 24),
      n = u16(p + 28),
      extra = u16(p + 30),
      comment = u16(p + 32),
      local = u32(p + 42);
    if (
      u16(p + 6) > 20 ||
      u16(p + 34) ||
      flags & ~0x80e ||
      ![0, 8].includes(method) ||
      (method === 0 && flags & 6)
    )
      fail('암호화·ZIP64·지원하지 않는 압축 문서는 읽지 못합니다.');
    if (
      !n ||
      p + 46 + n + extra + comment > end ||
      length > partLimit ||
      (total += length) > totalLimit
    )
      fail('문서 압축 해제 크기가 읽기 한도를 넘습니다.');
    const nameBytes = b.subarray(p + 46, p + 46 + n);
    let name = '';
    try {
      name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    } catch {
      fail('문서 내부 파일 이름을 읽지 못했습니다.');
    }
    if (
      !/^[\x20-\x7e]+$/.test(name) ||
      /[\\:%?#]/.test(name) ||
      name.startsWith('/') ||
      name.split('/').some((x, j, a) => x === '.' || x === '..' || (!x && j !== a.length - 1)) ||
      out.has(name)
    )
      fail('중복되거나 지원하지 않는 문서 내부 경로입니다.');
    if (/vbaProject\.bin$/i.test(name)) fail('매크로 문서는 읽지 못합니다.');
    // ZIP64 extra data is unsupported even when its values fit in 32 bits.
    const checkExtra = (at: number, len: number) => {
      const last = at + len;
      for (let x = at; x < last;) {
        if (x + 4 > last || x + 4 + u16(x + 2) > last || u16(x) === 1)
          fail('지원하지 않거나 손상된 압축 부가 정보입니다.');
        x += 4 + u16(x + 2);
      }
    };
    checkExtra(p + 46 + n, extra);
    if (
      local + 30 > start ||
      u32(local) !== 0x04034b50 ||
      u16(local + 4) > 20 ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method ||
      u16(local + 26) !== n
    )
      fail('문서 압축 본문과 목록이 다릅니다.');
    const lx = u16(local + 28),
      data = local + 30 + n + lx;
    if (data + packed > start || !b.subarray(local + 30, local + 30 + n).equals(nameBytes))
      fail('문서 압축 본문과 목록이 다릅니다.');
    checkExtra(local + 30 + n, lx);
    const localValues = [u32(local + 14), u32(local + 18), u32(local + 22)],
      expected = [crc, packed, length];
    if (localValues.some((v, j) => v !== expected[j] && (!(flags & 8) || v !== 0)))
      fail('문서 압축 크기나 검사값이 다릅니다.');
    let stop = data + packed;
    if (flags & 8) {
      if (u32(stop) === 0x08074b50) stop += 4;
      if (
        stop + 12 > start ||
        u32(stop) !== crc ||
        u32(stop + 4) !== packed ||
        u32(stop + 8) !== length
      )
        fail('문서 압축 끝 정보가 손상되었습니다.');
      stop += 12;
    }
    let value: Buffer;
    try {
      if (method === 0) value = Buffer.from(b.subarray(data, data + packed));
      else {
        const result = inflateRawSync(b.subarray(data, data + packed), {
          maxOutputLength: partLimit,
          info: true,
        }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
        if (result.engine.bytesWritten !== packed)
          fail('문서 압축 본문에 잘못된 데이터가 있습니다.');
        value = result.buffer;
      }
    } catch {
      fail('문서 압축 본문을 풀지 못했습니다.');
    }
    if (value.length !== length || crc32(value) !== crc) fail('문서 압축 본문이 손상되었습니다.');
    out.set(name, value);
    ranges.push({ start: local, end: stop });
    p += 46 + n + extra + comment;
  }
  if (p !== end) fail('문서 압축 목록이 손상되었습니다.');
  ranges.sort((a, b) => a.start - b.start);
  let next = 0;
  for (const r of ranges) {
    if (r.start !== next) fail('문서 압축 본문이 겹치거나 누락되었습니다.');
    next = r.end;
  }
  if (next !== start) fail('문서 압축 본문이 누락되었습니다.');
  return out;
}
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  P = 'http://schemas.openxmlformats.org/presentationml/2006/main',
  A = 'http://schemas.openxmlformats.org/drawingml/2006/main',
  R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  PKG = 'http://schemas.openxmlformats.org/package/2006/relationships',
  CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
type Element = {
  ns: string;
  local: string;
  attrs: Map<string, string>;
  children: (Element | string)[];
};
const validChar = (c: number) =>
  c === 9 ||
  c === 10 ||
  c === 13 ||
  (c >= 32 && c <= 0xd7ff) ||
  (c >= 0xe000 && c <= 0xfffd) ||
  (c >= 0x10000 && c <= 0x10ffff);
function literal(s: string) {
  for (const c of s)
    if (!validChar(c.codePointAt(0)!)) fail('문서 XML에 지원하지 않는 문자가 있습니다.');
  return s;
}
function entities(s: string) {
  return literal(
    s.replace(/&([^;]*);|&/g, (all, key: string) => {
      const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
      if (Object.hasOwn(named, key)) return named[key];
      if (/^#(?:[0-9]+|x[0-9a-fA-F]+)$/.test(key)) {
        const cp = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
        if (validChar(cp)) return String.fromCodePoint(cp);
      }
      fail('문서 XML 문자 참조를 읽지 못했습니다.');
    })
  );
}
/** Namespace-aware literal XML subset. DTD/entities, processing code and malformed input fail closed. */
function xml(b: Buffer | undefined): Element {
  if (!b) fail('문서의 필수 본문이 없습니다.');
  let s: string;
  try {
    s = new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    fail('문서 XML은 올바른 UTF-8이어야 합니다.');
  }
  s = literal(s)
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '');
  const declaration = s.match(
    /^<\?xml\s+version=['"]1\.0['"](?:\s+encoding=['"](?:UTF-8|utf-8)['"])?(?:\s+standalone=['"](?:yes|no)['"])?\s*\?>/
  );
  if (declaration) s = s.slice(declaration[0].length);
  const stack: { q: string; e: Element; ns: Map<string, string> }[] = [];
  let root: Element | undefined,
    at = 0,
    nodes = 0;
  const name = '[A-Za-z_][A-Za-z0-9_.-]*(?::[A-Za-z_][A-Za-z0-9_.-]*)?';
  function addText(raw: string, cdata = false) {
    const value = cdata ? literal(raw) : entities(raw);
    if (stack.length) stack.at(-1)!.e.children.push(value);
    else if (value.trim()) fail('문서 XML 본문 구조가 손상되었습니다.');
  }
  while (at < s.length) {
    if (s[at] !== '<') {
      const next = s.indexOf('<', at),
        end = next < 0 ? s.length : next;
      const raw = s.slice(at, end);
      if (raw.includes(']]>')) fail('문서 XML 본문 구조가 손상되었습니다.');
      addText(raw);
      at = end;
      continue;
    }
    if (s.startsWith('<!--', at)) {
      const end = s.indexOf('-->', at + 4);
      if (end < 0 || s.slice(at + 4, end).includes('--')) fail('문서 XML 주석이 손상되었습니다.');
      at = end + 3;
      continue;
    }
    if (s.startsWith('<![CDATA[', at)) {
      const end = s.indexOf(']]>', at + 9);
      if (end < 0 || !stack.length) fail('문서 XML 본문 구조가 손상되었습니다.');
      addText(s.slice(at + 9, end), true);
      at = end + 3;
      continue;
    }
    if (s.startsWith('<!', at) || s.startsWith('<?', at))
      fail('DTD·엔터티·처리 명령이 있는 문서는 읽지 못합니다.');
    const close = s.slice(at).match(new RegExp('^</(' + name + ')\\s*>'));
    if (close) {
      if (stack.pop()?.q !== close[1]) fail('문서 XML 닫는 태그가 다릅니다.');
      at += close[0].length;
      continue;
    }
    const open = s.slice(at).match(new RegExp('^<(' + name + ')'));
    if (!open) fail('문서 XML 태그를 읽지 못했습니다.');
    const q = open[1],
      attrs = new Map<string, string>(),
      ns = new Map(stack.at(-1)?.ns ?? [['xml', 'http://www.w3.org/XML/1998/namespace']]);
    let pos = at + open[0].length,
      self = false;
    while (true) {
      const sep = s.slice(pos).match(/^\s*/)!;
      pos += sep[0].length;
      if (s.startsWith('/>', pos)) {
        self = true;
        pos += 2;
        break;
      }
      if (s[pos] === '>') {
        pos++;
        break;
      }
      if (!sep[0]) fail('문서 XML 속성 구분이 없습니다.');
      const a = s.slice(pos).match(new RegExp('^(' + name + ')\\s*=\\s*(["\'])(.*?)\\2', 's'));
      if (!a || attrs.has(a[1]) || a[3].includes('<')) fail('문서 XML 속성이 손상되었습니다.');
      attrs.set(a[1], entities(a[3]));
      pos += a[0].length;
    }
    for (const [key, value] of attrs)
      if (key === 'xmlns' || key.startsWith('xmlns:')) {
        const prefix = key === 'xmlns' ? '' : key.slice(6);
        if (
          prefix === 'xmlns' ||
          (prefix === 'xml' && value !== 'http://www.w3.org/XML/1998/namespace') ||
          (!value && prefix)
        )
          fail('문서 XML 이름공간이 잘못되었습니다.');
        ns.set(prefix, value);
      }
    const resolve = (key: string, attribute = false) => {
      const split = key.split(':'),
        prefix = split.length === 2 ? split[0] : '';
      if (prefix && !ns.has(prefix)) fail('문서 XML 이름공간이 없습니다.');
      return { ns: attribute && !prefix ? '' : (ns.get(prefix) ?? ''), local: split.at(-1)! };
    };
    const resolved = resolve(q),
      e: Element = { ...resolved, attrs: new Map(), children: [] };
    for (const [key, value] of attrs)
      if (key !== 'xmlns' && !key.startsWith('xmlns:')) {
        const a = resolve(key, true),
          id = a.ns + '\0' + a.local;
        if (e.attrs.has(id)) fail('문서 XML 속성이 중복됩니다.');
        e.attrs.set(id, value);
      }
    if (++nodes > 100000 || stack.length >= 64) fail('문서 XML 구조가 읽기 한도를 넘습니다.');
    if (stack.length) stack.at(-1)!.e.children.push(e);
    else {
      if (root) fail('문서 XML 최상위 본문이 중복됩니다.');
      root = e;
    }
    if (!self) stack.push({ q, e, ns });
    at = pos;
  }
  if (stack.length || !root) fail('문서 XML 본문이 끝나지 않았습니다.');
  return root;
}
function* all(e: Element): Generator<Element> {
  yield e;
  for (const c of e.children) if (typeof c !== 'string') yield* all(c);
}
const is = (e: Element, ns: string, local: string) => e.ns === ns && e.local === local;
const children = (e: Element, ns: string, local: string) =>
  e.children.filter((x): x is Element => typeof x !== 'string' && is(x, ns, local));
const attr = (e: Element, key: string, ns = '') => e.attrs.get(ns + '\0' + key);
function relationships(b: Buffer | undefined) {
  const root = xml(b);
  if (!is(root, PKG, 'Relationships')) fail('문서 관계 목록을 확인해 주세요.');
  const map = new Map<string, Element>();
  for (const e of children(root, PKG, 'Relationship')) {
    const id = attr(e, 'Id');
    if (!id || map.has(id) || !attr(e, 'Type') || !attr(e, 'Target'))
      fail('문서 관계가 중복되거나 누락되었습니다.');
    map.set(id, e);
  }
  return map;
}
function internal(e: Element, path: string) {
  if (attr(e, 'TargetMode') && attr(e, 'TargetMode') !== 'Internal')
    fail('외부 본문을 참조하는 문서는 읽지 못합니다.');
  const target = attr(e, 'Target')!;
  if (!new RegExp('^' + path + '$').test(target)) fail('지원하지 않는 문서 본문 경로입니다.');
  return target;
}
function paragraphs(root: Element, ns: string) {
  const lines: string[] = [];
  let chars = 0;
  for (const p of all(root))
    if (is(p, ns, 'p')) {
      const chunks: string[] = [];
      for (const e of all(p)) {
        if (e !== p && is(e, ns, 'p')) fail('중첩된 텍스트 문단은 읽지 못합니다.');
        if (is(e, ns, 't')) {
          if (e.children.some(x => typeof x !== 'string'))
            fail('문서 텍스트 구조가 손상되었습니다.');
          chunks.push(e.children.join(''));
        } else if (is(e, ns, 'tab')) chunks.push('\t');
        else if (is(e, ns, 'br') || is(e, ns, 'cr')) chunks.push('\n');
      }
      const value = chunks.join('');
      if ((chars += value.length + 1) > 1_000_000) fail('문서 텍스트가 읽기 한도를 넘습니다.');
      lines.push(value);
    }
  return lines.join('\n').trim();
}
/** Main body/declared slides only; no OCR, media, notes, field evaluation or layout reconstruction. */
export function extractOfficeText(
  bytes: Buffer,
  kind: 'docx' | 'pptx'
): { text: string; warnings: string[] } {
  const files = parts(bytes),
    types = xml(files.get('[Content_Types].xml'));
  if (!is(types, CT, 'Types')) fail('문서 내용 형식을 확인해 주세요.');
  const overrides = new Map<string, string>();
  for (const e of children(types, CT, 'Override')) {
    const path = attr(e, 'PartName'),
      type = attr(e, 'ContentType');
    if (!path || !type || overrides.has(path)) fail('문서 내용 형식이 중복되거나 누락되었습니다.');
    overrides.set(path, type);
  }
  const main = kind === 'docx' ? 'word/document.xml' : 'ppt/presentation.xml',
    expected =
      kind === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
        : 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml';
  if (overrides.get('/' + main) !== expected)
    fail('확장자와 문서 본문 형식이 다르거나 지원하지 않는 문서입니다.');
  const roots = [...relationships(files.get('_rels/.rels')).values()].filter(
    e => attr(e, 'Type') === R + '/officeDocument'
  );
  if (roots.length !== 1 || internal(roots[0], main.replace(/\./g, '\\.')) !== main)
    fail('문서의 주 본문 관계를 확인해 주세요.');
  const root = xml(files.get(main));
  if (kind === 'docx') {
    if (!is(root, W, 'document')) fail('DOCX 본문 이름공간을 확인해 주세요.');
    const bodies = children(root, W, 'body');
    if (bodies.length !== 1) fail('DOCX 주 본문을 확인해 주세요.');
    for (const e of all(bodies[0])) {
      if (
        e.ns === 'http://schemas.openxmlformats.org/markup-compatibility/2006' &&
        e.local === 'AlternateContent'
      )
        fail('대체 본문이 있는 문서는 일반 텍스트로 바꾼 뒤 가져와 주세요.');
      if (
        e.ns === W &&
        [
          'ins',
          'del',
          'moveFrom',
          'moveTo',
          'altChunk',
          'fldSimple',
          'fldChar',
          'instrText',
          'vanish',
        ].includes(e.local)
      )
        fail('변경 추적·동적 필드·삽입 본문은 확정된 텍스트로 바꾼 뒤 가져와 주세요.');
    }
    return {
      text: paragraphs(bodies[0], W),
      warnings: [
        'DOCX 주 본문의 텍스트 사본입니다. 표의 문단은 XML 순서로 읽지만 셀 배치·그림·머리글·각주·외부 링크·레이아웃과 스캔 OCR은 가져오지 않습니다. 원문과 대조한 뒤 선택해 저장하세요.',
      ],
    };
  }
  if (!is(root, P, 'presentation')) fail('PPTX 본문 이름공간을 확인해 주세요.');
  const lists = children(root, P, 'sldIdLst');
  if (lists.length !== 1) fail('PPTX 슬라이드 순서 목록이 없습니다.');
  const ids = children(lists[0], P, 'sldId'),
    rels = relationships(files.get('ppt/_rels/presentation.xml.rels')),
    seen = new Set<string>(),
    targets = new Set<string>(),
    texts: string[] = [];
  let total = 0;
  if (!ids.length || ids.length > 200) fail('PPTX 슬라이드 수가 읽기 한도를 벗어납니다.');
  for (const id of ids) {
    const key = attr(id, 'id', R),
      rel = key ? rels.get(key) : undefined;
    if (!key || seen.has(key) || !rel || attr(rel, 'Type') !== R + '/slide')
      fail('PPTX 슬라이드 관계가 중복되거나 누락되었습니다.');
    seen.add(key);
    const path = 'ppt/' + internal(rel, 'slides/[^/]+\\.xml');
    if (
      targets.has(path) ||
      overrides.get('/' + path) !==
        'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'
    )
      fail('PPTX 슬라이드 형식이 잘못되었습니다.');
    targets.add(path);
    const slide = xml(files.get(path));
    if (!is(slide, P, 'sld')) fail('PPTX 슬라이드 본문을 확인해 주세요.');
    const bodies = children(slide, P, 'cSld');
    if (bodies.length !== 1) fail('PPTX 슬라이드의 주 본문이 없습니다.');
    for (const e of all(bodies[0]))
      if (
        e.ns === 'http://schemas.openxmlformats.org/markup-compatibility/2006' &&
        e.local === 'AlternateContent'
      )
        fail('대체 본문이 있는 슬라이드는 일반 텍스트로 바꾼 뒤 가져와 주세요.');
    const value = paragraphs(bodies[0], A);
    if ((total += value.length + 2) > 1_000_000) fail('문서 텍스트가 읽기 한도를 넘습니다.');
    texts.push(value);
  }
  return {
    text: texts.join('\n\n').trim(),
    warnings: [
      'PPTX에 선언된 슬라이드 순서의 텍스트 사본입니다. 그림·차트·발표자 노트·애니메이션·외부 링크·레이아웃과 OCR은 가져오지 않습니다. 문단 순서는 화면의 시각적 읽기 순서와 다를 수 있습니다.',
    ],
  };
}
