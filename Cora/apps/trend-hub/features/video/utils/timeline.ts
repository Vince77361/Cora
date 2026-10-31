// 타임라인 편집 계산(브라우저용): 장면 길이·순서, 자막 옮기기·늘이기. 결과는 늘 validateVideoDoc을 통과하는 문서다.
import { validateVisual, type SceneVisual } from './visual';
import {
  SCENE_MIN_SECONDS,
  MAX_SCENE_LAYERS,
  MAX_LEAD,
  MAX_HOLD,
  docLimits,
  type VideoDoc,
  type VideoScene,
  type Caption,
  type SceneLayer,
  type TextLayer,
  type ImageLayer,
} from './scene-doc';

/** 타임라인 끌기는 0.1초 단위로 붙는다. 자막은 최소 0.2초. */
export const SNAP = 0.1,
  MIN_CAPTION = 0.2;
const r2 = (n: number) => Math.round(n * 100) / 100;
export const snap = (n: number, step = SNAP) => r2(Math.round(n / step) * step);
const withScene = (doc: VideoDoc, i: number, scene: VideoScene): VideoDoc => ({
  ...doc,
  scenes: doc.scenes.map((s, k) => (k === i ? scene : s)),
});
/** 정보 전달 판의 화면 요소를 바꾸거나(null이면) 지운다. 규칙에 맞지 않으면 알기 쉬운 오류. */
export function setVisual(doc: VideoDoc, i: number, v: SceneVisual | null): VideoDoc {
  const s = doc.scenes[i];
  if (!s) throw new Error('장면 번호를 확인해 주세요.');
  if (v === null) {
    const next = { ...s };
    delete next.visual;
    return withScene(doc, i, next);
  }
  return withScene(doc, i, { ...s, visual: validateVisual(v, `${i + 1}번 장면`) });
}

/** 낭독이 있는 장면은 렌더할 때 음성 길이로 길이·자막 시간을 다시 정하므로 손으로 바꾸지 못한다. */
export const timingLocked = (s: Pick<VideoScene, 'narration'>) => !!s.narration.trim();

/** 장면 끝이 바뀔 때 요소 시간 맞추기: 끝까지 가던 요소(위 고정 제목 등)는 새 끝까지, 넘치는 것은 잘라 낸다. */
function fitLayers(s: VideoScene, oldEnd: number, newEnd: number): VideoScene {
  if (!s.layers) return s;
  const layers = s.layers
    .filter(l => l.start < newEnd - 0.1)
    .map(l => (Math.abs(l.end - oldEnd) < 0.06 || l.end > newEnd ? { ...l, end: newEnd } : l));
  const next: VideoScene = { ...s, layers };
  if (!layers.length) delete next.layers;
  return next;
}
/**
 * 낭독 장면 끝 여유: 음성 부분(장면 길이 − 지금 끝 여유)은 그대로 두고, 말이 끝난 뒤 머무는 시간만 0~10초로 바꾼다.
 * 음성보다 짧게는 못 줄인다(렌더가 음성 길이로 정하므로).
 */
export function holdScene(doc: VideoDoc, i: number, seconds: number): VideoDoc {
  const s = doc.scenes[i],
    base = r2(s.seconds - (s.hold ?? 0)),
    hold = r2(
      Math.min(MAX_HOLD, docLimits(doc).sceneSeconds - base, Math.max(0, snap(seconds) - base))
    );
  const next = { ...fitLayers(s, s.seconds, r2(base + hold)), seconds: r2(base + hold) };
  if (hold > 0) next.hold = hold;
  else delete next.hold;
  return withScene(doc, i, next);
}
/** 낭독 장면 말 시작: 장면이 시작한 뒤 말을 시작하는 시각(0~3초). 자막도 같이 움직이고 장면 길이도 그만큼 바뀐다. */
export function leadScene(doc: VideoDoc, i: number, lead: number): VideoDoc {
  const s = doc.scenes[i],
    old = s.lead ?? 0,
    want = r2(Math.min(MAX_LEAD, Math.max(0, snap(lead)))),
    delta = r2(Math.min(want - old, docLimits(doc).sceneSeconds - s.seconds));
  if (!delta) return doc;
  const seconds = r2(s.seconds + delta),
    captions = s.captions
      .map(c => ({
        ...c,
        start: r2(Math.max(0, c.start + delta)),
        end: r2(Math.min(seconds, c.end + delta)),
      }))
      .filter(c => c.end > c.start);
  const next = { ...fitLayers(s, s.seconds, seconds), seconds, captions },
    nl = r2(old + delta);
  if (nl > 0) next.lead = nl;
  else delete next.lead;
  return withScene(doc, i, next);
}
/** 영상 장면 앞부분 자르기: 클립 시작을 sec초(장면 시간) 뒤로 옮긴다. 낭독 장면이 아니면 장면도 그만큼 짧아진다. */
export function trimVideoStart(doc: VideoDoc, i: number, sec: number): VideoDoc {
  const s = doc.scenes[i];
  if (!s.video) return doc;
  const speed = s.video.speed ?? 1;
  const start = r2(Math.min(s.video.end - 0.5, Math.max(0, s.video.start + snap(sec) * speed))),
    used = r2((start - s.video.start) / speed);
  if (!used) return doc;
  const moved = withScene(doc, i, { ...s, video: { ...s.video, start } });
  return timingLocked(s) ? moved : resizeScene(moved, i, s.seconds - used).doc;
}

