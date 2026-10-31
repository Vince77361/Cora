'use client';
// 뷰어: 편집 중인 문서를 브라우저에서 재생한다. 글자·자막은 렌더와 같은 SVG, 사진·영상·움직임·전환은 렌더와 같은 숫자로 그린다.
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { VideoDoc, VideoScene } from '@/features/video/utils/scene-doc';
import type { SceneLayers } from '@/features/video/services/layers';
import {
  visibleScenes,
  sceneEffects,
  photoBox,
  videoBox,
  videoTime,
  captionReveal,
  totalSeconds,
  bgmAt,
  layerState,
  transitionStyle,
  containBox,
  BACKDROP_BLUR,
  BACKDROP_DIM,
  type TransitionFx,
  sceneShots,
  shotAt,
} from '@/features/video/utils/playback';
import type { SceneLayer } from '@/features/video/utils/scene-doc';
import { Canvas } from './canvas';
import { PLACEHOLDER } from './use-layers';
import { partState, partStart, marqueeOffset } from '@/features/video/utils/motion';
import { motionOf, partMotion, boardVisual, exitsIntoSame } from '@/features/video/utils/visual';
import type { Selection, SetDoc } from './types';
import { cssFilter } from '../pro-controls';
import { type Clock, useTime, usePlaying, timecode } from './clock';
import type { AudioItem } from './types';
import {
  FRAME_BLACK,
  FRAME_DARK,
  FRAME_DEEP,
  FRAME_LIGHT,
  FRAME_TEXT_DEFAULT,
} from '@/features/video/utils/frame-colors';

