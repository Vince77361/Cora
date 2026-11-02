// 영상 문서(장면·자막·내레이션) 타입과 검증(브라우저에서도 쓴다).
import { validateVisual, type SceneVisual, type Ease } from './visual';
import { MAX_PRONOUNCE, type PronounceEntry } from './speech-text';
import { estimateNarrationSeconds } from './narration';
import type { SceneMotion, CaptionPreset } from './video-template';
import type { FontId } from '@/features/video/render/text-outline';
import { OPENAI_VOICES } from './voices';
import { validateGrade, isNeutral, type ColorGrade } from '@/features/video/render/grade';
import { validateSfx, type SceneSfx } from './sfx';
import { validateStyle, type SubtitleStyle } from './render-template';

/**
 * D93/D98 편집 가능한 영상 문서: 장면마다 사진 또는 브랜드색 카드, 화면 제목·본문,
 * 장면 안에서 시작·끝이 따로 있는 문장 자막, 선택적인 내레이션, 움직임이 있다.
 */
export interface Caption {
  start: number;
  end: number;
  text: string;
}
/** 장면 낭독을 본인 목소리로: 올린 녹음 파일(사용자 오디오 폴더)과 길이. 있으면 AI 음성 대신 쓴다. */
export interface VoiceTake {
  file: string;
  seconds: number;
}
export const VOICE_TAKE_LICENSE = '본인 목소리 녹음';
export interface VideoScene {
  voiceTake?: VoiceTake;
  /** 이 장면만 다른 낭독 목소리·빠르기(음성 트랙에서 고른다). 없으면 영상 전체 목소리. */
  voice?: VideoVoice;
  /** 'manual': 음성 장면에서 자막 시간을 손으로 정했다. MP4에서도 음성에 맞춰 다시 나누지 않는다. */
  captionTiming?: 'manual';
  id: string;
  headline: string;
  body: string;
  image?: string;
  /** 숏폼 두 번째 사진: 2~3초마다 바뀌는 컷에서 첫 사진과 번갈아 쓴다(교수님 숏츠 image_prompt_2). */
  image2?: string;
  /** 낭독 장면 시간: 장면이 시작한 뒤 말을 시작하기까지(0~3초), 말이 끝난 뒤 더 머무는 시간(0~10초). 렌더는 음성 길이에 이 둘을 더한다. */
  lead?: number;
  hold?: number;
  background?: string;
  captions: Caption[];
  narration: string;
  motion: SceneMotion;
  seconds: number;
  keywords?: string[];
  font?: FontId;
  textColor?: string;
  video?: {
    source: string;
    start: number;
    end: number;
    speed?: number;
    /** 원본 소리 크기(0~1, 없으면 1). 0이면 원본 소리를 빼고 낭독·음악만. */ volume?: number;
  };
  chart?: SceneChart;
  frame?: SceneFrame;
  color?: ColorGrade;
  sfx?: SceneSfx[];
  /** 사진 한 장이 완성된 카드: 덧그림(그림자·브랜드·제목·본문) 없이 화면을 꽉 채워 그대로 쓴다. */
  card?: true;
  tag?: string;
  /** 정보 전달 영상: 판 위에 그릴 화면 요소(숫자 게이지·흐름·비교표 등). 있으면 사진 대신 이것을 그린다. */
  visual?: SceneVisual;
  /** 정보 전달 판 장면 바탕색: 있으면 흰 판 대신 화면 전체를 이 색으로(레퍼런스 모션 영상). */
  boardBg?: string;
  /** 롱폼 챕터: 이 장면에서 새 챕터가 시작하면 그 제목(유튜브 챕터 목록·화면 제목에 쓴다). */
  chapter?: string;
  /** 이 장면에서 다음 장면으로 넘어가는 전환(없으면 영상 기본값). 마지막 장면은 영상 끝맺음. */
  transition?: Transition;
  /** 이 장면 다음 전환에 걸리는 초(없으면 영상 기본값). */
  transitionSeconds?: number;
  /** 사진 놓기: 'contain'이면 사진 전체가 보이고 빈 곳은 backdrop(흐린 사진·어둡게·밝게·브랜드색). 없으면 꽉 채움. */
  fit?: 'contain';
  backdrop?: Backdrop;
  /** 장면 위에 자유롭게 놓는 글자·이미지 요소(위에서부터가 아니라 배열 순서대로 위로 쌓인다). */
  layers?: SceneLayer[];
}
/**
 * 요소: x·y(왼쪽 위)·w·h는 화면 비율(0..1), start·end는 장면 안 시각.
 * 글자 크기는 화면 px. 나타남: 없음·서서히(0.4초)·떠오름(아래 40px에서 0.4초).
 */
