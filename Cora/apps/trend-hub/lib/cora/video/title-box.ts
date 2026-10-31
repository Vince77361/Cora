// D146 숏츠 첫 5초 제목 상자: 문구는 그 구간 자막 원문의 한 문장만 쓴다(글자 단위로 같아야 통과 = 사실 대조).
export const TITLE_BOX_SECONDS = 5;
/** 자막 원문을 문장으로 나눈다(4~40자만 제목 후보). */
export function subtitleSentences(subs: { text: string }[]) {
  const out: string[] = [];
  for (const x of subs)
    for (const p of x.text.split(/(?<=[.!?。！？])\s+|\n+/)) {
      const t = p.trim();
      if (Array.from(t).length >= 4 && Array.from(t).length <= 40 && !out.includes(t)) out.push(t);
    }
  return out;
}
/** 요청 문구가 있으면 자막 한 문장과 같아야 하고, 없으면 강조어가 든 첫 문장(없으면 첫 문장)을 고른다. */
export function titleBoxText(subs: { text: string }[], requested?: string, keyword?: string) {
  const sentences = subtitleSentences(subs);
  if (requested !== undefined && requested.trim()) {
    const t = requested.trim();
    if (!sentences.includes(t))
      throw new Error('제목 상자 문구는 이 구간 자막 원문의 한 문장과 글자까지 같아야 합니다.');
    return t;
  }
  return (keyword ? sentences.find(x => x.includes(keyword)) : undefined) ?? sentences[0] ?? null;
}
