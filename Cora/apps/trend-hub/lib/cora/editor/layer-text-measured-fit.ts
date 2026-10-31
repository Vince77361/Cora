import { validateLayers, type Layer, type Slide } from '@/lib/cora/model';
import type { LayerTextMeasurement } from './layer-text-measure';

/** Explicit reduction only; the renderer and browser supply each candidate's actual bounds. */
export async function fitMeasuredLayerText(
  slide: Slide,
  id: string,
  measure: (candidate: Slide, layer: Layer) => Promise<LayerTextMeasurement | null>,
  current: () => boolean
): Promise<{ slide: Slide; measurement: LayerTextMeasurement } | null> {
  if (!current()) return null;
  validateLayers(slide.layers ?? []);
  const layer = slide.layers?.find(l => l.id === id);
  if (!layer || layer.type !== 'text') throw new Error('맞출 텍스트 요소를 선택하세요.');
  if (layer.locked) throw new Error('잠긴 텍스트는 크기를 바꿀 수 없습니다.');
  if (layer.hidden || (layer.opacity ?? 1) === 0 || !layer.text)
    throw new Error('화면에 보이는 문구를 선택하세요.');
  const initial = layer.fontSize ?? 48;
  for (let size = initial; ; size = Math.max(8, size - 1)) {
    if (!current()) return null;
    const candidate =
      size === initial
        ? slide
        : {
            ...slide,
            layers: slide.layers!.map(l => (l.id === id ? { ...l, fontSize: size } : l)),
          };
    const candidateLayer = candidate.layers!.find(l => l.id === id)!;
    let measurement: LayerTextMeasurement | null;
    try {
      measurement = await measure(candidate, candidateLayer);
    } catch (error) {
      if (!current()) return null;
      throw error;
    }
    if (!current() || !measurement) return null;
    if (!measurement.visible) throw new Error('보이는 글자 영역을 확인하지 못했습니다.');
    if (!measurement.boxOverflow) return { slide: candidate, measurement };
    if (size === 8) break;
  }
  throw new Error(
    '최소 글자 크기 8에서도 상자 안에 맞지 않습니다. 상자 크기나 위치를 직접 확인하세요.'
  );
}