export interface LayerBase {
  id: string;
  start: number;
  end: number;
  x: number;
  y: number;
  w: number;
  anim: 'none' | 'fade' | 'rise' | 'slide';
  /** 나타남 속도 곡선(없으면 끝이 느리게). slide는 왼쪽에서 밀려 들어온다. */ ease?: Ease;
}
export interface TextLayer extends LayerBase {
  kind: 'text';
  text: string;
  size: number;
  weight: 400 | 700;
  color: string;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  letterSpacing: number;
  /** 글자를 감싸는 둥근 상자 색. */
  bg?: string;
  /** 장면 강조 단어를 칠할 색. */
  highlight?: string;
}
export interface ImageLayer extends LayerBase {
  kind: 'image';
  src: string;
  h: number;
  radius: number;
}
export type SceneLayer = TextLayer | ImageLayer;
export const MAX_SCENE_LAYERS = 10,
  LAYER_ANIMS = ['none', 'fade', 'rise', 'slide'] as const;
/** 사진·영상이 화면에 놓이는 방식: x,y는 보이게 둘 지점(0..1), 확대는 1..3(1은 꽉 채움). */
export interface SceneFrame {
  x: number;
  y: number;
  zoom: number;
}
/** 장면 전환: 바로·부드럽게(검은 화면 거쳐)·겹쳐서·밀어내기·닦아내기·확대하며. 뒤의 넷은 다음 장면과 0.3초 겹친다. */
export const TRANSITIONS = [
  'cut',
  'fade',
  'crossfade',
  'slide',
  'wipe',
  'zoom',
  'slideup',
  'wipeup',
] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const BACKDROPS = ['blur', 'dark', 'light', 'brand'] as const;
export type Backdrop = (typeof BACKDROPS)[number];
export const CLIP_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
/** F055: 장면 위에 그리는 간단한 막대 차트(막대 2~6개), 라벨은 번들 글꼴. */
export interface SceneChart {
  unit: string;
  items: { label: string; value: number }[];
}
export interface VideoBgm {
  file: string;
  title: string;
  author: string;
  source: string;
  license: string;
  start: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  duck: boolean;
}
export interface VideoDoc {
  ratio: '4:5' | '1:1' | '9:16' | '16:9' | '3:4';
  font: FontId;
  textColor?: string;
  brand: string;
  accent: string;
  captionStyle: CaptionPreset | 'custom';
  /** captionStyle이 'custom'일 때의 크기(1080폭 기준 px)·색·강조색·위치. 교수님 SubtitleStyle과 같은 범위다. */
  customCaption?: SubtitleStyle;
  /** MP4 안에 넣는 자막 트랙(mov_text)과 언어. 없으면 트랙을 넣지 않는다. */
  subtitleTrack?: { lang: 'kor' | 'eng' };
  /** false면 화면에 자막을 입히지 않는다(SRT와 트랙은 그대로 만든다). */
  burnCaptions?: false;
  /** 장면 전환에 걸리는 초(TRANSITION_MIN~TRANSITION_MAX, 없으면 0.3초). 장면 값이 있으면 그 장면이 먼저다. */
  transitionSeconds?: number;
  transition: Transition;
  scenes: VideoScene[];
  bgm?: VideoBgm;
  voice?: VideoVoice;
  progress?: boolean;
  captionAnim?: 'typewriter';
  /** 디자인: 'magazine'은 표지·본문 레이아웃(에트매거진 류), 없으면 예전 기본 모양. */
  look?: 'magazine' | 'plain' | 'board' | 'reel';
  /** 숏폼(1분까지). 없으면 일반 영상(롱폼). 회의 10/20: 숏폼은 길이를 막고 더 길면 롱폼으로 안내. */
  format?: 'short';
  /** 발음 사전: 음성에만 쓰는 읽기(브랜드 영어 이름 → 한글 읽기). 자막은 쓴 글 그대로. */
  pronounce?: PronounceEntry[];
  /** 자막 위치(영상 전체): 자막 가운데가 놓일 화면 비율 좌표(0.05~0.95). 없으면 자막 모양마다 정해진 자리. */
  captionPos?: { x: number; y: number };
  thumbnail?: VideoThumbnail;
}
/**
 * 썸네일(11/2): 영상과 별개인 표지 한 장. 사진 꽉 채움 + 아래 그라데이션 + 말머리·제목(' / '로 줄 나눔).
 * 영상 안에는 들어가지 않는다. prompt는 AI로 사진을 다시 만들 때 쓰는 설명.
 */