/** SVG 문자열 한 장. 같은 문자열이면 다시 그리지 않는다(재생 중에는 투명도·위치만 바뀐다). */
const Svg = memo(function Svg({
  svg,
  className,
  style,
}: {
  svg: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return <div className={className} style={style} dangerouslySetInnerHTML={{ __html: svg }} />;
});

/** 타자 자막: 앞 n개 글자 윤곽선만 보인다. 그림자 묶음(<g>)과 글자 줄이 같은 순서로 글자마다 path를 하나씩 가진다. */
function Caption({ svg, visible }: { svg: string; visible?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current?.querySelector('svg');
    if (!root) return;
    const groups = [
      [...root.querySelectorAll(':scope > path')],
      ...[...root.querySelectorAll(':scope > g')].map(g => [...g.querySelectorAll('path')]),
    ];
    for (const list of groups)
      list.forEach((p, i) => {
        (p as SVGElement).style.visibility = visible === undefined || i < visible ? '' : 'hidden';
      });
  }, [svg, visible]);
  return (
    <div
      ref={ref}
      className="nle-layer"
      data-caption=""
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

type Size = { w: number; h: number };
/** 사진·영상의 원래 크기(자리 계산용). 처음 읽을 때 한 번 잰다. */
function useNatural() {
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  return {
    sizes,
    measure: (key: string, w: number, h: number) => {
      if (w && h && (sizes[key]?.w !== w || sizes[key]?.h !== h))
        setSizes(x => ({ ...x, [key]: { w, h } }));
    },
  };
}

function Media({
  scene,
  box,
  local,
  playing,
  natural,
  brand,
}: {
  scene: VideoScene;
  box: { w: number; h: number };
  local: number;
  playing: boolean;
  natural: ReturnType<typeof useNatural>;
  brand: string;
}) {
  const card = !!scene.card,
    frame = card ? undefined : scene.frame,
    filter = !card && scene.color ? cssFilter(scene.color) : undefined;
  const ref = useRef<HTMLVideoElement>(null);
  const v = scene.video,
    key = v ? 'v:' + v.source : 'i:' + scene.id + ':' + (scene.image?.length ?? 0),
    size = natural.sizes[key];
  // 영상: 재생 중에는 스스로 흐르게 두고 0.15초 넘게 어긋날 때만 맞춘다. 멈춰 있으면 그 시각으로 옮긴다.
  useEffect(() => {
    const el = ref.current;
    if (!el || !v) return;
    const target = videoTime(v, local);
    el.playbackRate = v.speed ?? 1;
    el.volume = Math.min(1, Math.max(0, v.volume ?? 1));
    if (playing && local * (v.speed ?? 1) < v.end - v.start) {
      if (Math.abs(el.currentTime - target) > 0.15) el.currentTime = target;
      if (el.paused) void el.play().catch(() => {});
    } else {
      if (!el.paused) el.pause();
      if (Math.abs(el.currentTime - target) > 1 / 60) el.currentTime = target;
    }
  });
  const contain = !v && !card && scene.fit === 'contain';
  const b = size
    ? v
      ? videoBox(size.w, size.h, box.w, box.h, frame)
      : contain
        ? containBox(size.w, size.h, box.w, box.h, frame?.zoom)
        : photoBox(size.w, size.h, box.w, box.h, frame)
    : { x: 0, y: 0, w: 1, h: 1 };
  const style: React.CSSProperties = {
    position: 'absolute',
    left: `${b.x * 100}%`,
    top: `${b.y * 100}%`,
    width: `${b.w * 100}%`,
    height: `${b.h * 100}%`,
    filter,
    maxWidth: 'none',
    objectFit: size ? 'fill' : contain ? 'contain' : 'cover',
  };
  // '전체 보기'의 빈 곳: 같은 사진을 흐리고 어둡게(렌더와 같은 숫자) 또는 단색.
  if (contain && scene.image) {
    const bd = scene.backdrop ?? 'blur';
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <>
        {bd === 'blur' ? (
          <img
            src={scene.image}
            alt=""
            draggable={false}
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              maxWidth: 'none',
              filter: `blur(${box.w * BACKDROP_BLUR}px) brightness(${BACKDROP_DIM})${filter ? ' ' + filter : ''}`,
              transform: 'scale(1.08)',
            }}
          />
        ) : (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: bd === 'brand' ? brand : bd === 'dark' ? FRAME_DARK : FRAME_LIGHT,
            }}
          />
        )}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={scene.image}
          alt=""
          draggable={false}
          style={style}
          onLoad={e =>
            natural.measure(key, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
          }
        />
      </>
    );
  }
  // 원본 소리: 재생 중에만 들린다(멈춰 있을 때 위치를 옮겨도 소리가 나지 않게). 크기 0이면 끈다.
  if (v)
    return (
      <video
        ref={ref}
        src={`/api/cora/video-sources/${encodeURIComponent(v.source)}/file`}
        muted={!playing || (v.volume ?? 1) === 0}
        playsInline
        preload="auto"
        style={style}
        onLoadedMetadata={e =>
          natural.measure(key, e.currentTarget.videoWidth, e.currentTarget.videoHeight)
        }
      />
    );
  // eslint-disable-next-line @next/next/no-img-element
  return scene.image ? (
    <img
      src={scene.image}
      alt=""
      draggable={false}
      style={style}
      onLoad={e =>
        natural.measure(key, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)
      }
    />
  ) : null;
}

/** 요소: 글자는 서버가 그린 SVG(요소 원점 기준), 이미지는 브라우저가 그린다. 나타남은 렌더와 같은 셈. */
function Layer({
  l,
  layers,
  local,
  W,
  H,
}: {
  l: SceneLayer;
  layers: SceneLayers;
  local: number;
  W: number;
  H: number;
}) {
  const st = layerState(l, local);
  if (!st) return null;
  const base: React.CSSProperties = {
    position: 'absolute',
    left: l.x * W + st.dx * W,
    top: l.y * H + st.dy,
    opacity: st.opacity,
  };
  if (l.kind === 'image') {
    const w = l.w * W,
      h = l.h * H;
    // eslint-disable-next-line @next/next/no-img-element
    return (
      <img
        src={l.src}
        alt=""
        draggable={false}
        style={{
          ...base,
          width: w,
          height: h,
          objectFit: 'cover',
          borderRadius: Math.round(Math.min(w, h) * l.radius),
          maxWidth: 'none',
        }}
      />
    );
  }
  const e = layers.elements[l.id];
  if (!e || 'error' in e) return null;
  return <Svg svg={e.svg} style={{ ...base, width: e.width, height: e.height }} />;
}

