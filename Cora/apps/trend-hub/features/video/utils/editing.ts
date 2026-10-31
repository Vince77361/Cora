// 영상 문서를 고치는 순수 편집 함수와 실행 취소 기록.
import type { VideoDoc, SceneChart, VideoScene } from './scene-doc';
import { splitSentences, SCENE_MIN_SECONDS, docLimits } from './scene-doc';
import type { FontId } from '@/features/video/render/text-outline';

/** 영상 문서에 대한 순수한 편집. 모든 함수는 입력을 바꾸지 않고 새 문서를 돌려준다. */
const copy = (d: VideoDoc): VideoDoc => structuredClone(d);
const HEX = /^#[0-9a-fA-F]{6}$/;
const occurrences = (text: string, word: string) => (word ? text.split(word).length - 1 : 0);

/** 한 단어가 영상 전체 자막에 몇 번 나오는지("모두 바꾸기 (n)"의 숫자). */
export const countWord = (d: VideoDoc, word: string) =>
  d.scenes.reduce((n, s) => n + s.captions.reduce((m, c) => m + occurrences(c.text, word), 0), 0);

/**
 * D122 단어 고치기. 자막 하나: 그 자막과 짝이 되는 내레이션 문장이 바뀌어 다음 렌더에서 음성이
 * 고친 문장을 말한다. `all`: 영상의 모든 자막과 내레이션.
 */
export function replaceWord(
  d: VideoDoc,
  from: string,
  to: string,
  where: { scene: number; caption: number } | { all: true }
): VideoDoc {
  if (!from.trim()) throw new Error('바꿀 단어를 입력해 주세요.');
  if (to.length > 200) throw new Error('바꿀 글은 200자 이내입니다.');
  const out = copy(d);
  if ('all' in where) {
    for (const s of out.scenes) {
      s.captions.forEach(c => {
        c.text = c.text.split(from).join(to);
      });
      s.narration = s.narration.split(from).join(to);
    }
    return out;
  }
  const s = out.scenes[where.scene],
    c = s?.captions[where.caption];
  if (!c) throw new Error('고칠 자막을 찾을 수 없습니다.');
  const before = c.text;
  c.text = before.split(from).join(to);
  if (s.narration.includes(before)) s.narration = s.narration.replace(before, c.text);
  return out;
}

/** D119: 바이트가 아니라 글자(코드 포인트)로 센다. 제한을 넘으면 경고일 뿐 막지 않는다. */
export function textLimit(text: string, max: number | undefined) {
  const count = Array.from(text).length;
  return { count, max: max ?? null, over: max !== undefined && count > max };
}

/** D121: 고른 장면의 사진을 한 번에 바꾼다. */
export function swapPhoto(d: VideoDoc, scene: number, image: string): VideoDoc {
  if (!Number.isInteger(scene) || scene < 0 || scene >= d.scenes.length)
    throw new Error('사진을 바꿀 장면을 골라 주세요.');
  const out = copy(d);
  out.scenes[scene].image = image;
  return out;
}
export const usedPhotos = (d: VideoDoc) =>
  new Set(d.scenes.flatMap(s => (s.image ? [s.image] : [])));

/** D120: "이 글만"은 장면별 지정을 두고, "전체 글"은 영상 스타일을 정하며 모든 장면별 지정을 지운다. */
export function setTextStyle(
  d: VideoDoc,
  style: { font?: FontId; color?: string },
  where: { scene: number } | { all: true }
): VideoDoc {
  if (style.font !== undefined && style.font !== 'pretendard' && style.font !== 'noto-sans-kr')
    throw new Error('번들 글꼴(프리텐다드, Noto Sans KR)만 쓸 수 있습니다.');
  if (style.color !== undefined && !HEX.test(style.color))
    throw new Error('글자 색은 #RRGGBB 형식입니다.');
  const out = copy(d);
  if ('all' in where) {
    if (style.font) out.font = style.font;
    if (style.color) out.textColor = style.color;
    for (const s of out.scenes) {
      delete s.font;
      delete s.textColor;
    }
    return out;
  }
  const s = out.scenes[where.scene];
  if (!s) throw new Error('글자 스타일을 바꿀 장면을 골라 주세요.');
  if (style.font) s.font = style.font;
  if (style.color) s.textColor = style.color;
  return out;
}

/** F055: 차트 행을 평범한 글로, 한 줄에 "이름: 숫자" 하나씩(숫자의 쉼표는 괜찮다). */
export const chartToText = (c: SceneChart | undefined) =>
  c ? c.items.map(i => `${i.label}: ${i.value}`).join('\n') : '';
export function chartFromText(text: string, unit: string): SceneChart | undefined {
  const lines = text
    .split('\n')
    .map(l => l.trim())
    .filter(Boolean);
  if (!lines.length) return undefined;
  return {
    unit: unit.trim(),
    items: lines.map((l, k) => {
      const m = /^(.+?)\s*[:：]\s*([\d,]+(?:\.\d+)?)\s*$/.exec(l);
      if (!m) throw new Error(`차트 ${k + 1}번째 줄은 "이름: 숫자" 형식으로 적어 주세요.`);
      return { label: m[1].trim(), value: Number(m[2].replace(/,/g, '')) };
    }),
  };
}

