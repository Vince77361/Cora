import { defaultDesign, validateLayers, type Draft, type Layer } from '../model';
import { rotatedBounds, type TextBounds } from './layer-text-measure';
import { cardHeight } from '../model';

const visible = (l: Layer) => !l.hidden && (l.opacity ?? 1) > 0 && (l.type !== 'text' || !!l.text);
const box = (l: Layer) => rotatedBounds({ x: l.x, y: l.y, width: l.w, height: l.h }, l);
const overlaps = (a: TextBounds, b: TextBounds) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** Declared, rotated custom-layer rectangles only. Does not decode images or measure basic card text. */
export function inspectLogoLayout(draft: Pick<Draft, 'design' | 'slides'>) {
  const ratio = draft.design?.ratio ?? defaultDesign.ratio;
  if (
    !['1:1', '4:5', '9:16'].includes(ratio) ||
    !Array.isArray(draft.slides) ||
    draft.slides.length < 2 ||
    draft.slides.length > 12
  )
    throw new Error('로고 배치를 확인할 저장 설정이 필요합니다.');
  const canvas = { x: 0, y: 0, width: 1080, height: cardHeight(ratio) },
    ids = new Set<string>();
  const cards = draft.slides.map((s, index) => {
    if (!s || typeof s.id !== 'string' || !s.id || ids.has(s.id))
      throw new Error('카드 번호를 확인해 주세요.');
    ids.add(s.id);
    const layers = validateLayers(s.layers ?? []);
    const logos = layers
      .filter(l => l.type === 'logo')
      .map(l => {
        const bounds = box(l),
          shown = visible(l);
        return {
          layerId: l.id,
          visible: shown,
          locked: l.locked ?? false,
          bounds,
          canvasOverflow:
            shown &&
            (bounds.x < -0.01 ||
              bounds.y < -0.01 ||
              bounds.x + bounds.width > canvas.width + 0.01 ||
              bounds.y + bounds.height > canvas.height + 0.01),
          overlapIds: shown
            ? layers
                .filter(
                  other => other.id !== l.id && visible(other) && overlaps(bounds, box(other))
                )
                .map(other => other.id)
            : [],
        };
      });
    return { slideId: s.id, index, logos };
  });
  return {
    format: 'cora-logo-layout-v1' as const,
    scope: 'declared-custom-layer-rectangles' as const,
    ratio,
    canvas,
    cards,
  };
}
