// 편집기 뷰어가 장면을 그릴 층(배경·글자·자막 SVG). 최종 렌더와 같은 그리기 함수를 쓰므로 뷰어 화면이 곧 MP4 화면이다.
import { phraseCaptions } from '@/features/video/utils/phrases';
import { validateVideoDoc, type VideoDoc } from '@/features/video/utils/scene-doc';
import { frameSize, sceneFrameSvg, captionSvg } from '@/features/video/render/scene-frame';
import {
  magazineLayout,
  magazineOverlaySvg,
  magazinePlainBackgroundSvg,
  magazineCaptionSvg,
  type Panel,
} from '@/features/video/render/magazine';
import { inkCount } from '@/features/video/render/text-outline';
import { textLayerSvg } from '@/features/video/render/layers';
import type { TemplateBox } from '@/features/video/render/template-text';
import {
  visualParts,
  countPartSvg,
  boardBackgroundSvg,
  boardCaptionSvg,
  type VisualPart,
} from '@/features/video/render/visual';
import { countFrames } from '@/features/video/utils/motion';
import { motionOf } from '@/features/video/utils/visual';

/**
 * - magazine: 배경(`background` 또는 브라우저가 그리는 사진·영상, `panel` 칸 안)만 움직이고 `overlay` 글자 층은 서서히 나타난다.
 * - classic: 사진·영상 위에 `overlay`(그늘·글자)를 얹은 한 장이 통째로 움직인다. 미디어가 없으면 `overlay`가 바탕까지 그린 한 장이다.
 * - card: 사진 한 장이 화면 전체. 글자 층이 없다.
 */
export interface SceneLayers {
  look: 'magazine' | 'classic' | 'card' | 'board';
  width: number;
  height: number;
  panel: Panel | null;
  background?: string;
  overlay?: string;
  captions: { start: number; end: number; glyphs: number; svg: string }[];
  /** 글자 요소 그림(요소 왼쪽 위 기준). 위치·시간은 문서에서 읽으므로 옮겨도 다시 받지 않는다. 글꼴에 없는 글자는 error. */
  elements: Record<string, { svg: string; width: number; height: number } | { error: string }>;
  /** 템플릿 제목·본문 자리(뷰어에서 눌러 고치기·자유 배치로 풀기). */
  boxes: TemplateBox[];
  /** 정보 전달 판: 요소 부분(자리·크기 px)과 카운트업 단계 그림(부분 시작 기준 초). */
  visual?: { parts: VisualPart[]; counts: Record<string, { t: number; svg: string }[]> };
}

