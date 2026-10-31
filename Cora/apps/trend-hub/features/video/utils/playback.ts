// 편집기 뷰어의 재생 계산(브라우저용). 숫자는 최종 렌더(render/scene-video.ts)의 FFmpeg 필터와 같다.
import { ease, SLIDE } from './motion';
import type { VideoDoc, VideoScene, SceneFrame, Caption, LayerBase, Transition } from './scene-doc';

export const FPS = 30,
  MOTION_FADE_SECONDS = 0.6,
  TRANSITION_SECONDS = 0.3,
  SLIDE_SECONDS = 0.5;
/** 매거진 글자 층: 0.15초 뒤 0.6초 동안 나타난다. 확대는 6%까지, 밀기는 1.08배로 키운 채 옆으로 흐른다. */
export const TEXT_FADE_START = 0.15,
  TEXT_FADE_SECONDS = 0.6,
  ZOOM_AMOUNT = 0.06,
  SLIDE_ZOOM = 1.08;
/** 요소 나타남: 0.4초, 떠오름은 아래 40px(화면 px)에서. */
export const LAYER_ANIM_SECONDS = 0.4,
  LAYER_RISE_PX = 40;

const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
const f4 = (n: number) => +n.toFixed(4);
export const totalSeconds = (scenes: Pick<VideoScene, 'seconds'>[]) =>
  Math.round(scenes.reduce((n, s) => n + s.seconds, 0) * 100) / 100;
/** 장면마다 전체 영상에서의 시작 시각. */
export function sceneStarts(scenes: Pick<VideoScene, 'seconds'>[]) {
  let t = 0;
  return scenes.map(s => {
    const at = t;
    t += s.seconds;
    return at;
  });
}

/** 장면을 고를 때 보여 줄 시각: 시작에서 조금 지나 전환·글자 나타남이 끝난 화면(최대 1초, 짧은 장면은 가운데). */
export const scenePeek = (scenes: Pick<VideoScene, 'seconds'>[], i: number) =>
  sceneStarts(scenes)[i] + Math.min(1, scenes[i].seconds / 2);

/** 전체 시각 t가 몇 번째 장면의 몇 초인가. 끝(t=총 길이)은 마지막 장면의 끝이다. */
export function locate(scenes: Pick<VideoScene, 'seconds'>[], t: number) {
  const starts = sceneStarts(scenes);
  for (let i = scenes.length - 1; i >= 0; i--)
    if (t >= starts[i] || i === 0)
      return { index: i, local: clamp(t - starts[i], 0, scenes[i].seconds) };
  return { index: 0, local: 0 };
}

/** 장면 i에서 다음으로 넘어가는 전환(장면 값이 없으면 영상 기본값). 마지막 장면은 영상 끝맺음. */
export const boundary = (doc: Pick<VideoDoc, 'transition' | 'scenes'>, i: number): Transition =>
  doc.scenes[i]?.transition ?? doc.transition;
/** 장면 i 다음 전환에 걸리는 초: 장면 값 > 영상 기본값 > 0.3초. 짧은 장면에서는 양쪽 장면 길이의 절반까지만. */
export function transitionLength(doc: Pick<VideoDoc, 'transitionSeconds' | 'scenes'>, i: number) {
  const s = doc.scenes[i],
    v = s?.transitionSeconds ?? doc.transitionSeconds ?? TRANSITION_SECONDS;
  const room = Math.min(s?.seconds ?? Infinity, doc.scenes[i + 1]?.seconds ?? Infinity) / 2;
  return Math.round(Math.min(v, room) * 100) / 100;
}
/** 다음 장면과 겹치는 전환(겹치는 길이는 transitionLength). */
export const overlaps = (t: Transition) =>
  t === 'crossfade' ||
  t === 'slide' ||
  t === 'wipe' ||
  t === 'zoom' ||
  t === 'slideup' ||
  t === 'wipeup';