/**
 * 장면 길이 바꾸기(1~30초). 새 끝을 넘는 자막은 끝을 맞추고, 시작이 끝 0.1초 앞보다 늦은 자막은 뺀다.
 * dropped: 뺀 자막 수(알림용).
 */
export function resizeScene(doc: VideoDoc, i: number, seconds: number) {
  const s = doc.scenes[i],
    len = Math.min(docLimits(doc).sceneSeconds, Math.max(SCENE_MIN_SECONDS, snap(seconds)));
  const kept = s.captions.filter(c => c.start < len - SNAP + 1e-9);
  const captions = kept.map(c => (c.end > len ? { ...c, end: len } : c));
  const next: VideoScene = { ...s, seconds: len, captions };
  // 요소도 같은 규칙: 끝을 맞추고, 새 끝 근처 이후에 시작하는 것은 뺀다.
  if (s.layers) {
    const l = s.layers
      .filter(x => x.start < len - SNAP + 1e-9)
      .map(x => (x.end > len ? { ...x, end: len } : x));
    if (l.length) next.layers = l;
    else delete next.layers;
  }
  return {
    doc: withScene(doc, i, next),
    dropped: s.captions.length - kept.length + (s.layers?.length ?? 0) - (next.layers?.length ?? 0),
  };
}

/** 장면 from을 to 자리로 옮긴다(to는 옮긴 뒤의 번호). */
export function moveScene(doc: VideoDoc, from: number, to: number): VideoDoc {
  const n = doc.scenes.length;
  if (from === to || from < 0 || from >= n || to < 0 || to >= n) return doc;
  const scenes = [...doc.scenes],
    [s] = scenes.splice(from, 1);
  scenes.splice(to, 0, s);
  return { ...doc, scenes };
}

/** 끌어 놓은 x(초)가 들어갈 자리. 각 장면 가운데를 넘으면 그 뒤로 간다. */
export function dropIndex(scenes: Pick<VideoScene, 'seconds'>[], from: number, at: number) {
  let t = 0,
    slot = 0;
  for (const [k, s] of scenes.entries()) {
    if (at > t + s.seconds / 2) slot = k + 1;
    t += s.seconds;
  }
  // 자기 뒤로 옮길 때는 자기를 뺀 목록 기준 번호가 하나 준다.
  return Math.max(0, Math.min(scenes.length - 1, slot > from ? slot - 1 : slot));
}

const neighbors = (caps: Caption[], k: number, len: number) => ({
  lo: k > 0 ? caps[k - 1].end : 0,
  hi: k < caps.length - 1 ? caps[k + 1].start : len,
});

/** 자막을 길이 그대로 옮긴다. 앞뒤 자막과 장면 끝을 넘지 않는다. */
export function moveCaption(doc: VideoDoc, i: number, k: number, start: number): VideoDoc {
  const s = doc.scenes[i],
    c = s.captions[k];
  if (!c) return doc;
  const len = r2(c.end - c.start),
    { lo, hi } = neighbors(s.captions, k, s.seconds);
  const at = r2(Math.min(Math.max(snap(start), lo), hi - len));
  if (at < lo - 1e-9) return doc;
  return withScene(doc, i, {
    ...s,
    captions: s.captions.map((x, j) => (j === k ? { ...x, start: at, end: r2(at + len) } : x)),
  });
}

