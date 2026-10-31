/** Constraints already promised by the selected-plan prompt. They are not a semantic quality score. */
export const selectedCopyContract = {
  version: 1,
  headlineMax: 30,
  firstBodyMax: 80,
  bodyMax: 150,
  captionMax: 500,
  repeatedCard: false,
} as const;

const normalize = (text: string) =>
  text
    .normalize('NFC')
    .toLocaleLowerCase('ko-KR')
    .replace(/[\p{P}\p{Z}\s]+/gu, '');
const message = (slide: { headline: string; body: string }) =>
  JSON.stringify([normalize(slide.headline), normalize(slide.body)]);

export function validateSelectedCopy(value: unknown): void {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('AI_OUTPUT_FORMAT');
  const v = value as Record<string, unknown>;
  if (
    !Array.isArray(v.slides) ||
    !v.slides.length ||
    typeof v.caption !== 'string' ||
    v.caption.length > selectedCopyContract.captionMax
  )
    throw new Error('AI_OUTPUT_FORMAT');
  const seen = new Set<string>();
  for (let index = 0; index < v.slides.length; index++) {
    const slide = v.slides[index];
    if (
      !slide ||
      typeof slide !== 'object' ||
      Array.isArray(slide) ||
      typeof slide.headline !== 'string' ||
      typeof slide.body !== 'string' ||
      slide.headline.length > selectedCopyContract.headlineMax ||
      slide.body.length >
        (index === 0 ? selectedCopyContract.firstBodyMax : selectedCopyContract.bodyMax)
    )
      throw new Error('AI_OUTPUT_FORMAT');
    // Preserve the answer byte-for-byte. NFC/case/punctuation/space equivalence is only used to detect duplicates.
    const key = message(slide);
    if (!normalize(slide.headline) || seen.has(key)) throw new Error('AI_OUTPUT_FORMAT');
    seen.add(key);
  }
}

/** Check only the AI-requested fields. Existing human edits in other fields remain intact. */
export function validateSelectedRevision(
  value: { slides: { headline: string; body: string }[]; caption: string },
  target: 'headline' | 'first' | 'body' | 'caption'
): void {
  if (target === 'caption') {
    if (value.caption.length > selectedCopyContract.captionMax) throw new Error('AI_OUTPUT_FORMAT');
    return;
  }
  const changed = target === 'body' ? value.slides.slice(1).map((_, i) => i + 1) : [0];
  for (const i of changed) {
    const slide = value.slides[i];
    if (
      !slide ||
      (target !== 'body' && !normalize(slide.headline)) ||
      (target !== 'body' && slide.headline.length > selectedCopyContract.headlineMax) ||
      (target === 'first' && slide.body.length > selectedCopyContract.firstBodyMax) ||
      (target === 'body' && slide.body.length > selectedCopyContract.bodyMax)
    )
      throw new Error('AI_OUTPUT_FORMAT');
    // Untouched historical duplicates are allowed; a changed card must not duplicate another card.
    if (value.slides.some((other, j) => j !== i && message(other) === message(slide)))
      throw new Error('AI_OUTPUT_FORMAT');
  }
}
