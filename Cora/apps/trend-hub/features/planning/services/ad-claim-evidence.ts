import type { AdConcept, AdStrategyBrief } from './ad-creative';

/** Narrow checks for new AI output only. Exact expressions are evidence references,
 * not verification of truth, context, all languages or every testimonial form. */
const amountPatterns = [
  /(?<![\d,.])(?:[$€£₩]|USD|KRW|EUR|GBP)\s*[-+]?\d[\d,]*(?:\.\d+)?\s*(?:(?:천만|백만|억|만|천)\s*)?/giu,
  /(?<![\d,.])[-+]?\d[\d,]*(?:\.\d+)?\s*(?:(?:천만|백만|억|만|천)\s*)?(?:원|달러|유로|엔|USD|KRW|EUR|GBP)/giu,
];
const testimonialPattern =
  /(?:고객|구매자|수강생|이용자|사용자)(?:의)?\s*(?:후기|리뷰|평가|추천)\s*[:：]\s*(?:"[^"]{1,1000}"|“[^”]{1,1000}”|「[^」]{1,1000}」|'[^']{1,1000}')/gu;
const normalize = (value: string) => value.replace(/\s/g, '').toLowerCase();
const expressions = (text: string, patterns: RegExp[]) =>
  patterns.flatMap(pattern => Array.from(text.matchAll(pattern), match => normalize(match[0])));

/** Goals, brand rules, source titles and account captions cannot ground factual claims. */
export function assertAdClaimEvidence(
  concepts: AdConcept[],
  facts: string,
  selected?: AdStrategyBrief
) {
  const sources = [facts, ...(selected?.knowledge.filter(k => k.enabled).map(k => k.text) ?? [])];
  const prices = new Set(sources.flatMap(text => expressions(text, amountPatterns)));
  const testimonials = new Set(sources.flatMap(text => expressions(text, [testimonialPattern])));
  for (const c of concepts) {
    const fields = [c.name, c.hook, c.caption, ...c.slides.flatMap(s => [s.headline, s.body])];
    for (const text of fields) {
      if (
        expressions(text, amountPatterns).some(value => !prices.has(value)) ||
        expressions(text, [testimonialPattern]).some(value => !testimonials.has(value))
      ) {
        throw new Error(
          '광고안의 금액·후기 인용을 확인된 원문에서 찾을 수 없습니다. 원문을 확인하고 직접 다시 요청해 주세요. 자동 수정·재호출하지 않습니다.'
        );
      }
    }
  }
}