/** 자막 한쪽 끝을 옮긴다. 최소 0.2초, 앞뒤 자막과 장면 안에서. */
export function resizeCaption(
  doc: VideoDoc,
  i: number,
  k: number,
  edge: 'start' | 'end',
  value: number
): VideoDoc {
  const s = doc.scenes[i],
    c = s.captions[k];
  if (!c) return doc;
  const { lo, hi } = neighbors(s.captions, k, s.seconds),
    v = snap(value);
  const next =
    edge === 'start'
      ? { ...c, start: r2(Math.min(Math.max(v, lo), c.end - MIN_CAPTION)) }
      : { ...c, end: r2(Math.max(Math.min(v, hi), c.start + MIN_CAPTION)) };
  if (next.start < lo - 1e-9 || next.end > hi + 1e-9) return doc;
  return withScene(doc, i, { ...s, captions: s.captions.map((x, j) => (j === k ? next : x)) });
}

/** 장면 안 at초에 자막을 하나 끼운다. 그 자리의 빈 칸(최소 0.2초)을 최대 2초까지 쓴다. 빈 칸이 없으면 null. */
export function insertCaption(doc: VideoDoc, i: number, at: number, text = '새 자막') {
  const s = doc.scenes[i],
    t = snap(at);
  if (s.captions.some(c => t >= c.start - 1e-9 && t < c.end - 1e-9)) return null;
  const k = s.captions.filter(c => c.end <= t + 1e-9).length,
    hi = k < s.captions.length ? s.captions[k].start : s.seconds;
  const end = r2(Math.min(hi, t + 2));
  if (end - t < MIN_CAPTION - 1e-9) return null;
  const captions = [...s.captions];
  captions.splice(k, 0, { start: t, end, text });
  return { doc: withScene(doc, i, { ...s, captions }), index: k };
}

/** 끝에 브랜드색 장면을 하나 더한다(최대 20개). */
export function appendScene(doc: VideoDoc, id: string): VideoDoc | null {
  if (doc.scenes.length >= docLimits(doc).scenes) return null;
  return {
    ...doc,
    scenes: [
      ...doc.scenes,
      {
        id,
        headline: '새 장면',
        body: '',
        captions: [],
        narration: '',
        motion: 'fade',
        seconds: 3,
        background: doc.accent,
      },
    ],
  };
}
export function duplicateScene(doc: VideoDoc, i: number, id: string): VideoDoc | null {
  if (doc.scenes.length >= docLimits(doc).scenes) return null;
  const scenes = [...doc.scenes];
  scenes.splice(i + 1, 0, { ...structuredClone(doc.scenes[i]), id });
  return { ...doc, scenes };
}
/** 편집기 문서는 장면이 2개 이상이어야 한다. */
export function removeScene(doc: VideoDoc, i: number): VideoDoc | null {
  // 숏폼은 2장 이상, 롱폼은 1장까지 남길 수 있다.
  if (doc.scenes.length <= (doc.format === 'short' ? 2 : 1)) return null;
  return { ...doc, scenes: doc.scenes.filter((_, k) => k !== i) };
}
export function removeCaption(doc: VideoDoc, i: number, k: number): VideoDoc {
  const s = doc.scenes[i];
  return withScene(doc, i, { ...s, captions: s.captions.filter((_, j) => j !== k) });
}

// ── 요소(글자·이미지) ──
const withLayers = (doc: VideoDoc, i: number, layers: SceneLayer[]) => {
  const s = { ...doc.scenes[i] };
  if (layers.length) s.layers = layers;
  else delete s.layers;
  return withScene(doc, i, s);
};
export const layerIndex = (s: VideoScene, id: string) =>
  (s.layers ?? []).findIndex(l => l.id === id);