/** FFmpeg xfade 이름. */
export const XFADE: Record<'crossfade' | 'slide' | 'wipe' | 'zoom' | 'slideup' | 'wipeup', string> =
  {
    crossfade: 'fade',
    slide: 'slideleft',
    wipe: 'wipeleft',
    zoom: 'zoomin',
    slideup: 'slideup',
    wipeup: 'wipeup',
  };

/** 렌더 클립 길이: 겹치는 전환이면 다음 장면과 겹치는 만큼 더 이어진다. 움직임은 이 길이에 걸쳐 진행된다. */
export const sceneSpan = (
  doc: Pick<VideoDoc, 'transition' | 'transitionSeconds' | 'scenes'>,
  i: number
) =>
  doc.scenes[i].seconds +
  (i < doc.scenes.length - 1 && overlaps(boundary(doc, i)) ? transitionLength(doc, i) : 0);

/** 겹치는 전환 중인 장면의 모습. role: out(앞 장면)·in(다음 장면), p: 0→1. */
export interface TransitionFx {
  kind: Transition;
  p: number;
  role: 'in' | 'out';
}
/** 시각 t에 보이는 장면(아래부터). 겹치는 전환 동안은 앞 장면이 계속 흐르고 다음 장면이 위에서 나타난다. */
export function visibleScenes(
  doc: Pick<VideoDoc, 'transition' | 'transitionSeconds' | 'scenes'>,
  t: number
): { index: number; local: number; opacity: number; fx?: TransitionFx }[] {
  const { index, local } = locate(doc.scenes, t),
    starts = sceneStarts(doc.scenes);
  const len = index > 0 ? transitionLength(doc, index - 1) : 0;
  if (index > 0 && local < len) {
    const kind = boundary(doc, index - 1);
    if (overlaps(kind)) {
      const p = local / len;
      return [
        {
          index: index - 1,
          local: t - starts[index - 1],
          opacity: 1,
          fx: { kind, p, role: 'out' },
        },
        {
          index,
          local,
          opacity: kind === 'crossfade' || kind === 'zoom' ? p : 1,
          fx: { kind, p, role: 'in' },
        },
      ];
    }
  }
  return [{ index, local, opacity: 1 }];
}
/** 전환 중인 장면 전체에 거는 CSS(렌더 xfade의 근사). */
export function transitionStyle(fx: TransitionFx | undefined): {
  transform?: string;
  clipPath?: string;
} {
  if (!fx) return {};
  if (fx.kind === 'slide')
    return { transform: `translateX(${f4((fx.role === 'in' ? 1 - fx.p : -fx.p) * 100)}%)` };
  // 위로 밀기(레퍼런스 모션 영상): 화면 전체가 위로 밀리며 다음 장면이 아래에서 올라온다.
  if (fx.kind === 'slideup')
    return { transform: `translateY(${f4((fx.role === 'in' ? 1 - fx.p : -fx.p) * 100)}%)` };
  // 위로 닦아내기(유비 10/29): 앞 장면은 제자리에 두고, 새 장면이 아래부터 드러난다(글자가 같이 밀려 올라가지 않는다).
  if (fx.kind === 'wipeup' && fx.role === 'in')
    return { clipPath: `inset(${f4((1 - fx.p) * 100)}% 0 0 0)` };
  if (fx.kind === 'wipe' && fx.role === 'in')
    return { clipPath: `inset(0 0 0 ${f4((1 - fx.p) * 100)}%)` };
  if (fx.kind === 'zoom' && fx.role === 'out') return { transform: `scale(${f4(1 + 0.5 * fx.p)})` };
  return {};
}

