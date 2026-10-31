import type { Layer } from '../model';

export interface TextBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BaseCardRegion {
  kind: 'photo' | 'text';
  bounds: TextBounds;
}
export function transformedTextBounds(
  b: TextBounds,
  m: { a: number; b: number; c: number; d: number; e: number; f: number }
): TextBounds {
  const points = [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x, b.y + b.height],
    [b.x + b.width, b.y + b.height],
  ].map(([x, y]) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f }));
  const x = Math.min(...points.map(p => p.x)),
    y = Math.min(...points.map(p => p.y));
  return {
    x,
    y,
    width: Math.max(...points.map(p => p.x)) - x,
    height: Math.max(...points.map(p => p.y)) - y,
  };
}
export function rotatedBounds(b: TextBounds, l: Layer): TextBounds {
  const rad = ((l.rotation ?? 0) * Math.PI) / 180,
    cos = Math.cos(rad),
    sin = Math.sin(rad),
    cx = l.x + l.w / 2,
    cy = l.y + l.h / 2;
  const pts = [
    [b.x, b.y],
    [b.x + b.width, b.y],
    [b.x, b.y + b.height],
    [b.x + b.width, b.y + b.height],
  ].map(([x, y]) => ({
    x: cx + (x - cx) * cos - (y - cy) * sin,
    y: cy + (x - cx) * sin + (y - cy) * cos,
  }));
  const x = Math.min(...pts.map(p => p.x)),
    y = Math.min(...pts.map(p => p.y));
  return {
    x,
    y,
    width: Math.max(...pts.map(p => p.x)) - x,
    height: Math.max(...pts.map(p => p.y)) - y,
  };
}
const outside = (b: TextBounds, c: TextBounds) =>
  b.x < c.x - 0.01 ||
  b.y < c.y - 0.01 ||
  b.x + b.width > c.x + c.width + 0.01 ||
  b.y + b.height > c.y + c.height + 0.01;
const overlaps = (a: TextBounds, b: TextBounds) =>
  a.width > 0 &&
  a.height > 0 &&
  b.width > 0 &&
  b.height > 0 &&
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;
export function analyseLayerTextBounds(
  layer: Layer,
  bounds: TextBounds,
  canvas: TextBounds,
  layers: Layer[],
  renderedBounds?: TextBounds,
  baseRegions: BaseCardRegion[] = []
) {
  if (
    layer.type !== 'text' ||
    [bounds.x, bounds.y, bounds.width, bounds.height, canvas.width, canvas.height].some(
      n => !Number.isFinite(n)
    ) ||
    bounds.width < 0 ||
    bounds.height < 0
  )
    throw new Error('글자 영역을 확인하지 못했습니다.');
  const visible = !layer.hidden && (layer.opacity ?? 1) > 0 && !!layer.text;
  const rotated = renderedBounds ?? rotatedBounds(bounds, layer);
  const baseOverlapCounts = { photo: 0, text: 0 };
  if (visible)
    for (const r of baseRegions) {
      if (
        Object.values(r.bounds).some(n => !Number.isFinite(n)) ||
        r.bounds.width < 0 ||
        r.bounds.height < 0
      )
        throw new Error('기본 카드 영역을 확인하지 못했습니다.');
      if (overlaps(rotated, r.bounds)) baseOverlapCounts[r.kind]++;
    }
  return {
    bounds,
    rotated,
    visible,
    boxOverflow:
      visible && outside(bounds, { x: layer.x, y: layer.y, width: layer.w, height: layer.h }),
    canvasOverflow: visible && outside(rotated, canvas),
    overlapIds: visible
      ? layers
          .filter(
            l =>
              l.id !== layer.id &&
              !l.hidden &&
              (l.opacity ?? 1) > 0 &&
              overlaps(rotated, rotatedBounds({ x: l.x, y: l.y, width: l.w, height: l.h }, l))
          )
          .map(l => l.id)
      : [],
    baseOverlapCounts,
  };
}
export type LayerTextMeasurement = ReturnType<typeof analyseLayerTextBounds>;

