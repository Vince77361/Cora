import { artwork } from '@/features/card-editor/services/artwork';
import {
  defaultDesign,
  importDraft,
  validateLayers,
  cardHeight,
  type Design,
  type Draft,
  type Layer,
} from './model';

export type CardRatio = Design['ratio'];
export const ratioHeight = (ratio: CardRatio) => cardHeight(ratio);
/** Declared rectangle after rotation around the element centre; not measured glyph ink. */
export function ratioLayerBounds(l: Layer) {
  const a = ((l.rotation ?? 0) * Math.PI) / 180,
    c = Math.abs(Math.cos(a)),
    s = Math.abs(Math.sin(a));
  const width = l.w * c + l.h * s,
    height = l.w * s + l.h * c;
  return { x: l.x + l.w / 2 - width / 2, y: l.y + l.h / 2 - height / 2, width, height };
}
function reflow(l: Layer, from: number, to: number): Layer {
  if (l.hidden) return { ...l };
  const bounds = ratioLayerBounds(l);
  if (l.locked) {
    if (
      bounds.x < -0.001 ||
      bounds.y < -0.001 ||
      bounds.x + bounds.width > 1080.001 ||
      bounds.y + bounds.height > to + 0.001
    )
      throw new Error(
        '잠긴 요소가 새 비율 밖에 있습니다. 원본에서 잠금을 풀고 다시 시도해 주세요.'
      );
    return { ...l };
  }
  const scale = Math.min(1, to / from, 1080 / bounds.width, to / bounds.height);
  if (l.type === 'text' && (l.fontSize ?? 48) * scale < 8)
    throw new Error('새 비율에서 최소 글자 크기 8을 지킬 수 없습니다. 요소를 먼저 조정해 주세요.');
  const w = l.w * scale,
    h = l.h * scale,
    halfW = (bounds.width * scale) / 2,
    halfH = (bounds.height * scale) / 2;
  const cx = Math.min(1080 - halfW, Math.max(halfW, 540 + (l.x + l.w / 2 - 540) * scale));
  const cy = Math.min(to - halfH, Math.max(halfH, ((l.y + l.h / 2) * to) / from));
  return {
    ...l,
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
    ...(l.type === 'text' ? { fontSize: (l.fontSize ?? 48) * scale } : {}),
    ...(l.type === 'shape' ? { radius: (l.radius ?? 0) * scale } : {}),
  };
}
/** An unsaved copy uses existing import/copy provenance rules; the source is never mutated or saved. */
export function copyDraftForRatio(source: Draft, target: CardRatio): Draft {
  if (!['1:1', '4:5', '9:16'].includes(target)) throw new Error('카드 비율을 확인해 주세요.');
  const fromRatio = source.design?.ratio ?? defaultDesign.ratio;
  if (fromRatio === target) throw new Error('원본과 다른 비율을 선택해 주세요.');
  const from = ratioHeight(fromRatio),
    to = ratioHeight(target);
  const copied = {
    ...importDraft(source),
    ...(source.clientId ? { clientId: source.clientId } : {}),
    ...(source.adBriefReference
      ? { adBriefReference: { ...source.adBriefReference }, brandRules: source.brandRules }
      : {}),
    design: { ...defaultDesign, ...source.design, ratio: target },
  };
  copied.slides = copied.slides.map(sl => ({
    ...sl,
    ...(sl.layers ? { layers: validateLayers(sl.layers.map(l => reflow(l, from, to))) } : {}),
  }));
  if (copied.slides.some((sl, i) => artwork(sl, copied, i).overflow))
    throw new Error(
      '새 비율에서 기본 본문이 넘칩니다. 문구·사진 설정을 조정한 뒤 다시 시도해 주세요.'
    );
  return copied;
}
