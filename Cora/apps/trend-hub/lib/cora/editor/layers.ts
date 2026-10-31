import {
  MAX_LAYERS,
  validateLayers,
  type CardFont,
  type Draft,
  type Layer,
  type LayerType,
  type Slide,
} from '../model';

/**
 * Immutable layer helpers. Every function returns a new Slide and never mutates its input.
 * Video elements are not handled here: they belong to the video batch (per-scene motion/clip settings).
 * Locked layers refuse edits and removal (unlock first); reordering, hiding and locking stay allowed.
 */
export type MoveDirection = 'up' | 'down' | 'top' | 'bottom';
export type LayerPatch = Partial<Omit<Layer, 'id' | 'type'>>;

export const layersOf = (slide: Slide): Layer[] => slide.layers ?? [];
/** Layers from back (first) to front (last). Ties keep array order. */
export const orderedLayers = (slide: Slide): Layer[] =>
  layersOf(slide)
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.z - b.l.z || a.i - b.i)
    .map(x => x.l);
const withLayers = (slide: Slide, layers: Layer[]): Slide => {
  if (!layers.length) {
    const { layers: _drop, ...rest } = slide;
    void _drop;
    return rest;
  }
  return { ...slide, layers };
};
/** Renumbers z as 0..n-1 in the current stacking order. */
const dense = (layers: Layer[]): Layer[] => {
  const order = orderedLayers({ layers } as Slide);
  return layers.map(l => ({ ...l, z: order.indexOf(l) }));
};
const find = (slide: Slide, id: string) => {
  const l = layersOf(slide).find(x => x.id === id);
  if (!l) throw new Error('요소를 찾을 수 없습니다.');
  return l;
};
const newId = () => globalThis.crypto.randomUUID();
const topZ = (slide: Slide) => layersOf(slide).reduce((m, l) => Math.max(m, l.z), -1) + 1;

const DEFAULTS: Record<LayerType, Omit<Layer, 'id' | 'z'>> = {
  text: {
    type: 'text',
    x: 140,
    y: 420,
    w: 800,
    h: 120,
    text: '새 텍스트',
    fontSize: 56,
    color: '#193b32',
    weight: 700,
    align: 'left',
  },
  shape: { type: 'shape', x: 140, y: 420, w: 400, h: 240, fill: '#eab895', radius: 24 },
  image: { type: 'image', x: 140, y: 420, w: 640, h: 400 },
  logo: { type: 'logo', x: 800, y: 60, w: 200, h: 120 },
};
/** Adds a layer on top. Image and logo layers need `init.src` (data:image png/jpeg/webp, at most 400KB). */
export function addLayer(slide: Slide, type: LayerType, init: LayerPatch = {}): Slide {
  if (!DEFAULTS[type]) throw new Error('지원하지 않는 요소 종류입니다.');
  if (layersOf(slide).length >= MAX_LAYERS)
    throw new Error(`요소는 ${MAX_LAYERS}개까지 추가할 수 있습니다.`);
  const layer = { ...DEFAULTS[type], ...init, id: newId(), z: topZ(slide) } as Layer;
  return withLayers(slide, dense(validateLayers([...layersOf(slide), layer])));
}
export function duplicateLayer(slide: Slide, id: string): Slide {
  const src = find(slide, id);
  if (layersOf(slide).length >= MAX_LAYERS)
    throw new Error(`요소는 ${MAX_LAYERS}개까지 추가할 수 있습니다.`);
  const { locked: _locked, ...rest } = src;
  void _locked; // a copy starts unlocked
  const copy: Layer = { ...rest, id: newId(), x: src.x + 40, y: src.y + 40, z: topZ(slide) };
  return withLayers(slide, dense(validateLayers([...layersOf(slide), copy])));
}
export function moveLayer(slide: Slide, id: string, dir: MoveDirection): Slide {
  find(slide, id);
  const order = orderedLayers(slide).map(l => l.id);
  const i = order.indexOf(id);
  const j =
    dir === 'up'
      ? Math.min(order.length - 1, i + 1)
      : dir === 'down'
        ? Math.max(0, i - 1)
        : dir === 'top'
          ? order.length - 1
          : 0;
  order.splice(i, 1);
  order.splice(j, 0, id);
  return withLayers(
    slide,
    layersOf(slide).map(l => ({ ...l, z: order.indexOf(l.id) }))
  );
}
export function updateLayer(slide: Slide, id: string, patch: LayerPatch): Slide {
  const cur = find(slide, id);
  const keys = Object.keys(patch);
  if (cur.locked && !keys.every(k => k === 'locked' || k === 'hidden'))
    throw new Error('잠긴 요소입니다. 잠금을 풀고 수정해 주세요.');
  const next = { ...cur, ...patch, id: cur.id, type: cur.type } as Layer;
  for (const k of Object.keys(next) as (keyof Layer)[]) if (next[k] === undefined) delete next[k];
  const layers = layersOf(slide).map(l => (l.id === id ? next : l));
  return withLayers(slide, dense(validateLayers(layers)));
}
export function removeLayer(slide: Slide, id: string): Slide {
  const cur = find(slide, id);
  if (cur.locked) throw new Error('잠긴 요소입니다. 잠금을 풀고 삭제해 주세요.');
  return withLayers(slide, dense(layersOf(slide).filter(l => l.id !== id)));
}
export const toggleHidden = (slide: Slide, id: string): Slide =>
  updateLayer(slide, id, { hidden: !find(slide, id).hidden });