export interface VideoThumbnail {
  title: string;
  kicker?: string;
  image?: string;
  prompt?: string;
}
export const THUMB_KICKER_MAX = 18,
  THUMB_TITLE_MAX = 60;
/** F041: 내레이션 목소리(OpenAI 목소리 이름)와 속도. 무료 합성 음성은 둘 다 무시한다. */
export interface VideoVoice {
  name: (typeof OPENAI_VOICES)[number];
  speed: number;
}

/** 숏폼 최대 길이(초). */
export const SHORT_MAX_SECONDS = 60;
/** 전환 시간 범위(초). 유비 10/29: 사람과 AI 수정이 전환 빠르기를 고른다. */
export const TRANSITION_MIN = 0.1,
  TRANSITION_MAX = 1.5;
export const SCENE_MIN_SECONDS = 1,
  SCENE_MAX_SECONDS = 30,
  MAX_VIDEO_SCENES = 20;
/**
 * 문서 종류별 상한. 숏폼은 짧게(장면 30초·20개·클립 60초·장면당 자막 20개),
 * 롱폼은 제한을 두지 않는다(교수님 10/26: 긴 영상을 올려 자르고 편집해 내보내기). 숫자는 원본 영상 최대 길이(4시간)와 안전 상한일 뿐이다.
 */
export const LONG_MAX_SECONDS = 4 * 3600,
  LONG_MAX_SCENES = 1000,
  LONG_MAX_CAPTIONS = 5000;
export function docLimits(d: { format?: 'short' | null }) {
  return d.format === 'short'
    ? { sceneSeconds: SCENE_MAX_SECONDS, scenes: MAX_VIDEO_SCENES, clipSeconds: 60, captions: 20 }
    : {
        sceneSeconds: LONG_MAX_SECONDS,
        scenes: LONG_MAX_SCENES,
        clipSeconds: LONG_MAX_SECONDS,
        captions: LONG_MAX_CAPTIONS,
      };
}
/** 낭독 장면 말 시작 늦추기·끝 여유 상한(초). */
export const MAX_LEAD = 3,
  MAX_HOLD = 10;
const HEX = /^#[0-9a-fA-F]{6}$/,
  IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const round = (n: number) => Math.round(n * 100) / 100;
const str = (v: unknown, max: number, label: string, required = false) => {
  if (
    typeof v !== 'string' ||
    v.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) ||
    (required && !v.trim())
  )
    throw new Error(`${label}을 확인해 주세요.`);
  return v;
};

/** 자막용 문장 나누기: . ! ? … 와 전각 형태에서 끝나고 부호는 남긴다. */
export function splitSentences(text: string) {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?…。！？])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
}
/** `seconds` 위에 문장마다 예상 읽기 시간에 비례해 자막을 놓는다(narration.ts의 속도). */
export function captionsFromText(text: string, seconds: number): Caption[] {
  const sentences = splitSentences(text);
  if (!sentences.length) return [];
  const weights = sentences.map(s => Math.max(0.5, estimateNarrationSeconds(s))),
    total = weights.reduce((a, b) => a + b, 0);
  let t = 0;
  return sentences.map((s, i) => {
    const start = round(t);
    t += (seconds * weights[i]) / total;
    return { start, end: i === sentences.length - 1 ? round(seconds) : round(t), text: s };
  });
}

