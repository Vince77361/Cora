// 롱폼 챕터 목록(잘 된 영상의 특징 L3): 유튜브 설명란에 붙여 넣는 "0:00 제목" 줄. 유튜브는 0:00에서 시작하고
// 3개 이상·챕터마다 10초 이상일 때만 챕터를 보여 준다(YouTube 고객센터 9884579). 장면의 chapter 제목으로 만든다.
import type { VideoDoc } from './scene-doc';

export interface Chapter {
  start: number;
  title: string;
}
export const CHAPTER_MIN = 3,
  CHAPTER_MIN_SECONDS = 10;
/** 0:00, 1:05, 1:02:03 */
export const clock = (sec: number) => {
  const t = Math.floor(sec),
    h = Math.floor(t / 3600),
    m = Math.floor((t % 3600) / 60),
    s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};

/** 챕터 목록. seconds는 렌더된 장면 길이(있으면 그걸 쓴다, 낭독 장면은 렌더 뒤 길이가 정확하다). 챕터가 있는데 첫 장면에 없으면 0:00 '들어가며'를 붙인다. */
export function chapters(
  doc: Pick<VideoDoc, 'scenes'>,
  seconds?: number[]
): { list: Chapter[]; total: number } {
  let t = 0;
  const list: Chapter[] = [];
  doc.scenes.forEach((s, i) => {
    const title = s.chapter?.trim();
    if (title) list.push({ start: t, title });
    t += seconds?.[i] ?? s.seconds;
  });
  if (list.length && list[0].start > 0) list.unshift({ start: 0, title: '들어가며' });
  return { list, total: t };
}
/** 유튜브가 챕터로 보여 주지 않을 이유(없으면 null). */
export function chapterProblem(list: Chapter[], total: number): string | null {
  if (list.length < CHAPTER_MIN)
    return `챕터가 ${list.length}개예요. 유튜브는 챕터가 ${CHAPTER_MIN}개 이상일 때만 보여 줘요.`;
  for (const [k, c] of list.entries()) {
    const end = list[k + 1]?.start ?? total;
    if (end - c.start < CHAPTER_MIN_SECONDS)
      return `"${c.title}" 챕터가 ${Math.round(end - c.start)}초예요. 챕터마다 ${CHAPTER_MIN_SECONDS}초 이상이어야 해요.`;
  }
  return null;
}
/** 유튜브 설명란에 붙여 넣는 글. */
export const chapterText = (list: Chapter[]) =>
  list.map(c => `${clock(c.start)} ${c.title}`).join('\n');