export interface SceneEffects {
  /** 움직임 묶음(클래식은 화면 한 장 전체, 매거진은 배경·미디어)에 거는 CSS transform과 기준점. */
  transform: string;
  origin: string;
  /** '서서히 나타남' 움직임: 검은 바탕 위에서의 불투명도. */
  mediaOpacity: number;
  /** 매거진 글자 층 불투명도(다른 모양은 1). */
  textOpacity: number;
  /** '부드럽게' 전환: 화면 전체(자막 포함) 위 검은 덮개의 불투명도. */
  dim: number;
}
export function sceneEffects(
  doc: Pick<VideoDoc, 'transition' | 'transitionSeconds' | 'scenes' | 'look'>,
  i: number,
  local: number
): SceneEffects {
  const s = doc.scenes[i],
    dur = s.seconds,
    p = clamp(local / sceneSpan(doc, i)),
    mag = doc.look === 'magazine' && !s.card;
  let transform = 'none',
    origin = '50% 50%';
  // 올린 영상 장면은 확대·밀기를 하지 않는다(렌더도 클립을 그대로 쓴다).
  if (!s.video) {
    if (s.motion === 'zoom') transform = `scale(${f4(1 + ZOOM_AMOUNT * p)})`;
    else if (s.motion === 'slide' && mag) {
      transform = `translate(${f4(-(SLIDE_ZOOM - 1) * p * 100)}%, ${f4((-(SLIDE_ZOOM - 1) / 2) * 100)}%) scale(${SLIDE_ZOOM})`;
      origin = '0 0';
    } else if (s.motion === 'slide')
      transform =
        local < SLIDE_SECONDS ? `translateX(${f4((1 - local / SLIDE_SECONDS) * 100)}%)` : 'none';
  }
  const mediaOpacity = s.motion === 'fade' ? clamp(local / MOTION_FADE_SECONDS) : 1;
  const textOpacity = mag ? clamp((local - TEXT_FADE_START) / TEXT_FADE_SECONDS) : 1;
  // '부드럽게'(검은 화면 거쳐): 들어오는 쪽은 처음 전환 시간 동안 밝아지고, 나가는 쪽은 끝 전환 시간 동안 어두워진다.
  let dim = 0;
  const inLen = i > 0 ? transitionLength(doc, i - 1) : 0,
    outLen = transitionLength(doc, i);
  if (i > 0 && boundary(doc, i - 1) === 'fade' && s.motion !== 'fade' && local < inLen)
    dim = 1 - local / inLen;
  if (boundary(doc, i) === 'fade' && local > dur - outLen)
    dim = Math.max(dim, (local - (dur - outLen)) / outLen);
  return { transform, origin, mediaOpacity, textOpacity, dim: clamp(dim) };
}

/**
 * 사진을 칸(W×H)에 놓는 자리: 칸을 1로 본 왼쪽·위·폭·높이. 렌더의 framedPhoto와 같은 셈이다
 * (꽉 채운 뒤 zoom배, (x,y) 지점이 보이게 잘라 칸 크기로 늘림).
 */
export function photoBox(iw: number, ih: number, W: number, H: number, frame?: SceneFrame) {
  const f = frame ?? { x: 0.5, y: 0.5, zoom: 1 },
    cover = Math.max(W / iw, H / ih) * f.zoom;
  const sw = Math.min(iw, Math.round(W / cover)),
    sh = Math.min(ih, Math.round(H / cover));
  const left = Math.round((iw - sw) * f.x),
    top = Math.round((ih - sh) * f.y);
  return { x: -left / sw, y: -top / sh, w: iw / sw, h: ih / sh };
}
/** '전체 보기' 바탕: 흐림(화면 폭 비율의 표준편차)과 밝기. 렌더(sharp)와 뷰어(CSS blur·brightness)가 같이 쓴다. */
export const BACKDROP_BLUR = 0.025,
  BACKDROP_DIM = 0.7;
/** '전체 보기': 사진 전체가 칸 안에 들어가게(zoom배) 가운데 놓은 자리. 칸보다 커지면 넘친 부분은 잘린다. */
export function containBox(iw: number, ih: number, W: number, H: number, zoom = 1) {
  const k = Math.min(W / iw, H / ih) * zoom,
    w = (iw * k) / W,
    h = (ih * k) / H;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}
