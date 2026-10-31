'use client';
// 캔버스 조작: 뷰어 화면 위에서 요소를 눌러 고르고, 끌어 옮기고, 손잡이로 크기를 바꾸고, 두 번 눌러 글을 고친다.
// 화면 좌표(px, 확대 전)로 계산하고 문서에는 비율(0..1)로 저장한다.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import s from './nle.module.css';
import type { VideoDoc, SceneLayer, TextLayer } from '@/features/video/utils/scene-doc';
import type { SceneLayers } from '@/features/video/services/layers';
import { layerState } from '@/features/video/utils/playback';
import { updateLayer } from '@/features/video/utils/timeline';
import type { Selection, SetDoc } from './types';

type Handle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'w' | 'e' | 'n' | 's';
type Rect = { x: number; y: number; w: number; h: number };
const SNAP = 12;

/** 요소가 화면에서 차지하는 자리(px). 글자 높이는 서버가 그린 SVG 높이(없으면 크기로 어림). */
export function layerRect(l: SceneLayer, layers: SceneLayers | null, W: number, H: number): Rect {
  const e = layers?.elements[l.id],
    h = l.kind === 'image' ? l.h * H : e && 'height' in e ? e.height : l.size * l.lineHeight * 1.2;
  return { x: l.x * W, y: l.y * H, w: l.w * W, h };
}