type BoardPart = NonNullable<SceneLayers['visual']>['parts'][number];
/** 판 위 요소 부분 하나: 렌더와 같은 계산식(partState)으로 나타나고, 카운트업은 단계 그림을, 마키는 흐르는 띠를 보여 준다. */
function BoardPartView({
  p,
  layers,
  motion,
  local,
  seconds,
  exitNext,
  fromSame,
  image,
}: {
  p: BoardPart;
  layers: SceneLayers;
  motion: ReturnType<typeof motionOf>;
  local: number;
  seconds: number;
  exitNext: boolean;
  fromSame: boolean;
  image?: string;
}) {
  const m = partMotion(motion, p.enter),
    st = partState({
      index: p.index,
      count: p.count,
      motion: m,
      local,
      seconds,
      exitNext,
      fromSame,
      delay: p.delay,
    });
  if (!st) return null;
  const W = layers.width,
    H = layers.height,
    since =
      local - partStart({ index: p.index, count: p.count, motion: m, seconds }) - (p.delay ?? 0);
  let svg = p.svg;
  // 서버에는 사진 대신 자리표시를 보냈으므로 그 자리에 실제 사진을 끼운다.
  if (image && svg.includes(PLACEHOLDER)) svg = svg.split(PLACEHOLDER).join(image);
  if (p.role === 'count') {
    const steps = layers.visual?.counts[p.id] ?? [];
    if (since < 0 && steps[0]) svg = steps[0].svg;
    for (const c of steps) if (c.t <= since) svg = c.svg;
  }
  const left = p.role === 'marquee' ? p.x - marqueeOffset(since, p.w, W) : p.x + st.dx * W;
  // 튀어나옴은 가운데 기준 크기, 차오름은 왼쪽 기준 가로 크기(렌더와 같은 계산식).
  const transform =
    st.scale !== 1
      ? `scale(${st.scale})`
      : p.anchor === 'left' || st.sx !== 1
        ? `scaleX(${st.sx})`
        : undefined;
  return (
    <Svg
      svg={svg}
      style={{
        position: 'absolute',
        left,
        top: p.y + st.dy * H,
        width: p.w,
        height: p.h,
        opacity: st.opacity,
        transform,
        transformOrigin: p.anchor === 'left' ? 'left center' : 'center',
      }}
    />
  );
}

