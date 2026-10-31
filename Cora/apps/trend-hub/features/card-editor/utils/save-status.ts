// D59 저장 상태 줄: 서버가 돌려준 저장본(시각·판)만 '저장됨'으로 적고, 고친 곳은 '저장 안 됨(변경 n곳)'으로 센다.
import type { Draft } from './model';

/** 저장본과 지금 편집본에서 바뀐 곳 수: 카드마다 1곳, 캡션·디자인·그 밖의 항목마다 1곳. */
export function changedParts(saved: Draft, cur: Draft) {
  let n = 0;
  const len = Math.max(saved.slides.length, cur.slides.length);
  for (let i = 0; i < len; i++)
    if (JSON.stringify(saved.slides[i] ?? null) !== JSON.stringify(cur.slides[i] ?? null)) n++;
  const keys = new Set([...Object.keys(saved), ...Object.keys(cur)].filter(k => k !== 'slides'));
  for (const k of keys)
    if (
      JSON.stringify((saved as unknown as Record<string, unknown>)[k] ?? null) !==
      JSON.stringify((cur as unknown as Record<string, unknown>)[k] ?? null)
    )
      n++;
  return n;
}
const hhmm = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(11, 16);
export function saveStatus(
  cur: Draft,
  savedJson: string,
  project: { version: number; updatedAt: string } | null
): { saved: boolean; text: string } {
  if (!project) return { saved: false, text: '저장 안 됨(새 작업)' };
  if (!savedJson)
    return { saved: false, text: `저장 안 됨(복구한 내용 · 저장본 v${project.version})` };
  if (JSON.stringify(cur) === savedJson)
    return { saved: true, text: `저장됨 ${hhmm(project.updatedAt)} · v${project.version}` };
  let n = 1;
  try {
    n = Math.max(1, changedParts(JSON.parse(savedJson) as Draft, cur));
  } catch {
    /* 저장본을 읽지 못하면 1곳으로 적는다 */
  }
  return { saved: false, text: `저장 안 됨(변경 ${n}곳)` };
}