export function Canvas({
  doc,
  index,
  local,
  layers,
  sel,
  setSel,
  setDoc,
  scale,
  frameEl,
  active,
}: {
  doc: VideoDoc;
  index: number;
  local: number;
  layers: SceneLayers | null;
  sel: Selection;
  setSel: (s: Selection) => void;
  setDoc: SetDoc;
  scale: number;
  frameEl: React.RefObject<HTMLDivElement | null>;
  active: boolean;
}) {
  const scene = doc.scenes[index],
    W = layers?.width ?? 1080,
    H = layers?.height ?? 1920;
  const drag = useRef<{
    h: Handle;
    id: string;
    x0: number;
    y0: number;
    base: VideoDoc;
    l: SceneLayer;
    r: Rect;
    moved: boolean;
    pointer: number;
  } | null>(null);
  const [guides, setGuides] = useState<{ v?: number; h?: number }>({}),
    [editing, setEditing] = useState<
      | { kind: 'layer'; id: string; text: string }
      | { kind: 'field'; field: 'headline' | 'body'; text: string }
      | null
    >(null);
  // 자막 끌기(영상 전체 자막 위치): 지금 보이는 자막 글자 자리를 재서 그 위에 잡을 곳을 둔다.
  // 끄는 동안은 화면에서만 옮겨 보이고(서버에 다시 묻지 않게), 놓을 때 문서에 저장한다.
  const [capBox, setCapBox] = useState<Rect | null>(null),
    capDrag = useRef<{
      x0: number;
      y0: number;
      box: Rect;
      pointer: number;
      dx: number;
      dy: number;
      moved: boolean;
    } | null>(null);
  const capEls = () => [
    ...(frameEl.current?.querySelectorAll<HTMLElement>('[data-caption]') ?? []),
  ];
  useLayoutEffect(() => {
    if (capDrag.current) return;
    const f = frameEl.current;
    if (!active || !f) {
      if (capBox) setCapBox(null);
      return;
    }
    const fr = f.getBoundingClientRect();
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const p of f.querySelectorAll('[data-caption] path')) {
      const r = p.getBoundingClientRect();
      if (!r.width || !r.height || (p as SVGElement).style.visibility === 'hidden') continue;
      x0 = Math.min(x0, r.left);
      y0 = Math.min(y0, r.top);
      x1 = Math.max(x1, r.right);
      y1 = Math.max(y1, r.bottom);
    }
    const box =
      x1 > x0
        ? {
            x: (x0 - fr.left) / scale,
            y: (y0 - fr.top) / scale,
            w: (x1 - x0) / scale,
            h: (y1 - y0) / scale,
          }
        : null;
    const same =
      box &&
      capBox &&
      Math.abs(box.x - capBox.x) +
        Math.abs(box.y - capBox.y) +
        Math.abs(box.w - capBox.w) +
        Math.abs(box.h - capBox.h) <
        1;
    if (!same && (box || capBox)) setCapBox(box);
  });
  // 새 자막 그림이 오면(저장한 위치로 다시 그려짐) 끄는 동안 걸어 둔 이동을 지운다.
  useEffect(() => {
    for (const el of capEls()) el.style.transform = '';
  }, [layers]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!active || !scene) return null;
  const capBegin = (e: React.PointerEvent) => {
    if (e.button !== 0 || !capBox || editing) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toFrame(e);
    capDrag.current = {
      x0: p.x,
      y0: p.y,
      box: capBox,
      pointer: e.pointerId,
      dx: 0,
      dy: 0,
      moved: false,
    };
  };
  const capMove = (e: React.PointerEvent) => {
    const d = capDrag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = toFrame(e);
    let dx = p.x - d.x0;
    const dy = p.y - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    // 가로 가운데에 붙는다.
    const cx = d.box.x + d.box.w / 2 + dx,
      g: { v?: number } = {};
    if (Math.abs(cx - W / 2) < SNAP) {
      dx = W / 2 - d.box.x - d.box.w / 2;
      g.v = W / 2;
    }
    setGuides(g);
    d.dx = dx;
    d.dy = dy;
    for (const el of capEls()) el.style.transform = `translate(${dx}px,${dy}px)`;
    (e.currentTarget as HTMLElement).style.transform = `translate(${dx}px,${dy}px)`;
  };
  const capEnd = (e: React.PointerEvent) => {
    const d = capDrag.current;
    if (!d || d.pointer !== e.pointerId) return;
    capDrag.current = null;
    setGuides({});
    (e.currentTarget as HTMLElement).style.transform = '';
    if (!d.moved) return;
    const c = (v: number) => Math.round(Math.min(0.95, Math.max(0.05, v)) * 1000) / 1000;
    setDoc(
      {
        ...doc,
        captionPos: {
          x: c((d.box.x + d.box.w / 2 + d.dx) / W),
          y: c((d.box.y + d.box.h / 2 + d.dy) / H),
        },
      },
      '자막 위치'
    );
  };

  const toFrame = (e: React.PointerEvent) => {
    const r = frameEl.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const selected = sel.kind === 'layer' && sel.i === index ? sel.id : null;

  const begin = (e: React.PointerEvent, l: SceneLayer, h: Handle) => {
    if (e.button !== 0 || editing) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const p = toFrame(e);
    drag.current = {
      h,
      id: l.id,
      x0: p.x,
      y0: p.y,
      base: doc,
      l,
      r: layerRect(l, layers, W, H),
      moved: false,
      pointer: e.pointerId,
    };
    setSel({ kind: 'layer', i: index, id: l.id });
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const p = toFrame(e),
      dx = p.x - d.x0,
      dy = p.y - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    const { l, r } = d,
      patch: Record<string, number> = {};
    if (d.h === 'move') {
      // 화면 가운데·안전 여백·가장자리에 붙는다.
      let x = r.x + dx,
        y = r.y + dy;
      const g: { v?: number; h?: number } = {},
        side = Math.round(W * 0.075);
      const cx = x + r.w / 2,
        cy = y + r.h / 2;
      if (Math.abs(cx - W / 2) < SNAP) {
        x = W / 2 - r.w / 2;
        g.v = W / 2;
      } else if (Math.abs(x - side) < SNAP) {
        x = side;
        g.v = side;
      } else if (Math.abs(x + r.w - (W - side)) < SNAP) {
        x = W - side - r.w;
        g.v = W - side;
      }
      if (Math.abs(cy - H / 2) < SNAP) {
        y = H / 2 - r.h / 2;
        g.h = H / 2;
      }
      setGuides(g);
      patch.x = x / W;
      patch.y = y / H;
    } else if (d.h === 'e' || d.h === 'w') {
      const w = Math.max(W * 0.05, d.h === 'e' ? r.w + dx : r.w - dx);
      patch.w = w / W;
      if (d.h === 'w') patch.x = (r.x + r.w - w) / W;
    } else if (d.h === 'n' || d.h === 's') {
      if (l.kind !== 'image') return;
      const h = Math.max(H * 0.02, d.h === 's' ? r.h + dy : r.h - dy);
      patch.h = h / H;
      if (d.h === 'n') patch.y = (r.y + r.h - h) / H;
    } else {
      // 모서리: 비율대로. 글자는 글자 크기와 폭을 같이 키운다.
      // 가로·세로 중 많이 움직인 쪽(요소 크기 대비)을 따른다.
      const sx = d.h === 'se' || d.h === 'ne' ? 1 : -1,
        sy = d.h === 'se' || d.h === 'sw' ? 1 : -1,
        fx = (sx * dx) / r.w,
        fy = (sy * dy) / r.h,
        f = Math.max(0.1, 1 + (Math.abs(fx) >= Math.abs(fy) ? fx : fy));
      const nw = r.w * f,
        nh = r.h * f;
      if (l.kind === 'text') {
        const size = Math.min(240, Math.max(16, Math.round(l.size * f)));
        const k = size / l.size;
        patch.size = size;
        patch.w = (r.w * k) / W;
        if (sx < 0) patch.x = (r.x + r.w - r.w * k) / W;
        if (d.h === 'nw' || d.h === 'ne') patch.y = (r.y + r.h - r.h * k) / H;
      } else {
        patch.w = nw / W;
        patch.h = nh / H;
        if (sx < 0) patch.x = (r.x + r.w - nw) / W;
        if (d.h === 'nw' || d.h === 'ne') patch.y = (r.y + r.h - nh) / H;
      }
    }
    for (const k of Object.keys(patch)) patch[k] = Math.round(patch[k] * 10000) / 10000;
    setDoc(updateLayer(d.base, index, d.id, patch), '요소 옮기기');
  };
  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    drag.current = null;
    setGuides({});
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end };

  const commit = () => {
    if (!editing) return;
    const t = editing.text;
    if (editing.kind === 'layer') {
      if (t.trim()) setDoc(updateLayer(doc, index, editing.id, { text: t }), '요소 글');
    } else
      setDoc(
        {
          ...doc,
          scenes: doc.scenes.map((x, k) => (k === index ? { ...x, [editing.field]: t } : x)),
        },
        '화면 글'
      );
    setEditing(null);
  };
  const editBox = (
    r: Rect,
    style: { size: number; weight: number; align: string; lineHeight: number; color: string }
  ) => (
    <textarea
      className={s.inlineEdit}
      autoFocus
      onFocus={e => e.currentTarget.select()}
      value={editing!.text}
      aria-label="글 고치기"
      onChange={e => setEditing({ ...editing!, text: e.target.value })}
      onBlur={commit}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape') setEditing(null);
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commit();
      }}
      onPointerDown={e => e.stopPropagation()}
      style={{
        left: r.x,
        top: r.y,
        width: r.w,
        minHeight: r.h,
        fontSize: style.size,
        fontWeight: style.weight,
        textAlign: style.align as 'left',
        lineHeight: style.lineHeight,
        color: style.color,
      }}
    />
  );

  const visible = (scene.layers ?? []).filter(l => layerState(l, local));
  const boxes = layers?.boxes ?? [];
  return (
    <div
      className={s.canvas}
      style={{ '--k': 1 / scale } as React.CSSProperties}
      onPointerDown={e => {
        if (e.target === e.currentTarget && !editing) setSel({ kind: 'scene', i: index });
      }}
    >
      {/* 자막: 끌어서 영상 전체 자막 위치를 옮긴다. 요소·제목보다 아래에 깔아 그것들을 먼저 잡게 한다. */}
      {capBox && !editing && (
        <div
          className={s.hit}
          data-kind="caption"
          title="끌어서 자막 위치 옮기기 (영상 전체)"
          aria-label="자막 위치 옮기기"
          style={{
            left: capBox.x - 8,
            top: capBox.y - 8,
            width: capBox.w + 16,
            height: capBox.h + 16,
            cursor: 'move',
          }}
          onPointerDown={capBegin}
          onPointerMove={capMove}
          onPointerUp={capEnd}
          onPointerCancel={capEnd}
        />
      )}
      {/* 템플릿 제목·본문: 눌러 고르고 두 번 눌러 그 자리에서 고친다. */}
      {boxes.map(b => {
        const on = sel.kind === 'text' && sel.i === index && sel.field === b.field,
          ed = editing?.kind === 'field' && editing.field === b.field;
        return ed ? (
          <div key={b.field}>{editBox(b, b)}</div>
        ) : (
          <div
            key={b.field}
            className={s.hit}
            data-selected={on || undefined}
            data-kind="template"
            style={{ left: b.x, top: b.y, width: b.w, height: b.h }}
            onPointerDown={e => {
              e.stopPropagation();
              setSel({ kind: 'text', i: index, field: b.field });
            }}
            onDoubleClick={() =>
              setEditing({ kind: 'field', field: b.field, text: scene[b.field] })
            }
            title={
              b.field === 'headline'
                ? '화면 제목 (두 번 눌러 고치기)'
                : '화면 본문 (두 번 눌러 고치기)'
            }
          />
        );
      })}
      {visible.map(l => {
        const r = layerRect(l, layers, W, H),
          on = selected === l.id,
          ed = editing?.kind === 'layer' && editing.id === l.id;
        if (ed && l.kind === 'text') return <div key={l.id}>{editBox(r, l)}</div>;
        return (
          <div
            key={l.id}
            className={s.hit}
            data-selected={on || undefined}
            style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
            onPointerDown={e => begin(e, l, 'move')}
            {...handlers}
            onDoubleClick={() => {
              if (l.kind === 'text')
                setEditing({ kind: 'layer', id: l.id, text: (l as TextLayer).text });
            }}
          >
            {on &&
              (
                [
                  'w',
                  'e',
                  ...(l.kind === 'image' ? ['n', 's'] : []),
                  'nw',
                  'ne',
                  'sw',
                  'se',
                ] as Handle[]
              ).map(h => (
                <span
                  key={h}
                  className={s.handle}
                  data-h={h}
                  onPointerDown={e => begin(e, l, h)}
                  {...handlers}
                />
              ))}
          </div>
        );
      })}
      {guides.v !== undefined && <div className={s.guideV} style={{ left: guides.v }} />}
      {guides.h !== undefined && <div className={s.guideH} style={{ top: guides.h }} />}
    </div>
  );
}