/** 요소를 고친다(부분 덮어쓰기). */
export function updateLayer(
  doc: VideoDoc,
  i: number,
  id: string,
  patch: Partial<TextLayer> | Partial<ImageLayer>
): VideoDoc {
  const s = doc.scenes[i],
    k = layerIndex(s, id);
  if (k < 0) return doc;
  return withLayers(
    doc,
    i,
    s.layers!.map((l, j) => (j === k ? ({ ...l, ...patch } as SceneLayer) : l))
  );
}
/** 요소를 길이 그대로 장면 안에서 옮긴다. */
export function moveLayerTime(doc: VideoDoc, i: number, id: string, start: number): VideoDoc {
  const s = doc.scenes[i],
    l = s.layers?.[layerIndex(s, id)];
  if (!l) return doc;
  const len = r2(l.end - l.start),
    at = r2(Math.min(Math.max(snap(start), 0), s.seconds - len));
  return updateLayer(doc, i, id, { start: Math.max(0, at), end: r2(Math.max(0, at) + len) });
}
/** 요소 한쪽 끝(최소 0.2초, 장면 안). */
export function resizeLayerTime(
  doc: VideoDoc,
  i: number,
  id: string,
  edge: 'start' | 'end',
  value: number
): VideoDoc {
  const s = doc.scenes[i],
    l = s.layers?.[layerIndex(s, id)];
  if (!l) return doc;
  const v = snap(value);
  return edge === 'start'
    ? updateLayer(doc, i, id, { start: r2(Math.min(Math.max(v, 0), l.end - MIN_CAPTION)) })
    : updateLayer(doc, i, id, { end: r2(Math.max(Math.min(v, s.seconds), l.start + MIN_CAPTION)) });
}
/** 요소를 더한다(최대 10개). 기본 시간은 장면 전체. */
export function addLayer(doc: VideoDoc, i: number, layer: SceneLayer) {
  const s = doc.scenes[i];
  if ((s.layers?.length ?? 0) >= MAX_SCENE_LAYERS) return null;
  return withLayers(doc, i, [
    ...(s.layers ?? []),
    {
      ...layer,
      start: Math.min(layer.start, s.seconds - MIN_CAPTION),
      end: Math.min(layer.end, s.seconds),
    } as SceneLayer,
  ]);
}
export function removeLayer(doc: VideoDoc, i: number, id: string): VideoDoc {
  return withLayers(
    doc,
    i,
    (doc.scenes[i].layers ?? []).filter(l => l.id !== id)
  );
}
export function duplicateLayer(doc: VideoDoc, i: number, id: string, newId: string) {
  const s = doc.scenes[i],
    l = s.layers?.[layerIndex(s, id)];
  if (!l) return null;
  return addLayer(doc, i, { ...structuredClone(l), id: newId, x: l.x + 0.03, y: l.y + 0.03 });
}
/** 쌓는 순서: dir 1은 한 칸 위(앞으로), -1은 한 칸 아래. */
export function reorderLayer(doc: VideoDoc, i: number, id: string, dir: 1 | -1): VideoDoc {
  const s = doc.scenes[i],
    k = layerIndex(s, id),
    j = k + dir;
  if (k < 0 || j < 0 || j >= (s.layers?.length ?? 0)) return doc;
  const layers = [...s.layers!];
  [layers[k], layers[j]] = [layers[j], layers[k]];
  return withLayers(doc, i, layers);
}

/** 템플릿 자리의 글자 설정. render/template-text.ts의 TemplateBox와 같은 꼴(브라우저에서 서버 코드를 가져오지 않으려고 따로 둔다). */
export interface TemplateText {
  field: 'headline' | 'body';
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  weight: 400 | 700;
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  color: string;
  highlight?: string;
}
/**
 * 템플릿 제목·본문을 같은 자리·크기·색의 글자 요소로 바꾼다(화면 모습은 그대로). 그다음부터 옮기고 크기를 바꿀 수 있다.
 * W·H는 화면 크기(px).
 */
export function detachTemplateText(
  doc: VideoDoc,
  i: number,
  boxes: TemplateText[],
  W: number,
  H: number,
  newId: (f: string) => string
) {
  const s = doc.scenes[i];
  if ((s.layers?.length ?? 0) + boxes.length > MAX_SCENE_LAYERS) return null;
  const layers: TextLayer[] = boxes.map(b => {
    const l: TextLayer = {
      id: newId(b.field),
      kind: 'text',
      text: b.field === 'headline' ? s.headline : s.body,
      start: 0,
      end: s.seconds,
      x: b.x / W,
      y: b.y / H,
      w: b.w / W,
      anim: 'none',
      size: b.size,
      weight: b.weight,
      color: b.color,
      align: b.align,
      lineHeight: b.lineHeight,
      letterSpacing: b.letterSpacing,
    };
    if (b.highlight) l.highlight = b.highlight;
    return l;
  });
  const next = { ...s, layers: [...(s.layers ?? []), ...layers] };
  for (const b of boxes) next[b.field] = '';
  return withScene(doc, i, next);
}
