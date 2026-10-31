import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { validateDraft, type Project } from '@/features/card-editor/server';
import { zip } from '@/features/card-editor/server';
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const enc = new TextEncoder();
const identifier = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v)) throw new Error('INVALID_EXPORT');
  return v;
};
function imageBytes(src: string) {
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!match) throw new Error('EXPORT_IMAGE_INVALID');
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.toString('base64') !== match[2])
    throw new Error('EXPORT_IMAGE_INVALID');
  const mime = match[1],
    valid =
      mime === 'png'
        ? bytes.length >= 24 &&
          bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
          bytes.subarray(12, 16).toString() === 'IHDR'
        : mime === 'jpeg'
          ? bytes.length >= 4 &&
            bytes[0] === 255 &&
            bytes[1] === 216 &&
            bytes[bytes.length - 2] === 255 &&
            bytes[bytes.length - 1] === 217
          : bytes.length >= 12 &&
            bytes.subarray(0, 4).toString() === 'RIFF' &&
            bytes.subarray(8, 12).toString() === 'WEBP' &&
            bytes.readUInt32LE(4) + 8 === bytes.length;
  if (!valid) throw new Error('EXPORT_IMAGE_INVALID');
  return { bytes, mime: 'image/' + mime, ext: mime === 'jpeg' ? 'jpg' : mime };
}
/** Saved embedded bytes only. This does not recover the original uploaded file or fetch external assets. */
export function productionImageAssets(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  projectId: unknown,
  expectedVersion: unknown,
  pack = false
) {
  const client = identifier(clientId),
    project = identifier(projectId);
  if (!Number.isSafeInteger(expectedVersion) || Number(expectedVersion) < 1)
    throw new Error('INVALID_EXPORT');
  const expected = Number(expectedVersion);
  return s.withClientAccess(actor, client, owner => {
    const p = s.get(owner, project);
    if (!p || p.clientId !== client) throw new Error('NOT_FOUND');
    if (p.version !== expected) throw new Error('CONFLICT');
    return projectImageAssets(p, client, expected, pack);
  });
}