/**
 * 장면 하나를 `at`초에서 둘로 나눈다(각 부분은 최소 1초). 자막은 시작한 쪽으로 가고
 * (자르는 지점을 넘는 자막은 그 지점까지로 줄인다), 영상 클립은 앞 부분이 멈춘 곳에서 이어지며,
 * 내레이션은 자막과 문장 단위로 맞으면 자막을 따라가고 아니면 앞 부분에 남는다.
 */
export function splitScene(d: VideoDoc, index: number, at: number, newId: string): VideoDoc {
  const s = d.scenes[index];
  if (!s) throw new Error('나눌 장면을 골라 주세요.');
  if (d.scenes.length >= docLimits(d).scenes)
    throw new Error(`장면은 ${docLimits(d).scenes}개까지입니다.`);
  const cut = Math.round(at * 10) / 10;
  if (!(cut >= SCENE_MIN_SECONDS && s.seconds - cut >= SCENE_MIN_SECONDS))
    throw new Error(
      `나눌 위치는 ${SCENE_MIN_SECONDS}~${Math.round((s.seconds - SCENE_MIN_SECONDS) * 10) / 10}초 사이여야 합니다.`
    );
  const r = (n: number) => Math.round(n * 100) / 100;
  const firstCaps = s.captions
    .filter(c => c.start < cut)
    .map(c => ({ ...c, end: Math.min(c.end, cut) }));
  const secondCaps = s.captions
    .filter(c => c.start >= cut)
    .map(c => ({ ...c, start: r(c.start - cut), end: r(c.end - cut) }));
  const sentences = splitSentences(s.narration),
    byCaption = sentences.length === s.captions.length && sentences.length > 0;
  const a: VideoScene = {
    ...structuredClone(s),
    seconds: cut,
    captions: firstCaps,
    narration: byCaption ? sentences.slice(0, firstCaps.length).join(' ') : s.narration,
  };
  const b: VideoScene = {
    ...structuredClone(s),
    id: newId,
    seconds: r(s.seconds - cut),
    captions: secondCaps,
    narration: byCaption ? sentences.slice(firstCaps.length).join(' ') : '',
  };
  if (s.video) {
    const speed = s.video.speed ?? 1,
      mid = Math.min(s.video.end, r(s.video.start + cut * speed));
    a.video = { ...s.video, end: mid };
    if (mid < s.video.end) b.video = { ...s.video, start: mid };
    else delete b.video;
  }
  if (s.sfx) {
    a.sfx = s.sfx.filter(x => x.at < cut);
    b.sfx = s.sfx.filter(x => x.at >= cut).map(x => ({ ...x, at: r(x.at - cut) }));
    if (!a.sfx.length) delete a.sfx;
    if (!b.sfx.length) delete b.sfx;
  }
  // 요소는 시작한 쪽으로 간다(자르는 지점을 넘는 것은 그 지점까지).
  if (s.layers) {
    a.layers = s.layers.filter(x => x.start < cut).map(x => ({ ...x, end: Math.min(x.end, cut) }));
    b.layers = s.layers
      .filter(x => x.start >= cut)
      .map(x => ({ ...x, start: r(x.start - cut), end: r(x.end - cut) }));
    if (!a.layers.length) delete a.layers;
    if (!b.layers.length) delete b.layers;
  }
  const out = copy(d);
  out.scenes.splice(index, 1, a, b);
  return out;
}

/** 편집기의 실행 취소·다시 실행 스택. 스냅숏은 문서 전체이고 최대 `limit`개만 둔다. */
export interface History {
  past: VideoDoc[];
  future: VideoDoc[];
}
export const emptyHistory = (): History => ({ past: [], future: [] });
export const recordEdit = (h: History, before: VideoDoc, limit = 50): History => ({
  past: [...h.past, before].slice(-limit),
  future: [],
});
export function undoEdit(h: History, current: VideoDoc) {
  const prev = h.past.at(-1);
  if (!prev) return null;
  return { doc: prev, history: { past: h.past.slice(0, -1), future: [current, ...h.future] } };
}
export function redoEdit(h: History, current: VideoDoc) {
  const next = h.future[0];
  if (!next) return null;
  return { doc: next, history: { past: [...h.past, current], future: h.future.slice(1) } };
}

/**
 * 재생 위치에서 장면의 앞부분(before) 또는 뒷부분(after)을 잘라 낸다(Q/W, CapCut·프리미어와 같은 키). 뒤 장면은 그 자리로 붙는다.
 * 영상 장면은 클립 구간도 같이 잘린다. 잘라 낼 부분이나 남길 부분이 1초보다 짧으면 못 자른다.
 */
export function cutAtPlayhead(
  d: VideoDoc,
  index: number,
  at: number,
  side: 'before' | 'after',
  newId: string
): VideoDoc {
  const s = d.scenes[index];
  if (!s) throw new Error('자를 장면이 없습니다.');
  const split = splitScene(d, index, at, newId);
  return {
    ...split,
    scenes: split.scenes.filter((_, k) => k !== (side === 'before' ? index : index + 1)),
  };
}
