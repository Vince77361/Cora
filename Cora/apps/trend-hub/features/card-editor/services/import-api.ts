import { ApiError } from '@/lib/http/errors';
import {
  YouTubeAdapter,
  decodePdfBase64,
  draftFromText,
  extractPdfText,
  parseYouTubeId,
  youtubeMaterial,
  youtubeNote,
} from '@/features/brands/server';
import { blankBrief, ideasFor, validateDraft } from '../utils/model';
import type { Brief } from '../utils/model';
import { Limiter } from '@/lib/http/apikeys';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Body = Record<string, any>;
const limiter = new Limiter(10, 60_000);

const text = (x: unknown, max: number, fallback = '') =>
  typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : fallback;
const briefOf = (b: Body, brand: string, sourceUrl = ''): Brief => ({
  ...blankBrief,
  brand: text(b.brand, 80, brand),
  audience: text(b.audience, 160),
  goal: text(b.goal, 200, blankBrief.goal),
  sourceUrl,
});

/** PDF·유튜브 자료에서 카드 초안을 만든다. 사람당 1분에 10번까지. */
export async function importMaterial(userId: string, b: Body) {
  if (!limiter.hit(userId).allowed)
    throw new ApiError('RATE_LIMITED', '요청이 너무 많습니다. 잠시 뒤 다시 시도해 주세요.', 429);
  if (b.action === 'pdf') {
    const buf = decodePdfBase64(b.file);
    const ex = extractPdfText(buf);
    const brand = text(b.brand, 80, text(b.filename, 60).replace(/\.pdf$/i, '') || 'PDF 자료');
    const brief = briefOf(b, brand);
    const r = draftFromText(brief, ideasFor({ ...brief, brand })[1].title, ex.text);
    const draft = validateDraft(r.draft);
    return {
      draft,
      pages: ex.pages,
      chars: r.chars,
      usedChars: r.usedChars,
      paragraphs: r.paragraphs.length,
      totalParagraphs: r.total,
      truncated: r.truncated,
      note: r.truncated
        ? `본문이 ${r.total}개 문단이라 앞의 ${r.paragraphs.length}개 문단만 카드에 담았습니다.`
        : '',
    };
  }
  if (b.action === 'youtube') {
    const id = parseYouTubeId(String(b.url ?? ''));
    const v = await new YouTubeAdapter(process.env.YOUTUBE_API_KEY ?? '').video(id);
    const m = youtubeMaterial(v, typeof b.transcript === 'string' ? b.transcript : '');
    let draft = null;
    if (m.enough) {
      const brand = text(b.brand, 80, v.channel || v.title.slice(0, 80));
      const brief = briefOf(b, brand, v.url);
      draft = validateDraft(
        draftFromText(brief, ideasFor({ ...brief, brand })[1].title, m.text).draft
      );
    }
    return {
      video: v,
      material: m.text,
      hasTranscript: m.hasTranscript,
      draft,
      note: youtubeNote(m),
    };
  }
  throw new Error('지원하지 않는 가져오기 작업입니다.');
}
