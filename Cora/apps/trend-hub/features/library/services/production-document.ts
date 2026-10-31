import { createHash } from 'node:crypto';
import type { CoraStore } from '@/lib/db/store';
import { zip } from '@/features/card-editor/server';

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const id = (v: unknown) => {
  if (typeof v !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v)) throw new Error('INVALID_EXPORT');
  return v;
};
function text(v: unknown, max: number) {
  if (typeof v !== 'string' || v.length > max) throw new Error('DOCUMENT_INVALID');
  for (const c of v) {
    const n = c.codePointAt(0)!;
    if (!(
      n === 9 ||
      n === 10 ||
      n === 13 ||
      (n >= 32 && n <= 0xd7ff) ||
      (n >= 0xe000 && n <= 0xfffd) ||
      (n >= 0x10000 && n <= 0x10ffff)
    ))
      throw new Error('DOCUMENT_INVALID');
  }
  return v;
}
/** A text projection only. The hash also binds the complete stored project, without exposing its private fields. */
export function productionDocumentSource(
  s: CoraStore,
  actor: string,
  clientValue: unknown,
  projectValue: unknown,
  version: unknown
) {
  const clientId = id(clientValue),
    projectId = id(projectValue);
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1)
    throw new Error('INVALID_EXPORT');
  return s.withClientAccess(actor, clientId, owner => {
    const p = s.get(owner, projectId);
    if (!p || p.clientId !== clientId) throw new Error('NOT_FOUND');
    if (p.version !== version) throw new Error('CONFLICT');
    if (!Array.isArray(p.slides) || p.slides.length < 2 || p.slides.length > 12)
      throw new Error('DOCUMENT_INVALID');
    const ids = new Set<string>();
    const slides = p.slides.map(slide => {
      if (!slide || typeof slide !== 'object') throw new Error('DOCUMENT_INVALID');
      const cardId = text(slide.id, 80);
      if (!cardId || ids.has(cardId)) throw new Error('DOCUMENT_INVALID');
      ids.add(cardId);
      const layerIds = new Set<string>();
      if (slide.layers !== undefined && (!Array.isArray(slide.layers) || slide.layers.length > 12))
        throw new Error('DOCUMENT_INVALID');
      const textLayers = (slide.layers ?? [])
        .map(layer => {
          if (
            !layer ||
            !['text', 'image', 'logo', 'shape'].includes(layer.type) ||
            typeof layer.id !== 'string' ||
            !layer.id ||
            layer.id.length > 80 ||
            layerIds.has(layer.id) ||
            !Number.isInteger(layer.z) ||
            layer.z < 0 ||
            layer.z > 999 ||
            (layer.hidden !== undefined && typeof layer.hidden !== 'boolean') ||
            (layer.opacity !== undefined &&
              (typeof layer.opacity !== 'number' ||
                !Number.isFinite(layer.opacity) ||
                layer.opacity < 0 ||
                layer.opacity > 1))
          )
            throw new Error('DOCUMENT_INVALID');
          layerIds.add(layer.id);
          return layer.type === 'text' && !layer.hidden && layer.opacity !== 0
            ? { id: text(layer.id, 80), text: text(layer.text, 300), z: layer.z }
            : null;
        })
        .filter((layer): layer is { id: string; text: string; z: number } => layer !== null)
        .sort((a, b) => a.z - b.z)
        .map(({ id, text }) => ({ id, text }));
      return {
        cardId,
        headline: text(slide.headline, 80),
        body: text(slide.body, 500),
        textLayers,
        ...(slide.subtitle === undefined ? {} : { subtitle: text(slide.subtitle, 200) }),
      };
    });
    const data = {
      format: 'cora-saved-document-source-v1' as const,
      clientId,
      projectId,
      projectVersion: version,
      slides,
      caption: text(p.caption, 5000),
    };
    return { ...data, snapshotHash: sha(JSON.stringify({ data, stored: p })) };
  });
}
type Source = ReturnType<typeof productionDocumentSource>;
const escape = (v: string) =>
  v
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('\r', '&#13;');
/** WordprocessingML runs keep spaces, tabs and explicit line breaks as editable text. No media, macros or external relationships. */
function paragraph(value: string, bold = false) {
  const content = value
    .split(/(\n|\t)/)
    .map(v =>
      v === '\n'
        ? '<w:br/>'
        : v === '\t'
          ? '<w:tab/>'
          : `<w:t xml:space="preserve">${escape(v)}</w:t>`
    )
    .join('');
  return `<w:p><w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}${content}</w:r></w:p>`;
}
export function savedDocumentPackage(source: Source) {
  const paragraphs = [
    paragraph(`Cora 저장 문안 · v${source.projectVersion}`, true),
    paragraph(
      '편집 가능한 텍스트 문서입니다. 카드 디자인·사진·음원·숨긴 요소·검토 메모는 포함하지 않습니다.'
    ),
  ];
  for (const [i, slide] of source.slides.entries()) {
    paragraphs.push(
      paragraph(`카드 ${i + 1}`, true),
      paragraph('제목', true),
      paragraph(slide.headline),
      paragraph('본문', true),
      paragraph(slide.body)
    );
    for (const [j, layer] of slide.textLayers.entries())
      paragraphs.push(paragraph(`추가 글자 ${j + 1}`, true), paragraph(layer.text));
    if (slide.subtitle !== undefined)
      paragraphs.push(paragraph('장면 자막', true), paragraph(slide.subtitle));
  }
  paragraphs.push(paragraph('캡션', true), paragraph(source.caption));
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const entries = [
    {
      name: '[Content_Types].xml',
      text:
        xml +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      text:
        xml +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    {
      name: 'word/document.xml',
      text:
        xml +
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        paragraphs.join('') +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>',
    },
  ];
  const bytes = zip(entries.map(e => ({ name: e.name, bytes: new TextEncoder().encode(e.text) })));
  if (bytes.length > 1_000_000) throw new Error('EXPORT_TOO_LARGE');
  return {
    bytes,
    sha256: sha(bytes),
    cardCount: source.slides.length,
    filename: `cora-${source.projectId}-v${source.projectVersion}.docx`,
  };
}
export function savedDocumentInput(s: CoraStore, actor: string, b: Record<string, unknown>) {
  if (
    Object.keys(b).some(
      k =>
        ![
          'action',
          'confirm',
          'actorId',
          'clientId',
          'projectId',
          'version',
          'snapshotHash',
        ].includes(k)
    ) ||
    b.action !== 'export-saved-document' ||
    b.confirm !== true ||
    typeof b.snapshotHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.snapshotHash)
  )
    throw new Error('INVALID_DOCUMENT_REQUEST');
  if (b.actorId !== actor) throw new Error('ACTOR_CHANGED');
  const source = productionDocumentSource(s, actor, b.clientId, b.projectId, b.version);
  if (source.snapshotHash !== b.snapshotHash) throw new Error('CONFLICT');
  return source;
}
export function assertSavedDocumentCurrent(
  s: CoraStore,
  actor: string,
  source: Source,
  currentActor: () => string | undefined
) {
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  if (
    productionDocumentSource(s, actor, source.clientId, source.projectId, source.projectVersion)
      .snapshotHash !== source.snapshotHash
  )
    throw new Error('CONFLICT');
}