function projectImageAssets(p: Project, client: string, expected: number, pack: boolean) {
  const project = p.id;
  const draft = validateDraft(p),
    assets: {
      name: string;
      mime: string;
      bytes: number;
      sha256: string;
      references: {
        slideId: string;
        slideIndex: number;
        slot: 'photo' | 'image' | 'logo';
        layerId?: string;
        hidden: boolean;
      }[];
    }[] = [],
    entries: { name: string; bytes: Uint8Array }[] = [],
    known = new Map<string, number>();
  function add(src: string, ref: (typeof assets)[number]['references'][number]) {
    const image = imageBytes(src),
      hash = sha(image.bytes),
      key = image.mime + ':' + hash,
      prior = known.get(key);
    if (prior !== undefined) {
      assets[prior].references.push(ref);
      return;
    }
    if (
      assets.length >= 200 ||
      entries.reduce((n, e) => n + e.bytes.length, 0) + image.bytes.length > 20_000_000
    )
      throw new Error('EXPORT_TOO_LARGE');
    const name = 'images/image-' + String(assets.length + 1).padStart(3, '0') + '.' + image.ext;
    known.set(key, assets.length);
    assets.push({
      name,
      mime: image.mime,
      bytes: image.bytes.length,
      sha256: hash,
      references: [ref],
    });
    entries.push({ name, bytes: image.bytes });
  }
  draft.slides.forEach((slide, i) => {
    if (slide.image)
      add(slide.image, { slideId: slide.id, slideIndex: i + 1, slot: 'photo', hidden: false });
    for (const layer of slide.layers ?? [])
      if ((layer.type === 'image' || layer.type === 'logo') && layer.src)
        add(layer.src, {
          slideId: slide.id,
          slideIndex: i + 1,
          slot: layer.type,
          layerId: layer.id,
          hidden: layer.hidden === true,
        });
  });
  const data = {
    format: 'cora-saved-image-assets-v1' as const,
    clientId: client,
    projectId: project,
    projectVersion: expected,
    assets,
    policy: {
      originalUploadRecovered: false,
      rendered: false,
      publishing: false,
      hosted: false,
      includesHiddenLayers: true,
      imageDecodeQualityVerified: false,
    },
  };
  const snapshotHash = sha(enc.encode(JSON.stringify(data))),
    source = { ...data, snapshotHash };
  if (!pack) return { source };
  if (!assets.length) throw new Error('EXPORT_IMAGES_EMPTY');
  entries.push(
    { name: 'manifest.json', bytes: enc.encode(JSON.stringify(source, null, 2)) },
    {
      name: 'README.txt',
      bytes: enc.encode(
        '현재 저장 버전 안에 포함된 사진·이미지·로고의 바이트입니다. 업로드 이전 원본 파일을 복구한 것이 아닙니다.\n같은 바이트는 한 파일과 여러 참조로 기록하며 숨긴 레이어도 포함됩니다. 외부 주소를 가져오거나 이미지 변환을 하지 않습니다.\n이미지 헤더·바이트 hash 검사는 전체 디코딩·사진 품질·저작권·게시 승인이 아닙니다. 문안·자료 원문·이메일·프로젝트 JSON은 추가하지 않습니다.\n이미 받은 파일은 권한 철회로 회수되지 않습니다. 전달 직전 현재 버전/hash/로그인 범위를 다시 확인하세요.\n'
      ),
    }
  );
  const bytes = zip(entries);
  if (bytes.length > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
  return { source, bytes, filename: `cora-${project}-v${expected}-images.zip` };
}

/** Current embedded image metadata for a bounded page of one authorized brand's stored contents.
 * Registration order is stable across edits; each page is a fresh snapshot, not a frozen export. */
export function brandImageAssets(
  s: CoraStore,
  actor: string,
  clientId: unknown,
  options: { cursor?: unknown; search?: unknown } = {}
) {
  const client = identifier(clientId);
  if (
    options.search !== undefined &&
    (typeof options.search !== 'string' || options.search.length > 80)
  )
    throw new Error('INVALID_EXPORT');
  const search = typeof options.search === 'string' ? options.search.trim() : '';
  let cursor: string | undefined;
  if (options.cursor !== undefined) {
    if (
      typeof options.cursor !== 'string' ||
      options.cursor.length > 512 ||
      !/^[A-Za-z0-9_-]+$/.test(options.cursor)
    )
      throw new Error('INVALID_EXPORT');
    try {
      const token = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8'));
      if (token.clientId !== client || token.search !== search) throw new Error('INVALID_EXPORT');
      cursor = identifier(token.id);
    } catch {
      throw new Error('INVALID_EXPORT');
    }
  }
  return s.withClientAccess(actor, client, owner => {
    const db = s.module('saved-image-library-reader', db => db);
    // Do not parse other clients' bodies. Invalid JSON cannot establish a client identity.
    const scope =
      "deleted_at IS NULL AND user_id=? AND CASE WHEN json_valid(body) THEN json_extract(body,'$.clientId') END=? AND instr(lower(CASE WHEN json_valid(body) THEN coalesce(json_extract(body,'$.idea'),'') ELSE '' END),lower(?))>0";
    const args = [owner, client, search],
      total = Number(
        (
          db.prepare('SELECT count(*) AS n FROM projects WHERE ' + scope).get(...args) as {
            n: number;
          }
        ).n
      );
    let before: number | undefined;
    if (cursor) {
      const anchor = db
        .prepare('SELECT rowid AS n FROM projects WHERE id=? AND ' + scope)
        .get(cursor, ...args) as { n: number } | undefined;
      if (!anchor) throw new Error('CONFLICT');
      before = Number(anchor.n);
    }
    const rows = db
      .prepare(
        "SELECT id,version,updated,CASE WHEN json_valid(body) THEN json_extract(body,'$.idea') END AS title FROM projects WHERE " +
          scope +
          (before === undefined ? '' : ' AND rowid<?') +
          ' ORDER BY rowid DESC LIMIT 11'
      )
      .all(...args, ...(before === undefined ? [] : [before])) as {
      id: string;
      version: number;
      updated: string;
      title: unknown;
    }[];
    const page = rows.slice(0, 10),
      items = page.map(row => {
        const item = {
          projectId: row.id,
          projectVersion: Number(row.version),
          title: typeof row.title === 'string' ? row.title.slice(0, 200) : '',
          updatedAt: row.updated,
        };
        const p = s.get(owner, row.id);
        if (!p || p.clientId !== client || p.version !== item.projectVersion)
          throw new Error('CONFLICT');
        try {
          validateDraft(p);
        } catch {
          return {
            ...item,
            status: 'unavailable' as const,
            reason: 'invalid_saved_images' as const,
          };
        }
        try {
          if (!Number.isSafeInteger(item.projectVersion) || item.projectVersion < 1)
            throw new Error('INVALID_EXPORT');
          const source = projectImageAssets(p, client, item.projectVersion, false).source;
          return {
            ...item,
            status: source.assets.length ? ('available' as const) : ('empty' as const),
            assetCount: source.assets.length,
            referenceCount: source.assets.reduce((n, a) => n + a.references.length, 0),
            bytes: source.assets.reduce((n, a) => n + a.bytes, 0),
            snapshotHash: source.snapshotHash,
          };
        } catch (e) {
          const code = e instanceof Error ? e.message : '';
          if (!['EXPORT_TOO_LARGE', 'EXPORT_IMAGE_INVALID', 'INVALID_EXPORT'].includes(code))
            throw e;
          return {
            ...item,
            status: 'unavailable' as const,
            reason:
              code === 'EXPORT_TOO_LARGE'
                ? ('too_large' as const)
                : ('invalid_saved_images' as const),
          };
        }
      });
    return {
      format: 'cora-brand-saved-images-v1' as const,
      clientId: client,
      total,
      items,
      nextCursor:
        rows.length > 10
          ? Buffer.from(
              JSON.stringify({ clientId: client, search, id: page[page.length - 1].id })
            ).toString('base64url')
          : null,
      search,
      policy: {
        originalUploadRecovered: false,
        imageDecodeQualityVerified: false,
        includesEmptyContents: true,
        unscopedCorruptRowsIncluded: false,
        frozenSnapshot: false,
        pageSize: 10,
        order: 'registration_desc' as const,
      },
    };
  });
}
