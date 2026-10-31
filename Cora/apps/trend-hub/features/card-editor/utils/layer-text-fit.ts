import { wrap } from '@/features/card-editor/services/artwork';
import { validateLayers, type Layer, type Slide } from './model';

/** Uses the renderer's wrap and baseline spacing, not measured font/glyph bounds. */
export function layerTextLayout(layer: Layer) {
  const valid = validateLayers([layer])[0];
  if (valid.type !== 'text') throw new Error('텍스트 요소를 선택해 주세요.');
  const size = valid.fontSize!;
  const rows = wrap(valid.text!, valid.w / size);
  const baselineExtent = valid.text ? size + (rows.length - 1) * size * 1.3 : 0;
  return {
    rows,
    lineCount: rows.length,
    baselineExtent,
    boxHeight: valid.h,
    fits: baselineExtent <= valid.h,
  };
}

/** Explicit immutable edit: shrink only; preserve copy, position, styling and other layers. */
export function fitLayerText(slide: Slide, id: string): Slide {
  const layer = slide.layers?.find(l => l.id === id);
  if (!layer) throw new Error('요소를 찾을 수 없습니다.');
  if (layer.locked) throw new Error('잠긴 요소입니다. 잠금을 풀고 수정해 주세요.');
  const layout = layerTextLayout(layer);
  if (layout.fits) return slide;
  const originalSize = layer.fontSize!;
  for (let size = Math.max(8, originalSize - 1); ; size = Math.max(8, size - 1)) {
    if (layerTextLayout({ ...layer, fontSize: size }).fits) {
      const layers = slide.layers!.map(l => (l.id === id ? { ...l, fontSize: size } : l));
      validateLayers(layers);
      return { ...slide, layers };
    }
    if (size === 8) break;
  }
  throw new Error(
    '최소 글자 크기로도 상자에 맞지 않습니다. 상자 높이·너비를 늘리거나 문구를 직접 줄여 주세요.'
  );
}
