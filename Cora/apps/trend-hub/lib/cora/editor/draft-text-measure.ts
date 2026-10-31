import type { Draft, Layer, Slide } from '../model';
import { orderedLayers } from './layers';
import { measureLayerText, type LayerTextMeasurement } from './layer-text-measure';

export interface DraftTextRow {
  layerId: string;
  layerIndex: number;
  locked: boolean;
  visible: boolean;
  measurement: LayerTextMeasurement | null;
}
export interface DraftTextInspection {
  scope: 'custom-text-svg-bounds';
  cards: { index: number; slideId: string; texts: DraftTextRow[] }[];
}
type RenderSlide = (slide: Slide, draft: Draft, index: number) => string;
type Measurer = typeof measureLayerText;

/** Explicit local inspection. The caller's generation must also invalidate an edit followed by undo.
 * Reuses the existing SVG text measurer; does not save, fit, fetch images or certify glyph quality.
 */
export async function measureDraftText(
  draft: Draft,
  renderSlide: RenderSlide,
  signal: AbortSignal,
  current: () => boolean,
  measure: Measurer = measureLayerText
): Promise<DraftTextInspection | null> {
  if (signal.aborted || !current()) return null;
  const source = JSON.stringify(draft),
    captured: Draft = JSON.parse(source);
  const live = () =>
    !signal.aborted &&
    current() &&
    JSON.stringify(draft) === source &&
    JSON.stringify(captured) === source;
  const cards: DraftTextInspection['cards'] = [];
  try {
    for (const [index, slide] of captured.slides.entries()) {
      if (!live()) return null;
      const layers = orderedLayers(slide);
      // Empty text contributes no visible declared box to another text's overlap warning.
      const targets = layers.filter(
        l => !l.hidden && (l.opacity ?? 1) > 0 && (l.type !== 'text' || !!l.text)
      );
      const texts: DraftTextRow[] = [];
      let svg: string | undefined;
      for (const [position, layer] of layers.entries()) {
        if (layer.type !== 'text') continue;
        if (!live()) return null;
        const visible = !layer.hidden && (layer.opacity ?? 1) > 0 && !!layer.text;
        let measurement: LayerTextMeasurement | null = null;
        if (visible) {
          if (svg === undefined) svg = renderSlide(slide, captured, index);
          if (!live()) return null;
          measurement = await measure(svg, layer, targets, signal, live);
          if (!live() || !measurement) return null;
        }
        texts.push({
          layerId: layer.id,
          layerIndex: position + 1,
          locked: !!layer.locked,
          visible,
          measurement,
        });
      }
      if (!live()) return null;
      cards.push({ index, slideId: slide.id, texts });
    }
    return live() ? { scope: 'custom-text-svg-bounds', cards } : null;
  } catch (error) {
    if (!live()) return null;
    throw error;
  }
}
