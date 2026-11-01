// 음성 트랙(11/2): 장면마다 낭독 목소리·빠르기, 낭독과 따로 쓴 자막, 타임라인 음성 블록 자리.
import { estimateNarrationSeconds } from './narration';
import type { Caption, VideoDoc, VideoScene, VideoVoice } from './scene-doc';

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