/** 영상: 렌더는 (W·zoom)×(H·zoom)를 덮게 키운 뒤 W×H를 (x,y) 비율 지점에서 자른다. */
export function videoBox(vw: number, vh: number, W: number, H: number, frame?: SceneFrame) {
  const f = frame ?? { x: 0.5, y: 0.5, zoom: 1 },
    k = Math.max((W * f.zoom) / vw, (H * f.zoom) / vh),
    sw = vw * k,
    sh = vh * k;
  return { x: (-(sw - W) * f.x) / W, y: (-(sh - H) * f.y) / H, w: sw / W, h: sh / H };
}
/** 장면 안 시각에서 원본 영상의 시각. 클립이 장면보다 짧으면 마지막 화면에서 멈춘다. */
export const videoTime = (v: NonNullable<VideoScene['video']>, local: number) =>
  v.start + Math.min(local * (v.speed ?? 1), v.end - v.start - 1 / FPS);

/**
 * 자막이 지금 보이는가, 보이면 앞 몇 글자까지인가(undefined=전부). 타자 자막은 렌더처럼
 * 최대 8단계, 자막 시간의 60%와 초당 15자 중 짧은 쪽에 걸쳐 드러난다.
 */
export function captionReveal(
  c: Pick<Caption, 'start' | 'end'>,
  glyphs: number,
  anim: VideoDoc['captionAnim'],
  local: number
): { visible?: number } | null {
  if (local < c.start || local > c.end) return null;
  const steps = anim === 'typewriter' ? Math.min(8, glyphs) : 1;
  if (steps <= 1) return {};
  const reveal = Math.min((c.end - c.start) * 0.6, glyphs / 15);
  for (let step = 1; step < steps; step++)
    if (local < c.start + (reveal * step) / steps)
      return { visible: Math.ceil((glyphs * step) / steps) };
  return { visible: glyphs };
}

/** 배경음악: 원본에서 재생할 위치와 볼륨(페이드 인·아웃 포함). 음원이 끝나면 처음부터 되풀이한다. */
export function bgmAt(b: NonNullable<VideoDoc['bgm']>, t: number, total: number, duration: number) {
  const pos = b.start + t,
    at = duration > 0 && pos >= duration ? (pos - duration) % duration : pos;
  const fin = b.fadeIn > 0 ? clamp(t / b.fadeIn) : 1,
    fout = b.fadeOut > 0 ? clamp((total - t) / b.fadeOut) : 1;
  return { at, volume: clamp(b.volume * fin * fout) };
}

/** 요소가 지금 보이는가, 보이면 불투명도와 아래로 내려간 거리(화면 px). 렌더의 fade·떠오름 필터와 같은 셈. */
/** slide는 화면 폭의 이 비율만큼 왼쪽에서 밀려 들어온다(정보 전달 요소의 슬라이드인과 같은 거리). */
export const LAYER_SLIDE = SLIDE;
/** 요소 나타남. 이징을 고르지 않은 fade·rise는 예전처럼 일정 속도, slide는 끝이 느리게. dx는 화면 폭 비율. */
export function layerState(
  l: Pick<LayerBase, 'start' | 'end' | 'anim' | 'ease'>,
  local: number
): { opacity: number; dy: number; dx: number } | null {
  if (local < l.start || local > l.end) return null;
  const raw = l.anim === 'none' ? 1 : clamp((local - l.start) / LAYER_ANIM_SECONDS),
    p = ease(l.ease ?? (l.anim === 'slide' ? 'out' : 'linear'), raw);
  return {
    opacity: p,
    dy: l.anim === 'rise' ? LAYER_RISE_PX * (1 - p) : 0,
    dx: l.anim === 'slide' && p < 1 ? -LAYER_SLIDE * (1 - p) : 0,
  };
}

