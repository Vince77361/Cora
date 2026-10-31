'use client';
// 뷰어가 그릴 장면 층(글자·자막 SVG)을 서버에서 받아 둔다. 글자를 고치는 동안에는 0.25초씩 묶어 바뀐 장면만 다시 받는다.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { VideoDoc, VideoScene } from '@/features/video/utils/scene-doc';
import type { SceneLayers } from '@/features/video/services/layers';
import { api } from '../app';

/** 사진 데이터는 보내지 않는다. 글자 층은 사진이 있는지만 알면 된다. */
export const PLACEHOLDER = 'data:image/png;base64,AA==';
const strip = (s: VideoScene): VideoScene => {
  let x = s.image ? { ...s, image: PLACEHOLDER } : s;
  if (x.image2) x = { ...x, image2: PLACEHOLDER };
  if (x.layers?.some(l => l.kind === 'image'))
    x = {
      ...x,
      layers: x.layers!.map(l => (l.kind === 'image' ? { ...l, src: PLACEHOLDER } : l)),
    };
  // 정보 전달 판의 출처 화면·카드 아이콘도 사진 데이터는 보내지 않는다(뷰어가 받은 그림의 자리표시에 끼운다).
  if (x.visual?.kind === 'source') x = { ...x, visual: { ...x.visual, image: PLACEHOLDER } };
  else if (x.visual?.kind === 'card' && x.visual.icon)
    x = { ...x, visual: { ...x.visual, icon: PLACEHOLDER } };
  return x;
};
/** 요소의 위치·시간·나타남은 그림을 바꾸지 않으므로 다시 받을 기준에서 뺀다(끄는 동안 서버에 묻지 않게). */
const keyScene = (s: VideoScene) => {
  const x = strip(s);
  return x.layers
    ? {
        ...x,
        layers: x.layers.map(({ x: _x, y: _y, start: _s, end: _e, anim: _a, ...rest }) => rest),
      }
    : x;
};
export const stripDoc = (d: VideoDoc): VideoDoc => ({ ...d, scenes: d.scenes.map(strip) });
const styleKey = (d: VideoDoc) =>
  JSON.stringify([
    d.ratio,
    d.font,
    d.textColor,
    d.brand,
    d.accent,
    d.captionStyle,
    d.customCaption,
    d.burnCaptions,
    d.look,
    d.format,
    d.captionPos,
  ]);
/** 장면 층은 문서 모양·장면 번호(표지·번호)·장면 내용으로 정해진다. */
const keyOf = (d: VideoDoc, i: number, style: string) =>
  style + '|' + i + '|' + JSON.stringify(keyScene(d.scenes[i]));

export type LayerResult = SceneLayers | { error: string };
export function useLayers(doc: VideoDoc) {
  const cache = useRef(new Map<string, LayerResult>()),
    [, bump] = useState(0),
    [error, setError] = useState('');
  // 바뀐 장면의 새 층이 오기 전까지는 같은 번호의 마지막 층을 그대로 보여 준다(글자가 깜박이지 않게).
  const lastGood = useRef(new Map<number, SceneLayers>());
  const style = styleKey(doc),
    keys = useMemo(() => doc.scenes.map((_, i) => keyOf(doc, i, style)), [doc, style]);
  const pending = useRef(new Set<string>());
  useEffect(() => {
    const missing = keys
      .map((k, i) => [k, i] as const)
      .filter(([k]) => !cache.current.has(k) && !pending.current.has(k));
    if (!missing.length) return;
    const timer = setTimeout(async () => {
      missing.forEach(([k]) => pending.current.add(k));
      try {
        const r = await api<{ layers: Record<number, LayerResult> }>('/api/cora/video-editor', {
          action: 'layers',
          doc: stripDoc(doc),
          indexes: missing.map(([, i]) => i),
        });
        for (const [k, i] of missing) if (r.layers[i]) cache.current.set(k, r.layers[i]);
        setError('');
      } catch (e) {
        setError((e as Error).message);
      } finally {
        missing.forEach(([k]) => pending.current.delete(k));
        if (cache.current.size > 400) cache.current = new Map([...cache.current].slice(-200));
        bump(n => n + 1);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [keys, doc]);
  const layers: (SceneLayers | null)[] = [],
    errors: (string | undefined)[] = [];
  keys.forEach((k, i) => {
    const v = cache.current.get(k);
    if (v && !('error' in v)) lastGood.current.set(i, v);
    layers.push(lastGood.current.get(i) ?? null);
    errors.push(v && 'error' in v ? v.error : undefined);
  });
  return { layers, errors, error };
}
