// 음성 트랙(11/2): 장면마다 낭독 목소리·빠르기, 낭독과 따로 쓴 자막, 타임라인 음성 블록 자리.
import { estimateNarrationSeconds } from './narration';
import {
  captionsFromText,
  type Caption,
  type VideoDoc,
  type VideoScene,
  type VideoVoice,
} from './scene-doc';

const round = (n: number) => Math.round(n * 100) / 100;

/** 장면 목소리가 있으면 그것, 없으면 영상 전체 목소리. */
export const sceneVoice = (doc: VideoDoc, scene: VideoScene): VideoVoice | undefined =>
  scene.voice ?? doc.voice;

const plain = (t: string) => t.replace(/[\s*.,!?…~·'"“”‘’()\-]/g, '');
/** 자막이 낭독 문장을 그대로 나눈 것인지(자막이 없어도 낭독을 따른다). */
export function followsNarration(scene: VideoScene) {
  if (!scene.captions.length) return true;
  return plain(scene.captions.map(c => c.text).join('')) === plain(scene.narration);
}

/**
 * 음성으로 만든 자막(speech)을 받아 장면에 쓸 자막을 돌려준다. 낭독을 따르는 자막이면 그대로,
 * 따로 쓴 자막이면 글은 두고 음성이 말하는 구간(첫 시작~끝)에 글 길이 비율로 놓는다.
 */
export function captionsForSpeech(scene: VideoScene, speech: Caption[]): Caption[] {
  if (followsNarration(scene) || !speech.length) return speech.length ? speech : scene.captions;
  const from = speech[0].start,
    to = speech[speech.length - 1].end,
    weights = scene.captions.map(c => Math.max(0.5, estimateNarrationSeconds(c.text))),
    total = weights.reduce((a, b) => a + b, 0);
  let t = from;
  return scene.captions.map((c, i) => {
    const start = round(t);
    t += ((to - from) * weights[i]) / total;
    return { start, end: i === weights.length - 1 ? round(to) : round(t), text: c.text };
  });
}

/** 타임라인 음성 블록 자리(장면 안 초): 말 시작부터 끝 여유 앞까지. 낭독·녹음이 없으면 null. */
export function voiceSpan(scene: VideoScene): { start: number; end: number } | null {
  if (!scene.narration.trim() && !scene.voiceTake) return null;
  const start = scene.lead ?? 0;
  return { start, end: round(Math.max(start + 0.3, scene.seconds - (scene.hold ?? 0))) };
}

/** 낭독 문장을 1배속으로 읽는 예상 시간(초). */
export const naturalVoiceSeconds = (narration: string) =>
  estimateNarrationSeconds(narration.replace(/\*/g, ''));
export const VOICE_SPEED_MIN = 0.7,
  VOICE_SPEED_MAX = 1.3;

const withScene = (doc: VideoDoc, i: number, scene: VideoScene): VideoDoc => ({
  ...doc,
  scenes: doc.scenes.map((x, k) => (k === i ? scene : x)),
});
/** 장면 끝이 바뀔 때 요소 시간: 끝까지 가던 요소는 새 끝까지, 넘치는 것은 잘라 낸다. */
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
 * 음성 길이를 seconds초로: 장면 말 빠르기를 0.7~1.3배(0.05 단위) 안에서 맞춘다. 말 시작·끝 여유는 그대로,
 * 장면 길이는 말 시작 + 음성 + 끝 여유. 자동 자막은 음성 길이에 맞춰 늘고 줄며, 손으로 정한 자막은 장면 안에서 자른다.
 */
export function setVoiceLength(doc: VideoDoc, i: number, seconds: number): VideoDoc {
  const s = doc.scenes[i];
  if (!s?.narration.trim()) return doc;
  // 지금 보이는 음성 길이 × 지금 빠르기 = 1배속 길이(마지막 렌더가 잰 실제 길이를 따른다).
  const old = voiceSpan(s)!,
    oldLen = Math.max(0.1, old.end - old.start),
    nat = oldLen * (sceneVoice(doc, s)?.speed ?? 1),
    raw = Math.round((nat / Math.max(0.1, seconds)) * 20) / 20,
    speed = round(Math.min(VOICE_SPEED_MAX, Math.max(VOICE_SPEED_MIN, raw))),
    lead = s.lead ?? 0,
    len = round(nat / speed),
    total = round(Math.max(1, lead + len + (s.hold ?? 0)));
  const captions =
    s.captionTiming === 'manual'
      ? s.captions
          .map(c => ({ ...c, end: Math.min(c.end, total) }))
          .filter(c => c.end - c.start >= 0.2)
      : s.captions.map(c => ({
          ...c,
          start: round(lead + Math.max(0, c.start - lead) * (len / oldLen)),
          end: round(Math.min(total, lead + Math.max(0, c.end - lead) * (len / oldLen))),
        }));
  return withScene(doc, i, {
    ...fitLayers(s, s.seconds, total),
    voice: { name: sceneVoice(doc, s)?.name ?? 'alloy', speed },
    seconds: total,
    captions,
  });
}

/** 음성 장면에서 자막 시간을 손으로 바꿨다고 표시한다(MP4에서도 그 시간을 쓴다). 음성이 없는 장면은 그대로. */
export function manualCaptions(doc: VideoDoc, i: number): VideoDoc {
  const s = doc.scenes[i];
  if (!s?.narration.trim() || s.captionTiming === 'manual') return doc;
  return withScene(doc, i, { ...s, captionTiming: 'manual' });
}
/** 손으로 정한 자막 시간을 버리고, 낭독 문장대로 음성 구간에 다시 나눈다. */
export function resetCaptionsToVoice(doc: VideoDoc, i: number): VideoDoc {
  const s = doc.scenes[i],
    span = s && voiceSpan(s);
  if (!s || !span) return doc;
  const next: VideoScene = {
    ...s,
    captions: captionsFromText(s.narration.replace(/\*/g, ''), span.end - span.start).map(c => ({
      ...c,
      start: round(c.start + span.start),
      end: round(c.end + span.start),
    })),
  };
  delete next.captionTiming;
  return withScene(doc, i, next);
}
