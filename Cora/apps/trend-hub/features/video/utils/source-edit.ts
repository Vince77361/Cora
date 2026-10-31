// 긴 영상 자르기 편집(교수님 10/26): 올린 영상 하나를 통째로 한 장면에 깔아 시작한다. 그 뒤 나누기·앞뒤 자르기·지우기로 편집한다.
// 롱폼이라 길이 제한이 없고(원본 최대 4시간), 디자인은 '영상만'(브랜드·그늘 없이), 장면 사이는 바로 넘어간다.
import { validateVideoDoc, type Caption, type VideoDoc } from './scene-doc';

export interface SourceInfo {
  id: string;
  duration: number;
  width: number;
  height: number;
  srt?: { start: number; end: number; text: string }[] | null;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 화면 비율: 가로 영상은 16:9, 세로는 9:16, 그 사이는 1:1. */
export function ratioFor(width: number, height: number): VideoDoc['ratio'] {
  if (!width || !height) return '16:9';
  const r = width / height;
  return r >= 1.2 ? '16:9' : r <= 0.8 ? '9:16' : '1:1';
}
/** 원본 영상 하나로 편집 문서를 만든다. 원본에 자막(SRT)이 있으면 그대로 자막으로 쓴다. */
export function videoDocFromSource(
  src: SourceInfo,
  o: { brand: string; accent: string }
): VideoDoc {
  const seconds = r2(Math.max(1, src.duration));
  const captions: Caption[] = (src.srt ?? [])
    .filter(c => c.start < seconds && c.end > c.start && c.text.trim())
    .map(c => ({
      start: r2(Math.max(0, c.start)),
      end: r2(Math.min(seconds, c.end)),
      text: c.text.trim().slice(0, 200),
    }))
    .filter((c, k, a) => c.end > c.start && (k === 0 || c.start >= a[k - 1].end));
  return validateVideoDoc({
    ratio: ratioFor(src.width, src.height),
    font: 'pretendard',
    brand: o.brand.slice(0, 60) || '내 영상',
    accent: o.accent,
    captionStyle: 'basic',
    transition: 'cut',
    look: 'plain',
    scenes: [
      {
        id: 'clip-1',
        headline: '',
        body: '',
        captions,
        narration: '',
        motion: 'none',
        seconds,
        video: { source: src.id, start: 0, end: seconds },
      },
    ],
  });
}