/** minScenes: 숏폼은 2장 이상, 롱폼은 1장(긴 영상 한 편)도 된다. 글자 모션처럼 장면 하나로 그리는 곳은 1을 넘긴다. */
/** captionMax: 자막 한 항목의 글자 수 상한. 글자 모션은 줄이 쌓인 자막(최대 6줄)이라 더 크게 쓴다. */
/** 전환 시간 검사(0.1~1.5초, 소수 둘째 자리까지). */
function transitionSecondsOf(v: unknown, where: string) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < TRANSITION_MIN || v > TRANSITION_MAX)
    throw new Error(`${where}전환 시간은 ${TRANSITION_MIN}~${TRANSITION_MAX}초입니다.`);
  return Math.round(v * 100) / 100;
}
export function validateVideoDoc(value: unknown, minScenes?: number, captionMax = 200): VideoDoc {
  if (!value || typeof value !== 'object') throw new Error('영상 문서 형식을 확인해 주세요.');
  const v = value as Record<string, unknown>;
  // 3:4는 교수님 카드 비율(F017)이라 카드→MP4에서 쓴다.
  if (!['4:5', '1:1', '9:16', '16:9', '3:4'].includes(v.ratio as string))
    throw new Error('영상 비율을 확인해 주세요.');
  if (v.font !== 'pretendard' && v.font !== 'noto-sans-kr')
    throw new Error('번들 글꼴(pretendard, noto-sans-kr)만 쓸 수 있습니다.');
  if (typeof v.accent !== 'string' || !HEX.test(v.accent))
    throw new Error('브랜드 색은 #RRGGBB 형식입니다.');
  if (
    !['basic', 'yellow', 'brand-box', 'top-small', 'outline', 'custom'].includes(
      v.captionStyle as string
    )
  )
    throw new Error('자막 스타일을 확인해 주세요.');
  if (!(TRANSITIONS as readonly unknown[]).includes(v.transition))
    throw new Error('장면 전환을 확인해 주세요.');
  const lim = docLimits({ format: v.format === 'short' ? 'short' : undefined }),
    min = minScenes ?? (v.format === 'short' ? 2 : 1);
  if (!Array.isArray(v.scenes) || v.scenes.length < min || v.scenes.length > lim.scenes)
    throw new Error(`장면은 ${min}~${lim.scenes}개입니다.`);
  const ids = new Set<string>();
  const scenes = v.scenes.map((raw, i) => {
    const s = raw as Record<string, unknown>,
      n = i + 1;
    if (typeof s.id !== 'string' || !/^[\w-]{1,60}$/.test(s.id) || ids.has(s.id))
      throw new Error(`${n}번 장면 아이디를 확인해 주세요.`);
    ids.add(s.id);
    if (
      typeof s.seconds !== 'number' ||
      !(s.seconds >= SCENE_MIN_SECONDS && s.seconds <= lim.sceneSeconds)
    )
      throw new Error(`${n}번 장면 길이는 ${SCENE_MIN_SECONDS}~${lim.sceneSeconds}초입니다.`);
    if (!['none', 'fade', 'slide', 'zoom'].includes(s.motion as string))
      throw new Error(`${n}번 장면 움직임을 확인해 주세요.`);
    if (
      s.image !== undefined &&
      (typeof s.image !== 'string' || s.image.length > 8_000_000 || !IMAGE.test(s.image))
    )
      throw new Error(`${n}번 장면 사진 형식을 확인해 주세요.`);
    if (
      s.image2 !== undefined &&
      (typeof s.image2 !== 'string' || s.image2.length > 8_000_000 || !IMAGE.test(s.image2))
    )
      throw new Error(`${n}번 장면 두 번째 사진 형식을 확인해 주세요.`);
    if (s.background !== undefined && (typeof s.background !== 'string' || !HEX.test(s.background)))
      throw new Error(`${n}번 장면 배경 색을 확인해 주세요.`);
    if (!Array.isArray(s.captions) || s.captions.length > lim.captions)
      throw new Error(`${n}번 장면 자막 목록을 확인해 주세요.`);
    let last = 0;
    const captions = s.captions.map(c => {
      const x = c as Record<string, unknown>;
      if (
        typeof x.start !== 'number' ||
        typeof x.end !== 'number' ||
        x.start < last - 1e-6 ||
        x.end <= x.start ||
        x.end > (s.seconds as number) + 1e-6
      )
        throw new Error(`${n}번 장면 자막 시간은 장면 안에서 겹치지 않고 순서대로여야 합니다.`);
      last = x.end;
      return {
        start: x.start,
        end: x.end,
        text: str(x.text, captionMax, `${n}번 장면 자막`, true),
      };
    });
    const scene: VideoScene = {
      id: s.id,
      headline: str(s.headline, 120, `${n}번 장면 제목`),
      body: str(s.body, 300, `${n}번 장면 본문`),
      captions,
      narration: str(s.narration ?? '', 1000, `${n}번 장면 낭독문`),
      motion: s.motion as SceneMotion,
      seconds: s.seconds,
    };
    for (const [k, max, label] of [
      ['lead', MAX_LEAD, '말 시작'],
      ['hold', MAX_HOLD, '끝 여유'],
    ] as const) {
      const v = s[k];
      if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max)
        throw new Error(`${n}번 장면 ${label}${k === 'lead' ? '은' : '는'} 0~${max}초입니다.`);
      if (v > 0) scene[k] = round(v);
    }
    if (s.image !== undefined) scene.image = s.image as string;
    if (s.image2 !== undefined) scene.image2 = s.image2 as string;
    if (s.background !== undefined) scene.background = s.background as string;
    if (s.video !== undefined) {
      const x = s.video as Record<string, unknown>;
      if (
        !x ||
        typeof x.source !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.source) ||
        typeof x.start !== 'number' ||
        typeof x.end !== 'number' ||
        !(x.start >= 0) ||
        !(x.end > x.start) ||
        x.end - x.start > lim.clipSeconds
      )
        throw new Error(`${n}번 장면 영상 구간을 확인해 주세요(최대 ${lim.clipSeconds}초).`);
      scene.video = { source: x.source, start: x.start, end: x.end };
      if (x.speed !== undefined && x.speed !== 1) {
        if (!(CLIP_SPEEDS as readonly unknown[]).includes(x.speed))
          throw new Error(`${n}번 장면 영상 속도는 ${CLIP_SPEEDS.join('·')}배 중 하나입니다.`);
        scene.video.speed = x.speed as number;
      }
      if (x.volume !== undefined && x.volume !== 1) {
        if (typeof x.volume !== 'number' || !(x.volume >= 0 && x.volume <= 1))
          throw new Error(`${n}번 장면 원본 소리 크기는 0~1입니다.`);
        scene.video.volume = round(x.volume);
      }
    }
    if (s.font !== undefined) {
      if (s.font !== 'pretendard' && s.font !== 'noto-sans-kr')
        throw new Error(`${n}번 장면 글꼴은 번들 글꼴만 쓸 수 있습니다.`);
      scene.font = s.font;
    }
    if (s.textColor !== undefined) {
      if (typeof s.textColor !== 'string' || !HEX.test(s.textColor))
        throw new Error(`${n}번 장면 글자 색은 #RRGGBB 형식입니다.`);
      scene.textColor = s.textColor;
    }
    if (s.captionTiming !== undefined && s.captionTiming !== null) {
      if (s.captionTiming !== 'manual')
        throw new Error(`${n}번 장면 자막 시간 방식을 확인해 주세요.`);
      scene.captionTiming = 'manual';
    }
    if (s.voice !== undefined && s.voice !== null) {
      try {
        scene.voice = voice(s.voice);
      } catch (e) {
        throw new Error(`${n}번 장면 ${(e as Error).message}`);
      }
    }
    if (s.voiceTake !== undefined && s.voiceTake !== null) {
      const t = s.voiceTake as Record<string, unknown>;
      if (
        !t ||
        typeof t.file !== 'string' ||
        !/^[\w-]{8,64}\.(mp3|m4a|wav)$/.test(t.file) ||
        typeof t.seconds !== 'number' ||
        !(t.seconds >= 0.5 && t.seconds <= SCENE_MAX_SECONDS)
      )
        throw new Error(`${n}번 장면 내 목소리 녹음을 확인해 주세요(${SCENE_MAX_SECONDS}초 이하).`);
      scene.voiceTake = { file: t.file, seconds: Math.round(t.seconds * 100) / 100 };
    }
    if (s.keywords !== undefined) {
      if (!Array.isArray(s.keywords) || s.keywords.length > 5)
        throw new Error(`${n}번 장면 강조 단어를 확인해 주세요.`);
      scene.keywords = s.keywords.map(k => str(k, 30, `${n}번 장면 강조 단어`, true));
    }
    if (s.tag !== undefined && s.tag !== '') {
      scene.tag = str(s.tag, 24, `${n}번 장면 작은 라벨`);
    }
    if (s.chapter !== undefined && s.chapter !== '') {
      scene.chapter = str(s.chapter, 30, `${n}번 장면 챕터 제목`);
    }
    if (s.visual !== undefined && s.visual !== null)
      scene.visual = validateVisual(s.visual, `${n}번 장면`);
    if (s.boardBg !== undefined && s.boardBg !== '') {
      if (typeof s.boardBg !== 'string' || !HEX.test(s.boardBg))
        throw new Error(`${n}번 장면 바탕색은 #RRGGBB 형식입니다.`);
      scene.boardBg = s.boardBg;
    }
    if (s.chart !== undefined) {
      const c = s.chart as Record<string, unknown>;
      if (!c || !Array.isArray(c.items) || c.items.length < 2 || c.items.length > 6)
        throw new Error(`${n}번 장면 차트는 막대 2~6개입니다.`);
      scene.chart = {
        unit: str(c.unit ?? '', 6, `${n}번 장면 차트 단위`),
        items: c.items.map(raw => {
          const it = raw as Record<string, unknown>;
          if (!it || typeof it.value !== 'number' || !(it.value >= 0 && it.value <= 1e9))
            throw new Error(`${n}번 장면 차트 값은 0 이상 숫자입니다.`);
          return { label: str(it.label, 14, `${n}번 장면 차트 항목 이름`, true), value: it.value };
        }),
      };
    }
    if (s.frame !== undefined) {
      const f = s.frame as Record<string, unknown>,
        ok = (v: unknown, a: number, b: number) => typeof v === 'number' && v >= a && v <= b;
      if (!f || !ok(f.x, 0, 1) || !ok(f.y, 0, 1) || !ok(f.zoom, 1, 3))
        throw new Error(`${n}번 장면 화면 위치·확대를 확인해 주세요(확대 1~3배).`);
      if (!(f.x === 0.5 && f.y === 0.5 && f.zoom === 1))
        scene.frame = {
          x: round(f.x as number),
          y: round(f.y as number),
          zoom: round(f.zoom as number),
        };
    }
    if (s.color !== undefined) {
      const g = validateGrade(s.color, `${n}번 장면`);
      if (!isNeutral(g)) scene.color = g;
    }
    if (s.card !== undefined) {
      if (s.card !== true) throw new Error(`${n}번 장면 카드 표시를 확인해 주세요.`);
      // 카드는 사진 한 장이 전부라서 사진이 없거나 영상·차트와 겹치면 안 된다.
      if (
        s.image === undefined ||
        s.image2 !== undefined ||
        s.video !== undefined ||
        s.chart !== undefined
      )
        throw new Error(`${n}번 카드 장면에는 카드 그림만 있어야 합니다.`);
      scene.card = true;
    }
    if (s.sfx !== undefined) {
      const fx = validateSfx(s.sfx, `${n}번 장면`, s.seconds as number);
      if (fx.length) scene.sfx = fx;
    }
    if (s.transition !== undefined) {
      if (!(TRANSITIONS as readonly unknown[]).includes(s.transition))
        throw new Error(`${n}번 장면 전환을 확인해 주세요.`);
      scene.transition = s.transition as Transition;
    }
    if (s.transitionSeconds !== undefined && s.transitionSeconds !== null)
      scene.transitionSeconds = transitionSecondsOf(s.transitionSeconds, `${n}번 장면 `);
    if (s.fit !== undefined && s.fit !== 'cover') {
      if (s.fit !== 'contain') throw new Error(`${n}번 장면 사진 놓기를 확인해 주세요.`);
      scene.fit = 'contain';
      const b = s.backdrop ?? 'blur';
      if (!(BACKDROPS as readonly unknown[]).includes(b))
        throw new Error(`${n}번 장면 빈 곳 배경을 확인해 주세요.`);
      scene.backdrop = b as Backdrop;
    }
    if (s.layers !== undefined) {
      const l = validateLayers(s.layers, `${n}번 장면`, s.seconds as number);
      if (l.length) scene.layers = l;
    }
    return scene;
  });
  const doc: VideoDoc = {
    ratio: v.ratio as VideoDoc['ratio'],
    font: v.font,
    brand: str(v.brand, 60, '브랜드 이름'),
    accent: v.accent,
    captionStyle: v.captionStyle as VideoDoc['captionStyle'],
    transition: v.transition as Transition,
    scenes,
  };
  if (v.transitionSeconds !== undefined && v.transitionSeconds !== null)
    doc.transitionSeconds = transitionSecondsOf(v.transitionSeconds, '');
  if (v.textColor !== undefined) {
    if (typeof v.textColor !== 'string' || !HEX.test(v.textColor))
      throw new Error('글자 색은 #RRGGBB 형식입니다.');
    doc.textColor = v.textColor;
  }
  if (v.customCaption !== undefined) doc.customCaption = validateStyle(v.customCaption);
  if (doc.captionStyle === 'custom' && !doc.customCaption)
    throw new Error('직접 지정 자막의 크기·색·위치를 정해 주세요.');
  if (v.subtitleTrack !== undefined) {
    const t = v.subtitleTrack as Record<string, unknown>;
    if (!t || typeof t !== 'object' || (t.lang !== 'kor' && t.lang !== 'eng'))
      throw new Error('자막 트랙 언어는 kor 또는 eng입니다.');
    doc.subtitleTrack = { lang: t.lang };
  }
  if (v.burnCaptions !== undefined) {
    if (v.burnCaptions !== false && v.burnCaptions !== true)
      throw new Error('자막 입히기 설정을 확인해 주세요.');
    if (v.burnCaptions === false) doc.burnCaptions = false;
  }
  if (v.bgm !== undefined) doc.bgm = bgm(v.bgm);
  if (v.voice !== undefined) doc.voice = voice(v.voice);
  if (v.thumbnail !== undefined && v.thumbnail !== null) doc.thumbnail = thumbnail(v.thumbnail);
  // plain: 영상 위에 브랜드·그늘을 그리지 않는다(긴 영상 자르기 편집).
  if (v.look !== undefined && v.look !== 'classic') {
    if (v.look !== 'magazine' && v.look !== 'plain' && v.look !== 'board' && v.look !== 'reel')
      throw new Error('디자인 모양을 확인해 주세요.');
    doc.look = v.look;
  }
  if (v.captionAnim !== undefined && v.captionAnim !== 'none') {
    if (v.captionAnim !== 'typewriter') throw new Error('자막 등장 방식을 확인해 주세요.');
    doc.captionAnim = 'typewriter';
  }
  if (v.progress !== undefined) {
    if (typeof v.progress !== 'boolean') throw new Error('진행 막대 설정을 확인해 주세요.');
    if (v.progress) doc.progress = true;
  }
  if (v.format !== undefined && v.format !== null) {
    if (v.format !== 'short') throw new Error('영상 종류를 확인해 주세요.');
    doc.format = 'short';
  }
  if (v.captionPos !== undefined && v.captionPos !== null) {
    const c = v.captionPos as Record<string, unknown>,
      ok = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0.05 && n <= 0.95;
    if (!c || !ok(c.x) || !ok(c.y)) throw new Error('자막 위치를 확인해 주세요.');
    doc.captionPos = { x: round(c.x as number), y: round(c.y as number) };
  }
  if (v.pronounce !== undefined && v.pronounce !== null) {
    if (!Array.isArray(v.pronounce) || v.pronounce.length > MAX_PRONOUNCE)
      throw new Error(`발음 사전은 ${MAX_PRONOUNCE}개까지예요.`);
    const list = v.pronounce.map((e, k) => {
      const x = (e ?? {}) as Record<string, unknown>;
      return {
        from: str(x.from, 40, `발음 사전 ${k + 1}번 원래 글`, true).trim(),
        to: str(x.to, 40, `발음 사전 ${k + 1}번 읽기`, true).trim(),
      };
    });
    if (list.length) doc.pronounce = list;
  }
  return doc;
}
/** 요소 목록 검사. 시간은 장면 안(끝은 장면 길이 이하), 위치는 화면 밖으로 반쯤까지 허용한다. */
export function validateLayers(value: unknown, where: string, seconds: number): SceneLayer[] {
  if (!Array.isArray(value) || value.length > MAX_SCENE_LAYERS)
    throw new Error(`${where} 요소는 ${MAX_SCENE_LAYERS}개까지입니다.`);
  const ids = new Set<string>();
  const num = (v: unknown, a: number, b: number, label: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < a || v > b)
      throw new Error(`${where} ${label}을 확인해 주세요.`);
    return round(v);
  };
  return value.map((raw, k) => {
    const l = raw as Record<string, unknown>,
      m = `요소 ${k + 1}`;
    if (
      !l ||
      typeof l !== 'object' ||
      typeof l.id !== 'string' ||
      !/^[\w-]{1,40}$/.test(l.id) ||
      ids.has(l.id)
    )
      throw new Error(`${where} ${m} 아이디를 확인해 주세요.`);
    ids.add(l.id);
    const start = num(l.start, 0, LONG_MAX_SECONDS, `${m} 시작`),
      end = num(l.end, 0, LONG_MAX_SECONDS, `${m} 끝`);
    if (end <= start || end > seconds + 1e-6)
      throw new Error(`${where} ${m} 시간은 장면 안에서 시작이 끝보다 앞이어야 합니다.`);
    if (!(LAYER_ANIMS as readonly unknown[]).includes(l.anim))
      throw new Error(`${where} ${m} 나타남 효과를 확인해 주세요.`);
    const base: LayerBase = {
      id: l.id,
      start,
      end,
      x: num(l.x, -0.5, 1.5, `${m} 가로 위치`),
      y: num(l.y, -0.5, 1.5, `${m} 세로 위치`),
      w: num(l.w, 0.02, 2, `${m} 폭`),
      anim: l.anim as LayerBase['anim'],
    };
    if (l.ease !== undefined) {
      if (!['in', 'out', 'in-out', 'linear'].includes(l.ease as string))
        throw new Error(`${where} ${m} 나타남 속도를 확인해 주세요.`);
      base.ease = l.ease as Ease;
    }
    if (l.kind === 'text') {
      if (l.weight !== 400 && l.weight !== 700)
        throw new Error(`${where} ${m} 굵기를 확인해 주세요.`);
      if (!['left', 'center', 'right'].includes(l.align as string))
        throw new Error(`${where} ${m} 정렬을 확인해 주세요.`);
      if (typeof l.color !== 'string' || !HEX.test(l.color))
        throw new Error(`${where} ${m} 글자 색은 #RRGGBB 형식입니다.`);
      const t: TextLayer = {
        ...base,
        kind: 'text',
        text: str(l.text, 300, `${where} ${m} 글`, true),
        size: num(l.size, 16, 240, `${m} 글자 크기`),
        weight: l.weight,
        color: l.color,
        align: l.align as TextLayer['align'],
        lineHeight: num(l.lineHeight, 0.8, 2.5, `${m} 행간`),
        letterSpacing: num(l.letterSpacing, -20, 40, `${m} 자간`),
      };
      if (l.bg !== undefined) {
        if (typeof l.bg !== 'string' || !HEX.test(l.bg))
          throw new Error(`${where} ${m} 상자 색은 #RRGGBB 형식입니다.`);
        t.bg = l.bg;
      }
      if (l.highlight !== undefined) {
        if (typeof l.highlight !== 'string' || !HEX.test(l.highlight))
          throw new Error(`${where} ${m} 강조 색은 #RRGGBB 형식입니다.`);
        t.highlight = l.highlight;
      }
      return t;
    }
    if (l.kind === 'image') {
      if (typeof l.src !== 'string' || l.src.length > 4_000_000 || !IMAGE.test(l.src))
        throw new Error(`${where} ${m} 이미지 형식을 확인해 주세요.`);
      return {
        ...base,
        kind: 'image',
        src: l.src,
        h: num(l.h, 0.02, 2, `${m} 높이`),
        radius: num(l.radius, 0, 0.5, `${m} 모서리`),
      } as ImageLayer;
    }
    throw new Error(`${where} ${m} 종류를 확인해 주세요.`);
  });
}

