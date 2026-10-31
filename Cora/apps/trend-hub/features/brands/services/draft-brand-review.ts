import { prohibitedExpressions, type BrandRules } from '@/lib/brand/brand-rules';
import type { Draft } from '@/features/card-editor';
/** Literal rule matches in stored copy, including hidden text. No fact or pixel verification. */
export function draftProhibitedExpressions(
  rules: BrandRules,
  draft: Pick<Draft, 'caption' | 'slides'>
) {
  const fields = [
    { label: '캡션', text: draft.caption },
    ...draft.slides.flatMap((slide, index) => [
      { label: index + 1 + '장 제목', text: slide.headline },
      { label: index + 1 + '장 본문', text: slide.body },
      ...(slide.subtitle === undefined
        ? []
        : [{ label: index + 1 + '장 자막', text: slide.subtitle }]),
      ...(slide.layers ?? [])
        .filter(layer => layer.type === 'text')
        .map((layer, layerIndex) => ({
          label: index + 1 + '장 텍스트 요소 ' + (layerIndex + 1) + (layer.hidden ? ' (숨김)' : ''),
          text: layer.text ?? '',
        })),
    ]),
  ];
  return fields
    .map(field => ({ label: field.label, expressions: prohibitedExpressions(rules, field.text) }))
    .filter(row => row.expressions.length > 0);
}