function SceneView({
  doc,
  index,
  local,
  opacity,
  fx: tfx,
  layers,
  playing,
  natural,
}: {
  doc: VideoDoc;
  index: number;
  local: number;
  opacity: number;
  fx?: TransitionFx;
  layers: SceneLayers | null;
  playing: boolean;
  natural: ReturnType<typeof useNatural>;
}) {
  const base = doc.scenes[index],
    fx = sceneEffects(doc, index, local);
  // 숏폼 컷: 2~3초마다 사진(첫·두 번째)과 확대·이동이 바뀐다(렌더와 같은 계획).
  const shots = layers
      ? sceneShots(
          doc,
          base,
          layers.captions.map(c => c.start)
        )
      : null,
    at = shots ? shotAt(shots, local) : null;
  const scene = at?.shot.image === 1 && base.image2 ? { ...base, image: base.image2 } : base;
  if (at) {
    fx.transform = `scale(${Math.round(at.z * 10000) / 10000})`;
    fx.origin = `${Math.round(at.fx * 1000) / 10}% ${Math.round(at.fy * 1000) / 10}%`;
  }
  if (!layers)
    return (
      <div className="nle-scene" style={{ opacity, background: scene.background ?? doc.accent }} />
    );
  const { width: W, height: H } = layers,
    panel = layers.panel,
    hasMedia = !!(scene.image || scene.video);
  const caps0 = () =>
    layers.captions.map((c, k) => {
      const r = captionReveal(c, c.glyphs, doc.captionAnim, local);
      return r ? <Caption key={k} svg={c.svg} visible={r.visible} /> : null;
    });
  if (layers.look === 'board') {
    // 정보 전달 판: 배경은 멈춰 있고 요소 부분이 차례로 나타난다. 다음 장면이 같은 종류면 사라지지 않는다.
    const v = boardVisual(base),
      exitNext = exitsIntoSame(doc, index),
      fromSame = index > 0 && exitsIntoSame(doc, index - 1);
    return (
      <div className="nle-scene" style={{ opacity, ...transitionStyle(tfx) }}>
        {layers.background && <Svg svg={layers.background} className="nle-layer" />}
        {v &&
          layers.visual?.parts.map(p => (
            <BoardPartView
              key={p.id}
              p={p}
              layers={layers}
              motion={motionOf(v)}
              local={local}
              seconds={base.seconds}
              exitNext={exitNext}
              fromSame={fromSame}
              image={
                v.kind === 'photo'
                  ? base.image
                  : v.kind === 'source'
                    ? v.image
                    : v.kind === 'card'
                      ? v.icon
                      : undefined
              }
            />
          ))}
        {(scene.layers ?? []).map(l => (
          <Layer key={l.id} l={l} layers={layers} local={local} W={W} H={H} />
        ))}
        {caps0()}
        {fx.dim > 0 && (
          <div className="nle-layer" style={{ background: FRAME_BLACK, opacity: fx.dim }} />
        )}
      </div>
    );
  }
  const P = panel ?? { x: 0, y: 0, w: W, h: H };
  const motion = (
    <div className="nle-layer" style={{ transform: fx.transform, transformOrigin: fx.origin }}>
      {hasMedia && (
        <Media
          scene={scene}
          box={{ w: P.w, h: P.h }}
          local={local}
          playing={playing}
          natural={natural}
          brand={scene.background ?? doc.accent}
        />
      )}
      {layers.background && <Svg svg={layers.background} className="nle-layer" />}
      {layers.look === 'classic' && layers.overlay && (
        <Svg svg={layers.overlay} className="nle-layer" />
      )}
    </div>
  );
  const caps = layers.captions.map((c, k) => {
    const r = captionReveal(c, c.glyphs, doc.captionAnim, local);
    return r ? <Caption key={k} svg={c.svg} visible={r.visible} /> : null;
  });
  return (
    <div className="nle-scene" style={{ opacity, ...transitionStyle(tfx) }}>
      {/* 매거진 본문 칸: 칸 밖은 어두운 바탕, 칸 안에서만 움직인다. */}
      {layers.look === 'magazine' && panel && index > 0 && (
        <div className="nle-layer" style={{ background: FRAME_DEEP }} />
      )}
      <div
        className="nle-clip"
        style={{ left: P.x, top: P.y, width: P.w, height: P.h, opacity: fx.mediaOpacity }}
      >
        {motion}
      </div>
      {layers.look === 'magazine' && layers.overlay && (
        <Svg svg={layers.overlay} className="nle-layer" style={{ opacity: fx.textOpacity }} />
      )}
      {(scene.layers ?? []).map(l => (
        <Layer key={l.id} l={l} layers={layers} local={local} W={W} H={H} />
      ))}
      {caps}
      {fx.dim > 0 && (
        <div className="nle-layer" style={{ background: FRAME_BLACK, opacity: fx.dim }} />
      )}
    </div>
  );
}