/**
 * 숏폼 컷(교수님 Rita-agent compose.plan_shots): 장면을 약 2.6초 컷으로 나눠 화면이 2~3초마다 바뀌게 한다.
 * 컷은 자막 구절이 바뀌는 시각 가운데 이상적인 자리에 가장 가까운 곳(양 끝 1.2초 안쪽)에 둔다.
 * 사진이 둘이면 번갈아 쓰고, 같은 사진을 다시 쓸 때는 카메라 움직임을 바꾼다(확대 → 좌우 → 축소 → 상하).
 * z는 확대 배율, f는 화면이 따라가는 지점(사진 안 비율 좌표). 렌더는 FFmpeg zoompan, 뷰어는 CSS scale+origin으로 같은 그림을 만든다.
 */
export interface Shot {
  start: number;
  end: number;
  image: 0 | 1;
  z0: number;
  z1: number;
  f0: [number, number];
  f1: [number, number];
}
export const SHOT_TARGET = 2.6;
const PHOTO_MOVES: [number, number, [number, number], [number, number]][] = [
  [1, 1.1, [0.5, 0.45], [0.5, 0.45]],
  [1.18, 1.2, [0.38, 0.5], [0.62, 0.5]],
  [1.14, 1.02, [0.5, 0.5], [0.5, 0.5]],
  [1.2, 1.22, [0.5, 0.36], [0.5, 0.6]],
];
export function planShots(
  seconds: number,
  cutPoints: number[],
  images: 1 | 2,
  target = SHOT_TARGET
): Shot[] {
  const k = Math.max(1, Math.min(6, Math.round(seconds / target))),
    bounds = [0];
  for (let i = 1; i < k; i++) {
    const ideal = (seconds * i) / k,
      cand = cutPoints.filter(c => c >= bounds[bounds.length - 1] + 1.2 && c <= seconds - 1.2);
    bounds.push(
      cand.length
        ? cand.reduce((a, b) => (Math.abs(b - ideal) < Math.abs(a - ideal) ? b : a))
        : ideal
    );
  }
  bounds.push(seconds);
  const b = [...new Set(bounds.map(x => Math.round(x * 1000) / 1000))].sort((x, y) => x - y);
  return b.slice(0, -1).map((start, i) => {
    const use = images > 1 ? Math.floor(i / images) : i,
      [z0, z1, f0, f1] = PHOTO_MOVES[use % PHOTO_MOVES.length];
    return { start, end: b[i + 1], image: (i % images) as 0 | 1, z0, z1, f0, f1 };
  });
}
/** 롱폼에서 사진 두 장을 번갈아 쓸 때 컷 길이(초): 한 그림이 오래 멈춰 있지 않게(잘 된 영상의 특징 L4). */
export const LONG_SHOT_TARGET = 8;
/** 사진 장면이면 컷 목록(영상·카드·사진 없는 장면은 null). 숏폼은 2~3초 컷, 롱폼은 두 번째 사진이 있을 때만 약 8초 컷. cutPoints는 자막 구절 시작 시각. */
export function sceneShots(
  doc: Pick<VideoDoc, 'format'>,
  s: Pick<VideoScene, 'seconds' | 'image' | 'image2' | 'video' | 'card'>,
  cutPoints: number[]
): Shot[] | null {
  if (s.video || s.card || !s.image) return null;
  if (doc.format === 'short') return planShots(s.seconds, cutPoints, s.image2 ? 2 : 1);
  return s.image2 ? planShots(s.seconds, cutPoints, 2, LONG_SHOT_TARGET) : null;
}
/** local초의 컷과 그 순간의 배율·지점. 마지막 컷은 장면 뒤 겹침 구간까지 이어진다. */
export function shotAt(shots: Shot[], local: number) {
  const shot = shots.find(x => local < x.end) ?? shots[shots.length - 1],
    p = clamp((local - shot.start) / Math.max(0.001, shot.end - shot.start));
  return {
    shot,
    z: shot.z0 + (shot.z1 - shot.z0) * p,
    fx: shot.f0[0] + (shot.f1[0] - shot.f0[0]) * p,
    fy: shot.f0[1] + (shot.f1[1] - shot.f0[1]) * p,
  };
}
