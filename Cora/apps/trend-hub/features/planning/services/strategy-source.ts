import type { CoraStore } from '@/lib/db/store';
import { strategyModule } from './strategy';
import { webUrl } from './strategy-model';
import { fetchPublic } from '@/features/brands/server';
import { extractPdfText } from '@/features/brands/server';
import { extractOfficeText } from '@/features/brands/server';
export type ImportedMaterial = {
  title: string;
  text: string;
  url: string;
  origin: {
    kind: 'url' | 'text_file' | 'pdf' | 'docx' | 'pptx';
    name: string;
    importedAt: string;
    truncated: boolean;
  };
  warnings: string[];
  totalChars: number;
};
/** Fetch/parse is a preview only. Nothing is accepted as a brand fact before human source saving. */
export async function previewStrategySource(
  s: CoraStore,
  actor: string,
  client: string,
  input: Record<string, unknown>,
  fetcher = fetchPublic
): Promise<ImportedMaterial> {
  const m = strategyModule(s);
  const before = s.withClientAccess(actor, client, owner => {
    if (owner !== actor) throw new Error('소유자만 자료를 가져올 수 있습니다.');
    if (m.profile(owner, client).version !== input.version) throw new Error('CONFLICT');
    return {
      owner,
      version: m.profile(owner, client).version,
      brandVersion: s.clients.get(owner, client)!.version,
    };
  });
  let title = '',
    text = '',
    url = '',
    name = '',
    kind: ImportedMaterial['origin']['kind'],
    truncated = false;
  const warnings: string[] = [];
  if (input.url !== undefined) {
    url = webUrl(input.url, true);
    const v = await fetcher(url);
    title = v.title;
    text = v.text;
    url = webUrl(v.url, true);
    kind = 'url';
    truncated = !!v.truncated;
    warnings.push(
      '공개 웹 본문을 추출한 사본입니다. 접근 제한/동적 페이지의 전체 내용을 보장하지 않습니다.'
    );
  } else {
    if (
      typeof input.name !== 'string' ||
      !input.name.trim() ||
      input.name.length > 160 ||
      typeof input.base64 !== 'string' ||
      input.base64.length > 2_800_000 ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(input.base64)
    )
      throw new Error('지원하는 자료 파일과 크기를 확인해 주세요.');
    name = input.name.trim();
    const buf = Buffer.from(input.base64, 'base64');
    if (!buf.length || buf.length > 2_000_000 || buf.toString('base64') !== input.base64)
      throw new Error('파일은2MB 이내의 올바른 데이터여야 합니다.');
    title = name;
    if (/\.pdf$/i.test(name)) {
      if (buf.subarray(0, 5).toString() !== '%PDF-') throw new Error('PDF 형식이 아닙니다.');
      const result = extractPdfText(buf);
      text = result.text;
      kind = 'pdf';
      if (result.unreadableFonts)
        warnings.push('일부 PDF 글꼴을 읽지 못했습니다. 원본과 대조해 주세요.');
      warnings.push('PDF 텍스트만 읽었습니다. 스캔 이미지·표·페이지 배치·OCR은 포함하지 않습니다.');
    } else if (/\.(docx|pptx)$/i.test(name)) {
      kind = /\.docx$/i.test(name) ? 'docx' : 'pptx';
      const result = extractOfficeText(buf, kind);
      text = result.text;
      warnings.push(...result.warnings);
    } else if (/\.(txt|md)$/i.test(name)) {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, '');
      if (text.includes('\0')) throw new Error('텍스트 파일의 인코딩을 확인해 주세요.');
      kind = 'text_file';
    } else
      throw new Error(
        '현재 TXT·MD·텍스트 PDF·DOCX·PPTX만 읽습니다. 옛 DOC·PPT는 지원하지 않습니다. 다른 형식은 원문을 직접 붙여 넣어 주세요.'
      );
  }
  if (text.trim().length < 10) throw new Error('추출한 텍스트가 부족합니다.');
  const totalChars = text.length;
  truncated = truncated || text.length > 6000;
  if (truncated)
    warnings.push('자료함 한도에 맞춰 앞6000자까지 가져왔습니다. 발췌 범위를 검토하세요.');
  return s.withClientAccess(actor, client, owner => {
    if (
      owner !== before.owner ||
      m.profile(owner, client).version !== before.version ||
      s.clients.get(owner, client)?.version !== before.brandVersion
    )
      throw new Error('STALE_CONTEXT');
    return {
      title: title.trim().slice(0, 160),
      text: text.trim().slice(0, 6000),
      url,
      origin: { kind, name, importedAt: new Date().toISOString(), truncated },
      warnings,
      totalChars,
    };
  });
}