export const toggleLocked = (slide: Slide, id: string): Slide =>
  updateLayer(slide, id, { locked: !find(slide, id).locked });

/** F029: two or more layers share a group id and then move together. */
export function groupLayers(slide: Slide, ids: string[]): Slide {
  const unique = [...new Set(ids)];
  if (unique.length < 2) throw new Error('묶으려면 요소를 두 개 이상 골라 주세요.');
  unique.forEach(id => find(slide, id));
  const groupId = newId().slice(0, 36);
  return withLayers(
    slide,
    validateLayers(layersOf(slide).map(l => (unique.includes(l.id) ? { ...l, groupId } : l)))
  );
}
export function ungroupLayers(slide: Slide, id: string): Slide {
  const g = find(slide, id).groupId;
  if (!g) return slide;
  return withLayers(
    slide,
    layersOf(slide).map(l => {
      if (l.groupId !== g) return l;
      const { groupId: _g, ...rest } = l;
      void _g;
      return rest;
    })
  );
}
/** Moves a layer (and its whole group) by dx, dy on the canvas. Locked layers in the group stay put. */
export function moveLayerBy(slide: Slide, id: string, dx: number, dy: number): Slide {
  const cur = find(slide, id);
  if (cur.locked) throw new Error('잠긴 요소입니다. 잠금을 풀고 옮겨 주세요.');
  const r = (n: number) => Math.round(n * 100) / 100;
  return withLayers(
    slide,
    validateLayers(
      layersOf(slide).map(l =>
        (l.id === id || (cur.groupId && l.groupId === cur.groupId)) && !l.locked
          ? { ...l, x: r(l.x + dx), y: r(l.y + dy) }
          : l
      )
    )
  );
}
/** Drag in the layer list: puts the layer at stacking position `to` (0 = back). */
export function reorderLayer(slide: Slide, id: string, to: number): Slide {
  find(slide, id);
  const order = orderedLayers(slide).map(l => l.id);
  const i = order.indexOf(id);
  order.splice(i, 1);
  order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
  return withLayers(
    slide,
    layersOf(slide).map(l => ({ ...l, z: order.indexOf(l.id) }))
  );
}
/** D120: a font for this card only, or for every card (which clears per-card choices). */
export function applyCardFont(
  d: Draft,
  font: CardFont,
  where: { card: number } | { all: true }
): Draft {
  if ('all' in where)
    return {
      ...d,
      design: {
        ...(d.design ?? { ratio: '4:5', template: 'editorial', font: 'sans', textScale: 1 }),
        font,
      },
      slides: d.slides.map(s => {
        if (!s.style?.font) return s;
        const { font: _f, ...style } = s.style;
        void _f;
        return Object.keys(style).length
          ? { ...s, style }
          : (({ style: _s, ...rest }) => {
              void _s;
              return rest;
            })(s);
      }),
    };
  if (!d.slides[where.card]) throw new Error('글꼴을 바꿀 카드를 골라 주세요.');
  return {
    ...d,
    slides: d.slides.map((s, i) => (i === where.card ? { ...s, style: { ...s.style, font } } : s)),
  };
}