/** 같은 화면에 SVG 여러 장을 직접 넣으면 그라데이션·필터 id가 겹쳐 엉뚱한 것을 가리킨다. 장면·층마다 앞머리를 붙인다. */
export const scopeIds = (svg: string, prefix: string) =>
  svg
    .replace(/\bid="([^"]+)"/g, `id="${prefix}-$1"`)
    .replace(/url\(#([^)]+)\)/g, `url(#${prefix}-$1)`);
const norm = (t: string) => t.replace(/\s+/g, ' ').trim();

export function sceneLayers(doc: VideoDoc, index: number): SceneLayers {
  const s = doc.scenes[index];
  if (!s) throw new Error('장면 번호를 확인해 주세요.');
  const { width, height } = frameSize(doc.ratio),
    p = (k: string) => `s${index}${k}`,
    boxes: TemplateBox[] = [];
  const elements: SceneLayers['elements'] = {};
  for (const l of s.layers ?? [])
    if (l.kind === 'text') {
      try {
        elements[l.id] = textLayerSvg(l, s, doc);
      } catch (e) {
        elements[l.id] = { error: (e as Error).message };
      }
    }
  if (doc.look === 'board') {
    const parts = visualParts(s, doc).map((x, k) => ({ ...x, svg: scopeIds(x.svg, p(`v${k}`)) })),
      counts: Record<string, { t: number; svg: string }[]> = {};
    const nv = s.visual?.kind === 'number' ? s.visual : undefined,
      secs = s.visual ? motionOf(s.visual).seconds : undefined;
    for (const [k, x] of parts.entries())
      if (x.role === 'count' && x.countValue)
        counts[x.id] = countFrames(x.countValue, secs, nv?.from).map(f => ({
          t: f.t,
          svg: scopeIds(countPartSvg(x, s, doc, f.text), p(`v${k}`)),
        }));
    return {
      look: 'board',
      width,
      height,
      panel: null,
      background: scopeIds(boardBackgroundSvg(doc, s), p('b')),
      captions: captions(doc, index, false),
      elements,
      boxes,
      visual: { parts, counts },
    };
  }
  if (s.card && s.image)
    return {
      look: 'card',
      width,
      height,
      panel: { x: 0, y: 0, w: width, h: height },
      captions: captions(doc, index, false),
      elements,
      boxes,
    };
  if (doc.look === 'magazine') {
    const lay = magazineLayout(s, doc, index),
      media = !!(s.image || s.video);
    return {
      look: 'magazine',
      width,
      height,
      panel: media ? lay.panel : null,
      background: media ? undefined : scopeIds(magazinePlainBackgroundSvg(s, doc, index), p('b')),
      overlay: scopeIds(magazineOverlaySvg(s, doc, index, boxes), p('o')),
      captions: captions(doc, index, true),
      elements,
      boxes,
    };
  }
  const media = !!(s.image || s.video);
  return {
    look: 'classic',
    width,
    height,
    panel: media ? { x: 0, y: 0, w: width, h: height } : null,
    overlay: scopeIds(sceneFrameSvg(s, doc, { overlay: media, boxes }), p('o')),
    captions: captions(doc, index, false),
    elements,
    boxes,
  };
}

function captions(doc: VideoDoc, index: number, mag: boolean) {
  const s = doc.scenes[index];
  if (doc.burnCaptions === false) return [];
  const ml = mag ? magazineLayout(s, doc, index) : null,
    y = ml ? { y: ml.captionY, x: ml.captionX, w: ml.captionW } : 0;
  // 매거진은 제목·본문과 같은 자막을 화면에 두 번 쓰지 않는다(렌더와 같은 규칙).
  // 숏폼 낭독 장면은 렌더와 같이 한 줄 구절 자막으로 보여 준다.
  const list =
    doc.format === 'short' && (s.voiceTake || s.narration.trim())
      ? phraseCaptions(s.captions, s.seconds)
      : s.captions;
  return list
    .filter(c => !mag || (norm(c.text) !== norm(s.headline) && norm(c.text) !== norm(s.body)))
    .map((c, k) => ({
      start: c.start,
      end: c.end,
      glyphs: inkCount(c.text),
      svg: scopeIds(
        doc.look === 'board'
          ? boardCaptionSvg(c.text, doc, s.keywords ?? [])
          : mag
            ? magazineCaptionSvg(c.text, doc, s.keywords ?? [], y)
            : captionSvg(c.text, doc.captionStyle, doc, s.keywords ?? []),
        `s${index}c${k}`
      ),
    }));
}

/** 편집 중인 문서로 장면 층을 만든다. 사진·영상 데이터는 보내지 않으므로(자리표시 값) 요청이 작다. */
export function layersFor(raw: unknown, indexes: unknown) {
  const doc = validateVideoDoc(raw);
  const list = Array.isArray(indexes) ? indexes : doc.scenes.map((_, i) => i);
  if (
    list.length > doc.scenes.length ||
    !list.every(i => Number.isInteger(i) && i >= 0 && i < doc.scenes.length)
  )
    throw new Error('장면 번호를 확인해 주세요.');
  const out: Record<number, SceneLayers | { error: string }> = {};
  // 글꼴에 없는 글자는 그 장면만 오류로 돌려준다(다른 장면은 그대로 보인다).
  for (const i of list as number[]) {
    try {
      out[i] = sceneLayers(doc, i);
    } catch (e) {
      out[i] = { error: (e as Error).message };
    }
  }
  return { layers: out };
}