/** 배경음악: 재생할 때만 같이 흐르고, 위치·볼륨은 렌더 규칙(시작 구간·페이드)을 따른다. 말할 때 낮추기는 미리 듣기에 없다. */
function Music({
  doc,
  audio,
  time,
  playing,
  total,
}: {
  doc: VideoDoc;
  audio: AudioItem[];
  time: number;
  playing: boolean;
  total: number;
}) {
  const ref = useRef<HTMLAudioElement>(null),
    b = doc.bgm,
    item = b ? audio.find(a => `${a.id}.${a.ext}` === b.file) : undefined;
  useEffect(() => {
    const el = ref.current;
    if (!el || !b || !item) return;
    const at = bgmAt(b, time, total, item.duration);
    el.volume = at.volume;
    if (playing) {
      if (Math.abs(el.currentTime - at.at) > 0.3) el.currentTime = at.at;
      if (el.paused) void el.play().catch(() => {});
    } else if (!el.paused) el.pause();
  });
  return item ? (
    <audio
      ref={ref}
      src={`/api/cora/video-audio/${encodeURIComponent(item.id)}/file`}
      preload="auto"
    />
  ) : null;
}

export function Viewer({
  doc,
  layers,
  errors,
  clock,
  audio,
  sel,
  setSel,
  setDoc,
}: {
  doc: VideoDoc;
  layers: (SceneLayers | null)[];
  errors: (string | undefined)[];
  clock: Clock;
  audio: AudioItem[];
  sel: Selection;
  setSel: (s: Selection) => void;
  setDoc: SetDoc;
}) {
  const t = useTime(clock),
    playing = usePlaying(clock),
    natural = useNatural(),
    total = totalSeconds(doc.scenes);
  const box = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLDivElement>(null),
    [fit, setFit] = useState<Size>({ w: 0, h: 0 });
  const first = layers.find(Boolean),
    W = first?.width ?? 1080,
    H = first?.height ?? 1920;
  // 뷰어 칸에 맞춰 화면(W×H)을 줄인다.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const on = () => {
      const r = el.getBoundingClientRect(),
        k = Math.min(r.width / W, r.height / H);
      setFit({ w: W * k, h: H * k });
    };
    on();
    const o = new ResizeObserver(on);
    o.observe(el);
    return () => o.disconnect();
  }, [W, H]);
  const scale = fit.w / W,
    vis = visibleScenes(doc, Math.min(t, total - 1e-6));
  const err = vis.map(v => errors[v.index]).find(Boolean),
    top = vis.at(-1);
  return (
    <div className="nle-viewerBox" ref={box}>
      <div
        className="nle-frameOuter"
        style={{ width: fit.w, height: fit.h }}
        aria-label={`뷰어 화면 ${timecode(t)}`}
        role="group"
      >
        <div
          className="nle-frame"
          ref={frame}
          style={{ width: W, height: H, transform: `scale(${scale})` }}
        >
          {vis.map(v => (
            <SceneView
              key={v.index + ':' + doc.scenes[v.index].id}
              doc={doc}
              index={v.index}
              local={v.local}
              opacity={v.opacity}
              fx={v.fx}
              layers={layers[v.index]}
              playing={playing}
              natural={natural}
            />
          ))}
          {top && (
            <Canvas
              doc={doc}
              index={top.index}
              local={top.local}
              layers={layers[top.index]}
              sel={sel}
              setSel={setSel}
              setDoc={setDoc}
              scale={scale}
              frameEl={frame}
              active={!playing}
            />
          )}
          {doc.progress && (
            <div
              className="nle-progress"
              style={{
                height: Math.round((H * 0.008) / 2) * 2,
                width: `${(t / total) * 100}%`,
                background: doc.textColor ?? FRAME_TEXT_DEFAULT,
              }}
            />
          )}
        </div>
      </div>
      {err && (
        <p className="nle-viewerError" role="alert">
          {err}
        </p>
      )}
      <Music doc={doc} audio={audio} time={t} playing={playing} total={total} />
    </div>
  );
}
