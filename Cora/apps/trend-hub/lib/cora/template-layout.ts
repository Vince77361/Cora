import { defaultDesign, validateStyle } from './model';
import type { Design, Draft, SlideStyle } from './model';
import { CARD_RATIOS, CARD_FONTS, isCardTemplate } from './model';

/** A captured template's stored design and card settings. Custom layers and text are outside these rules. */
export interface TemplateLayout {
  templateId: string;
  version: number;
  clientId: string | null;
  mode: 'strict' | 'flexible';
  design: Design;
  styles: SlideStyle[];
}
export interface TemplateLayoutChange {
  path: string;
  before: string | number | null;
  after: string | number | null;
}
const error = () => new Error('템플릿 레이아웃 기준을 확인해 주세요.');
function designOf(value: unknown): Design {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error();
  const v = value as Design;
  if (
    !Object.hasOwn(CARD_RATIOS, v.ratio) ||
    !isCardTemplate(v.template) ||
    !CARD_FONTS.some(f => f.id === v.font) ||
    ![0.85, 1, 1.15].includes(v.textScale)
  )
    throw error();
  return { ratio: v.ratio, template: v.template, font: v.font, textScale: v.textScale };
}
function layoutStyle(value: unknown): SlideStyle {
  const { emphasis: ignored, ...style } = validateStyle(value);
  void ignored;
  return style;
}
export function validateTemplateLayout(value: unknown, clientId?: string): TemplateLayout {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw error();
  const v = value as TemplateLayout;
  if (
    Object.keys(v).sort().join(',') !== 'clientId,design,mode,styles,templateId,version' ||
    typeof v.templateId !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v.templateId) ||
    !Number.isSafeInteger(v.version) ||
    v.version < 1 ||
    v.clientId !== (clientId ?? null) ||
    !['strict', 'flexible'].includes(v.mode) ||
    !Array.isArray(v.styles) ||
    v.styles.length > 12
  )
    throw error();
  return {
    templateId: v.templateId,
    version: v.version,
    clientId: v.clientId,
    mode: v.mode,
    design: designOf(v.design),
    styles: v.styles.map(layoutStyle),
  };
}
export function captureTemplateLayout(
  t: { id: string; version: number; design: Design; styles: SlideStyle[] },
  mode: unknown,
  clientId?: string
): TemplateLayout {
  return validateTemplateLayout(
    {
      templateId: t.id,
      version: t.version,
      clientId: clientId ?? null,
      mode,
      design: t.design,
      styles: t.styles,
    },
    clientId
  );
}
/** Explicit release or a different client copy is allowed; a remaining strict reference forbids only its captured fields. */
export function templateLayoutChanges(
  draft: Pick<Draft, 'design' | 'slides'>,
  ref: TemplateLayout
): TemplateLayoutChange[] {
  const out: TemplateLayoutChange[] = [];
  const compare = (path: string, before: unknown, after: unknown) => {
    if (before !== after)
      out.push({
        path,
        before: before == null ? null : (before as string | number),
        after: after == null ? null : (after as string | number),
      });
  };
  const design = designOf({ ...defaultDesign, ...draft.design });
  for (const key of ['ratio', 'template', 'font', 'textScale'] as const)
    compare('design.' + key, ref.design[key], design[key]);
  draft.slides.forEach((slide, i) => {
    const expected = ref.styles.length ? ref.styles[Math.min(i, ref.styles.length - 1)] : {},
      actual = layoutStyle(slide.style ?? {});
    for (const key of [
      'align',
      'letterSpacing',
      'lineHeight',
      'imageFit',
      'imagePosition',
      'imageBrightness',
    ] as const)
      compare('slides[' + i + '].style.' + key, expected[key], actual[key]);
  });
  return out;
}
export function checkedTemplateLayout(
  value: unknown,
  draft: Pick<Draft, 'design' | 'slides' | 'clientId'>
): TemplateLayout {
  const ref = validateTemplateLayout(value, draft.clientId);
  if (ref.mode === 'strict' && templateLayoutChanges(draft, ref).length)
    throw new Error(
      '고정 템플릿의 디자인·카드 설정이 바뀌었습니다. 원래 설정으로 돌리거나 유연 모드를 명시 선택해 주세요.'
    );
  return ref;
}
/** Equality ignores the person's selected mode, so an existing historical snapshot may be retained or explicitly released. */
export function sameTemplateLayoutSource(a: TemplateLayout, b: TemplateLayout): boolean {
  const scope = a.clientId ?? undefined;
  return (
    JSON.stringify({ ...validateTemplateLayout(a, scope), mode: 'strict' }) ===
    JSON.stringify({ ...validateTemplateLayout(b, scope), mode: 'strict' })
  );
}