/** Measures only the generated SVG text, without fetching embedded or external images. */
export async function measureLayerText(
  svg: string,
  layer: Layer,
  layers: Layer[],
  signal: AbortSignal,
  current: () => boolean
): Promise<LayerTextMeasurement | null> {
  if (signal.aborted || !current()) return null;
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg')
    throw new Error('현재 미리보기의 글자 영역을 읽지 못했습니다.');
  // Keep only the base photo's declared rectangle; never import its bytes/href.
  for (const img of Array.from(parsed.querySelectorAll('image'))) {
    if (img.closest('[data-layer-id],defs')) continue;
    const rect = parsed.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const key of ['x', 'y', 'width', 'height']) {
      const value = Number(img.getAttribute(key));
      if (
        !img.hasAttribute(key) ||
        !Number.isFinite(value) ||
        ((key === 'width' || key === 'height') && value <= 0)
      )
        throw new Error('기본 사진 상자를 확인하지 못했습니다.');
      rect.setAttribute(key, String(value));
    }
    rect.setAttribute('data-cora-base-photo', '');
    img.replaceWith(rect);
  }
  parsed.querySelectorAll('image,script,foreignObject,style').forEach(n => n.remove());
  for (const e of Array.from(parsed.querySelectorAll('*')))
    for (const a of Array.from(e.attributes))
      if (/^on/i.test(a.name) || /href$/i.test(a.name)) e.removeAttribute(a.name);
  const root = document.importNode(parsed.documentElement, true) as unknown as SVGSVGElement;
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none;contain:layout style paint';
  host.append(root);
  let stop: () => void = () => {};
  const cancelled = new Promise<null>(resolve => {
    stop = () => resolve(null);
    signal.addEventListener('abort', stop, { once: true });
  });
  try {
    document.body.append(host);
    const ready = await Promise.race([document.fonts.ready.then(() => true), cancelled]);
    if (!ready || signal.aborted || !current()) return null;
    const group = Array.from(root.querySelectorAll<SVGGElement>('[data-layer-id]')).find(
      g => g.getAttribute('data-layer-id') === layer.id
    );
    if (!group) {
      if (layer.hidden)
        return analyseLayerTextBounds(
          layer,
          { x: layer.x, y: layer.y, width: 0, height: 0 },
          { x: 0, y: 0, width: root.viewBox.baseVal.width, height: root.viewBox.baseVal.height },
          layers
        );
      throw new Error('현재 미리보기에서 선택한 글자를 찾지 못했습니다.');
    }
    const b = group.getBBox();
    const baseRegions: BaseCardRegion[] = [];
    const rootMatrix = root.getCTM();
    if (!rootMatrix) throw new Error('카드 좌표를 확인하지 못했습니다.');
    for (const node of Array.from(
      root.querySelectorAll<SVGGraphicsElement>('text,[data-cora-base-photo]')
    )) {
      if (node.closest('[data-layer-id],defs')) continue;
      const local = node.getBBox(),
        ctm = node.getCTM();
      if (!ctm) throw new Error('기본 카드 좌표를 확인하지 못했습니다.');
      baseRegions.push({
        kind: node.hasAttribute('data-cora-base-photo') ? 'photo' : 'text',
        bounds: transformedTextBounds(local, rootMatrix.inverse().multiply(ctm)),
      });
    }
    if (signal.aborted || !current()) return null;
    const bounds = { x: b.x, y: b.y, width: b.width, height: b.height },
      matrix = group.transform.baseVal.consolidate()?.matrix;
    return analyseLayerTextBounds(
      layer,
      bounds,
      { x: 0, y: 0, width: root.viewBox.baseVal.width, height: root.viewBox.baseVal.height },
      layers,
      matrix ? transformedTextBounds(bounds, matrix) : bounds,
      baseRegions
    );
  } finally {
    signal.removeEventListener('abort', stop);
    host.remove();
  }
}