function thumbnail(value: unknown): VideoThumbnail {
  const t = (value ?? {}) as Record<string, unknown>,
    len = (x: unknown) => (typeof x === 'string' ? Array.from(x).length : -1);
  if (typeof t.title !== 'string' || !t.title.trim() || len(t.title) > THUMB_TITLE_MAX)
    throw new Error(`썸네일 제목은 1~${THUMB_TITLE_MAX}자입니다.`);
  const out: VideoThumbnail = { title: t.title };
  if (t.kicker !== undefined && t.kicker !== '') {
    if (typeof t.kicker !== 'string' || len(t.kicker) > THUMB_KICKER_MAX)
      throw new Error(`썸네일 말머리는 ${THUMB_KICKER_MAX}자 이내입니다.`);
    out.kicker = t.kicker;
  }
  if (t.image !== undefined) {
    if (typeof t.image !== 'string' || t.image.length > 8_000_000 || !IMAGE.test(t.image))
      throw new Error('썸네일 사진 형식을 확인해 주세요.');
    out.image = t.image;
  }
  if (t.prompt !== undefined && t.prompt !== '') {
    if (typeof t.prompt !== 'string' || t.prompt.length > 400)
      throw new Error('썸네일 사진 설명은 400자 이내입니다.');
    out.prompt = t.prompt;
  }
  return out;
}
export function voice(value: unknown): VideoVoice {
  const v = value as Record<string, unknown>;
  if (!v || typeof v !== 'object' || !(OPENAI_VOICES as readonly unknown[]).includes(v.name))
    throw new Error('목소리를 목록에서 골라 주세요.');
  if (typeof v.speed !== 'number' || !(v.speed >= 0.7 && v.speed <= 1.3))
    throw new Error('말 빠르기는 0.7~1.3배 사이입니다.');
  return { name: v.name as VideoVoice['name'], speed: Math.round(v.speed * 100) / 100 };
}
function bgm(value: unknown): VideoBgm {
  const b = (value ?? {}) as Record<string, unknown>,
    num = (k: string, lo: number, hi: number) => {
      const n = b[k];
      if (typeof n !== 'number' || !(n >= lo && n <= hi))
        throw new Error(`배경음악 ${k} 값은 ${lo}~${hi}입니다.`);
      return n;
    };
  if (typeof b.file !== 'string' || !/^[\w.-]{1,120}$/.test(b.file))
    throw new Error('배경음악 파일을 확인해 주세요.');
  if (typeof b.duck !== 'boolean') throw new Error('배경음악의 말할 때 낮추기 값을 확인해 주세요.');
  return {
    file: b.file,
    title: str(b.title, 120, '음원 이름', true),
    author: str(b.author, 120, '작곡가'),
    source: str(b.source, 200, '음원 출처', true),
    license: str(b.license, 200, '이용 조건', true),
    start: num('start', 0, 3600),
    volume: num('volume', 0, 1),
    fadeIn: num('fadeIn', 0, 10),
    fadeOut: num('fadeOut', 0, 10),
    duck: b.duck,
  };
}
