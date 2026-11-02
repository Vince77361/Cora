// 장면 문서를 FFmpeg로 영상(MP4·SRT)으로 렌더하는 서버 전용 코드.
import sharp from 'sharp';
import {
  visualParts,
  countPartSvg,
  boardBackgroundSvg,
  boardCaptionSvg,
  framedPartSvg,
} from './visual';
import { motionOf, partMotion, boardVisual, exitsIntoSame } from '@/features/video/utils/visual';
import {
  partStart,
  partState,
  countFrames,
  ffmpegEase,
  IN,
  OUT,
  SLIDE,
  MARQUEE,
} from '@/features/video/utils/motion';
import { chapters } from '../utils/chapters';
import { wavSeconds } from './tts';
import { speakable, matchRatio, type PronounceEntry } from '@/features/video/utils/speech-text';
import type { Transcriber } from './transcribe';
import { phraseCaptions } from '@/features/video/utils/phrases';
import { captionsForSpeech, sceneVoice } from '@/features/video/utils/voice-track';
import { mkdir, writeFile, access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { run, ffmpegBin, probe } from '@/features/video/services/ffmpeg';
import {
  validateVideoDoc,
  docLimits,
  splitSentences,
  captionsFromText,
  SCENE_MAX_SECONDS,
  type Caption,
  type VideoDoc,
  type VideoScene,
} from '@/features/video/utils/scene-doc';
import { chartValue, sceneFramePng, captionPng, frameSize } from './scene-frame';
import { assertGlyphs, inkCount } from './text-outline';
import type { TtsProvider } from './tts';
import { gradeFilter } from './grade';
import {
  magazineLayout,
  magazineBackgroundPng,
  magazineOverlayPng,
  magazineCaptionPng,
} from './magazine';
import { sfxFile } from './sfx-file';
import { textLayerPng, imageLayerPng } from './layers';
import { CRF, type ExportSettings } from '@/features/video/utils/export-settings';
/** 작은 서버(512MB)에서도 렌더가 메모리를 넘지 않게: 필터·인코더 스레드와 미리보기 버퍼를 줄인다(코어 수만큼 늘어나 1GB 가까이 쓰던 것). */
/** 확대·밀기용 원본 배율. 2배는 1080×1920에서 프레임 하나가 커서 512MB 서버를 넘겼다. 1.5배도 6% 확대에는 충분히 매끄럽다. */
const ZOOM_SRC = 1.5;
const LEAN = ['-filter_complex_threads', '1', '-filter_threads', '1'];
const STEREO_48K = 'aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo';
/** 최종 소리 줄: 48kHz 스테레오로 맞추고(필요하면 크기 맞추기), AAC가 받는 형식(fltp·48kHz·스테레오)을 못 박는다. */
export function finalAudioChain(input: string, loud: boolean, target: number) {
  return `${input}${STEREO_48K},${loud ? `loudnorm=I=${target}:TP=-1.5:LRA=11,` : ''}aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[aout]`;
}
/** 값을 하나 받는 ffmpeg 전역 옵션. 옛 ffmpeg(데모 서버 5.1)는 출력 자리에 온 전역 옵션을 받지 않으므로 맨 앞으로 옮긴다. */
const GLOBAL_OPTIONS = new Set(['-filter_complex_threads', '-filter_threads']);
export function hoistGlobalOptions(args: string[]) {
  const globals: string[] = [],
    rest: string[] = [];
  for (let i = 0; i < args.length; i++)
    if (GLOBAL_OPTIONS.has(args[i]) && i + 1 < args.length) globals.push(args[i], args[++i]);
    else rest.push(args[i]);
  return [...globals, ...rest];
}
const X264 = ['-threads', '1', '-x264-params', 'rc-lookahead=8:sync-lookahead=0'];

/**
 * D98 내레이션 장면을 FFmpeg로 렌더한다. 장면마다 클립(정지 화면 + 움직임 + 자막 덧그림)을 만들고,
 * 클립을 이어 붙이고, 음성 문장을 자막 시각에 놓고, 음악을 음성 아래에 깔고, 소리 크기를 맞춘다.
 * 음성·FFmpeg 작업 전에 모든 글자가 번들 글꼴에 있는지 먼저 확인한다.
 */
import {
  FPS,
  MOTION_FADE_SECONDS,
  TRANSITION_SECONDS,
  SLIDE_SECONDS,
  ZOOM_AMOUNT,
  SLIDE_ZOOM,
  TEXT_FADE_START,
  TEXT_FADE_SECONDS,
  LAYER_ANIM_SECONDS,
  LAYER_RISE_PX,
  LAYER_SLIDE,
  boundary,
  overlaps,
  XFADE,
  sceneShots,
  transitionLength,
} from '@/features/video/utils/playback';
// 움직임·전환 숫자는 편집기 뷰어와 같이 쓴다(utils/playback.ts).
export { FPS, MOTION_FADE_SECONDS, TRANSITION_SECONDS, SLIDE_SECONDS };
export const SENTENCE_GAP = 0.25,
  SCENE_TAIL = 0.35;
/** 숏폼 시간(교수님 숏츠 engine.py): 문장 사이 0.14초, 장면 끝 0.3초, 마지막 장면은 마지막 말을 읽을 시간 0.9초. */
// 숏폼 템포는 아주 빠르게(11/1): 문장 사이·장면 끝 여백을 짧게.
export const SHORT_SENTENCE_GAP = 0.08,
  SHORT_SCENE_TAIL = 0.15,
  SHORT_LAST_TAIL = 0.9;
/** 전체 음량(LUFS): 숏폼은 고조회 쇼츠 계측값·플랫폼 재생 기준인 -14(잘 된 영상의 특징 S13), 롱폼은 -16(대화 위주 영상의 여유). */
export const loudnessTarget = (doc: { format?: string }) => (doc.format === 'short' ? -14 : -16);
/** 발음 검사(교수님 숏츠): 일치율 0.90 미만이면 다시 만든다. 최대 3번. */
export const SPEECH_OK = 0.9,
  SPEECH_ATTEMPTS = 3;
const CLEAR_READING =
  '한국어 원고를 한 글자도 빼거나 바꾸지 말고, 또박또박 자연스러운 한국어 발음으로 읽어 주세요.';
/** 발음 검사에서 기준에 못 미친 문장(가장 잘 맞은 시도 기준). */
export interface SpeechIssue {
  sentence: string;
  heard: string;
  match: number;
  scene?: number;
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const even = (n: number) => Math.round(n / 2) * 2;

/**
 * 문장마다 음성을 만들고 그 길이로 자막 시간을 정한다. 음성에는 숫자 한글 읽기·발음 사전을 적용한 글을 보내고, 자막은 쓴 글 그대로다.
 * 숏폼은 교수님 숏츠 시간(문장 사이 0.14초, 장면 끝 0.3초·마지막 장면 0.9초)과 음성 앞뒤 무음 자르기를 쓴다.
 */
export async function timeNarration(
  text: string,
  tts: TtsProvider,
  dir: string,
  prefix: string,
  o: {
    voice?: string;
    speed?: number;
    pronounce?: PronounceEntry[];
    gap?: number;
    tail?: number;
    trim?: boolean;
    verify?: Transcriber;
    maxSeconds?: number;
  } = {}
) {
  const sentences = splitSentences(text),
    captions: Caption[] = [],
    audio: { file: string; start: number }[] = [],
    gap = o.gap ?? SENTENCE_GAP,
    issues: SpeechIssue[] = [];
  let t = 0;
  for (const [i, s] of sentences.entries()) {
    // 발음 검사(교수님 숏츠): 받아 적은 글이 원고와 90% 넘게 맞을 때까지 최대 3번 만들고 가장 잘 맞은 것을 쓴다.
    let best: { r: { file: string; seconds: number }; match: number; heard: string } | null = null;
    for (let attempt = 0; attempt < (o.verify ? SPEECH_ATTEMPTS : 1); attempt++) {
      let r = await tts.synthesize(
        speakable(s, o.pronounce),
        path.join(dir, `${prefix}-${i}-a${attempt}.wav`),
        { voice: o.voice, speed: o.speed, ...(attempt ? { instructions: CLEAR_READING } : {}) }
      );
      if (o.trim) r = await trimSilence(r, path.join(dir, `${prefix}-${i}-a${attempt}-trim.wav`));
      if (!o.verify) {
        best = { r, match: 1, heard: '' };
        break;
      }
      let heard = '',
        match = 1;
      try {
        heard = await o.verify(r.file);
        match = matchRatio(s, heard);
      } catch {
        heard = '(받아 적기 실패)';
        match = 1;
      }
      if (!best || match > best.match) best = { r, match, heard };
      if (match >= SPEECH_OK) break;
    }
    const r = best!.r;
    if (best!.match < SPEECH_OK)
      issues.push({ sentence: s, heard: best!.heard, match: Math.round(best!.match * 100) / 100 });
    captions.push({ start: r2(t), end: r2(t + r.seconds), text: s });
    audio.push({ file: r.file, start: t });
    t += r.seconds + gap;
  }
  const seconds = r2(Math.max(1, t - gap + (o.tail ?? SCENE_TAIL)));
  const max = o.maxSeconds ?? SCENE_MAX_SECONDS;
  if (seconds > max)
    throw new Error(
      `낭독이 ${seconds}초라 장면 최대 ${max}초를 넘습니다. 문장을 나누어 다른 장면으로 옮겨 주세요.`
    );
  return { seconds, captions, audio, issues };
}

/** 음성 앞뒤 무음을 잘라 문장 길이를 정확히 맞춘다(교수님 숏츠 silenceremove). 너무 짧아지면(무음 합성 음성 등) 원래 것을 쓴다. */
async function trimSilence(r: { file: string; seconds: number }, out: string) {
  await run(
    ffmpegBin(),
    [
      '-v',
      'error',
      '-y',
      '-i',
      r.file,
      '-af',
      'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.02,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse',
      out,
    ],
    { timeoutMs: 60000, failMessage: '음성 앞뒤 무음을 자르지 못했습니다.' }
  );
  const seconds = wavSeconds(await readFile(out));
  return seconds >= 0.2 ? { file: out, seconds } : r;
}

export interface RenderProgress {
  done: number;
  total: number;
  stage: string;
}
export interface RenderOptions {
  dir: string;
  tts: TtsProvider;
  preview?: boolean;
  musicDir?: string;
  voice?: string;
  speed?: number;
  timeoutMs?: number;
  /** 최종 렌더의 크기·프레임·화질(미리 보기는 늘 540px, 30fps). */
  export?: Pick<ExportSettings, 'scale' | 'fps' | 'quality'>;
  /** D41 진행: 장면을 하나 마칠 때마다 done이 1 오르고, 마지막에 '마무리' 단계를 알린다. */
  onProgress?: (p: RenderProgress) => void;
  /** 음성·음악·효과음이 하나도 없으면 무음 소리 트랙을 넣지 않는다(교수님 카드 영상은 배경음악이 없으면 소리 트랙이 없다). */
  omitSilentAudio?: boolean;
  /** 장면 하나짜리 문서(글자 모션)를 허용한다. 편집기 문서는 2장 이상이어야 한다. */
  singleScene?: boolean;
  /** 자막 한 항목의 글자 수 상한(기본 200). 줄이 쌓이는 글자 모션에서만 키운다. */
  captionMax?: number;
  /** 장면 영상의 원본 id를 이 사용자의 읽을 수 있는 파일로 바꾼다 (F003). */
  videoFile?: (source: string) => Promise<string>;
  /** 발음 검사(받아 적기). 있으면 문장마다 원고와 비교해 다시 만들고, 못 미친 문장을 결과에 남긴다. */
  verify?: Transcriber;
}
/** subtitleTrack: MP4에 자막 트랙을 실제로 넣었는가(자막 줄이 없으면 요청해도 false). */
export interface RenderResult {
  file: string;
  srt: string;
  manifest: string;
  seconds: number;
  scenes: VideoScene[];
  subtitleTrack: boolean;
  /** 발음 검사에서 원고와 90% 넘게 맞지 않은 문장(검사를 안 했으면 빈 배열). */
  speechIssues: SpeechIssue[];
}

const stamp = (s: number) => {
  const ms = Math.round(s * 1000),
    h = Math.floor(ms / 3600000),
    m = Math.floor(ms / 60000) % 60,
    sec = Math.floor(ms / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
};

export async function renderSceneVideo(input: VideoDoc, o: RenderOptions): Promise<RenderResult> {
  const doc = validateVideoDoc(input, o.singleScene ? 1 : undefined, o.captionMax),
    lim = docLimits(doc);
  // 글자 확인을 먼저 한다: 없는 글자는 유료 음성 호출과 FFmpeg 전에 멈춰야 한다.
  assertGlyphs([doc.brand], doc.font);
  // 카드 장면은 그림 그대로라 브랜드·제목·본문 글자는 쓰지 않는다.
  // 입히기를 끄면 자막은 SRT·트랙 글자로만 나가므로 글꼴에 없어도 된다.
  for (const s of doc.scenes)
    assertGlyphs(
      [
        ...(s.layers ?? []).flatMap(l => (l.kind === 'text' ? [l.text] : [])),
        ...(s.card ? [] : [doc.brand, s.headline, s.body]),
        s.narration,
        ...(doc.burnCaptions === false ? [] : s.captions.map(c => c.text)),
        ...(s.chart?.items.map(i => i.label + chartValue(i.value, s.chart!.unit)) ?? []),
      ],
      s.font ?? doc.font
    );
  await mkdir(o.dir, { recursive: true });
  // 긴 영상(롱폼)은 장면 하나도 몇 분이 될 수 있어, FFmpeg 한 번의 제한 시간을 길이에 맞춰 늘린다(실제 길이의 3배 + 1분).
  const longest = Math.max(...doc.scenes.map(x => x.seconds)),
    ff = (args: string[], failMessage: string) =>
      run(ffmpegBin(), ['-v', 'error', '-y', ...hoistGlobalOptions(args)], {
        timeoutMs: o.timeoutMs ?? Math.max(180000, Math.round(longest * 3000 + 60000)),
        failMessage,
      });
  const scale = o.preview ? 0.5 : (o.export?.scale ?? 1),
    { width, height } = frameSize(doc.ratio),
    W = even(width * scale),
    H = even(height * scale);
  const fps = o.preview ? FPS : (o.export?.fps ?? FPS),
    crf = String(o.preview ? 30 : CRF[o.export?.quality ?? 'standard']);
  let musicFile: string | null = null;
  if (doc.bgm) {
    musicFile = path.join(o.musicDir ?? o.dir, doc.bgm.file);
    try {
      await access(musicFile);
    } catch {
      throw new Error('배경음악 파일을 찾을 수 없습니다.');
    }
  }

  // 손으로 정한 자막 시간(음성 장면): 마지막 자막이 음성보다 늦게 끝나면 장면을 그만큼 늘린다(장면 상한까지).
  const manualEnd = (s: VideoScene, seconds: number) =>
    s.captionTiming === 'manual' && s.captions.length
      ? r2(Math.min(lim.sceneSeconds, Math.max(seconds, ...s.captions.map(c => c.end))))
      : seconds;
  // 손으로 정한 자막 시간은 그대로, 장면 길이 안으로만 자른다.
  const keepCaptions = (cs: VideoScene['captions'], seconds: number) =>
    cs.map(c => ({ ...c, end: Math.min(c.end, seconds) })).filter(c => c.end > c.start);
  const scenes: VideoScene[] = [],
    voiceParts: { file: string; start: number }[][] = [],
    speechIssues: SpeechIssue[] = [];
  for (const [i, s] of doc.scenes.entries()) {
    // 본인 목소리 녹음이 있으면 AI 음성 대신 그 파일을 쓰고, 자막은 녹음 길이에 맞춰 문장 비율로 나눈다.
    if (s.voiceTake && o.musicDir) {
      const lead = r2(0.1 + (s.lead ?? 0)),
        take = s.voiceTake.seconds,
        seconds = manualEnd(
          s,
          r2(Math.min(lim.sceneSeconds, Math.max(1, lead + take + SCENE_TAIL + (s.hold ?? 0))))
        );
      const text = s.narration.trim() || s.captions.map(c => c.text).join(' ');
      scenes.push({
        ...s,
        seconds,
        captions:
          s.captionTiming === 'manual'
            ? keepCaptions(s.captions, seconds)
            : text
              ? captionsForSpeech(s, captionsFromText(text, take)).map(c => ({
                  ...c,
                  start: r2(c.start + lead),
                  end: r2(c.end + lead),
                }))
              : s.captions,
      });
      voiceParts.push([{ file: path.join(o.musicDir, s.voiceTake.file), start: lead }]);
      continue;
    }
    if (s.narration.trim()) {
      const short = doc.format === 'short',
        t = await timeNarration(s.narration, o.tts, o.dir, `voice-${i}`, {
          voice: o.voice ?? sceneVoice(doc, s)?.name,
          speed: o.speed ?? sceneVoice(doc, s)?.speed,
          pronounce: doc.pronounce,
          maxSeconds: lim.sceneSeconds,
          ...(short
            ? {
                gap: SHORT_SENTENCE_GAP,
                tail: i === doc.scenes.length - 1 ? SHORT_LAST_TAIL : SHORT_SCENE_TAIL,
                trim: o.tts.id !== 'synthetic',
              }
            : {}),
          ...(o.verify ? { verify: o.verify } : {}),
        });
      speechIssues.push(...t.issues.map(x => ({ ...x, scene: i })));
      const lead = s.lead ?? 0,
        seconds = manualEnd(s, r2(Math.min(lim.sceneSeconds, t.seconds + lead + (s.hold ?? 0))));
      scenes.push({
        ...s,
        seconds,
        captions:
          s.captionTiming === 'manual'
            ? keepCaptions(s.captions, seconds)
            : captionsForSpeech(s, t.captions).map(c => ({
                ...c,
                start: r2(c.start + lead),
                end: r2(c.end + lead),
              })),
      });
      voiceParts.push(t.audio.map(a => ({ ...a, start: a.start + lead })));
    } else {
      scenes.push(s);
      voiceParts.push([]);
    }
  }
  // 숏폼은 낭독·녹음으로 만든 문장 자막을 한 줄 구절 자막으로 나눈다(교수님 숏츠 규칙). 직접 쓴 자막 장면은 그대로 둔다.
  if (doc.format === 'short')
    scenes.forEach((x, k) => {
      if (
        doc.scenes[k].captionTiming !== 'manual' &&
        (doc.scenes[k].voiceTake || doc.scenes[k].narration.trim())
      )
        scenes[k] = { ...x, captions: phraseCaptions(x.captions, x.seconds) };
    });

  const videoFile = async (source: string) => {
    if (!o.videoFile)
      throw new Error('장면 영상 파일을 찾을 수 없습니다. 영상을 다시 올려 주세요.');
    return o.videoFile(source);
  };
  const clips: string[] = [],
    sceneAudio: string[] = [];
  for (const [i, s] of scenes.entries()) {
    o.onProgress?.({
      done: i,
      total: scenes.length,
      stage: `장면 ${i + 1}/${scenes.length} 렌더 중`,
    });
    const dur = s.seconds,
      still = path.join(o.dir, `still-${i}.png`);
    // 크로스페이드: 마지막을 뺀 모든 장면은 겹치는 만큼 더 이어진다(움직임이 다음 장면 아래에서 계속된다).
    // 그래서 장면 시작과 음성 시각은 그대로다. `span`은 클립을 렌더하는 길이다.
    const join = { transition: doc.transition, transitionSeconds: doc.transitionSeconds, scenes };
    const out = boundary(join, i),
      tail = overlaps(out) && i < scenes.length - 1 ? transitionLength(join, i) : 0,
      span = r2(dur + tail),
      frames = Math.max(1, Math.round(span * fps));
    // 매거진 모양: 배경(사진·빛 번짐·영상)만 움직이고 글자 층은 위에 서서히 나타난다. 카드 장면은 예전 길을 그대로 쓴다.
    const board = doc.look === 'board',
      mag = !board && doc.look === 'magazine' && !s.card,
      lay = mag ? magazineLayout(s, doc, i) : null;
    const shots = mag
      ? sceneShots(
          doc,
          s,
          s.captions.map(c => c.start)
        )
      : null;
    const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
    if (!mag && !board) await writeFile(still, await sceneFramePng(s, doc, scale, !!s.video));
    // 덧그림은 두 시각 사이에 보이는 그림 한 장이다. 타자기 자막은 단계마다 글자가 더 나타나는 그림 최대 8장이 되고
    // (자막 시간의 최대 60% 동안, 초당 약 15자), 마지막 그림이 끝까지 유지된다.
    const overlays: { file: string; start: number; end: number }[] = [];
    // 입히기를 끄면 덧그림을 하나도 만들지 않는다(SRT와 자막 트랙은 아래에서 그대로 만든다).
    for (const [k, c] of doc.burnCaptions === false ? [] : s.captions.entries()) {
      if (mag && (norm(c.text) === norm(s.headline) || norm(c.text) === norm(s.body))) continue;
      const n = inkCount(c.text),
        steps = doc.captionAnim === 'typewriter' ? Math.min(8, n) : 1,
        reveal = Math.min((c.end - c.start) * 0.6, n / 15);
      for (let step = 1; step <= steps; step++) {
        const f = path.join(o.dir, `cap-${i}-${k}-${step}.png`);
        await writeFile(
          f,
          board
            ? await svgPng(boardCaptionSvg(c.text, doc, s.keywords ?? []), width, scale)
            : mag
              ? await magazineCaptionPng(
                  c.text,
                  doc,
                  s.keywords ?? [],
                  { y: lay!.captionY, x: lay!.captionX, w: lay!.captionW },
                  scale,
                  steps > 1 ? Math.ceil((n * step) / steps) : undefined
                )
              : await captionPng(
                  c.text,
                  doc.captionStyle,
                  doc,
                  s.keywords ?? [],
                  scale,
                  steps > 1 ? Math.ceil((n * step) / steps) : undefined
                )
        );
        overlays.push({
          file: f,
          start: r2(c.start + (reveal * (step - 1)) / steps),
          end: step < steps ? r2(c.start + (reveal * step) / steps) : c.end,
        });
      }
    }
    const args: string[] = [],
      chains: string[] = [];
    let next = 1,
      boardLast = 'm0';
    if (board) {
      // 정보 전달 판: 멈춘 판 배경 위에 요소 부분을 뷰어와 같은 계산식으로 올린다(utils/motion.ts).
      // 위치 이징은 같은 식을 FFmpeg 식으로 쓰고, 투명도는 fade 필터(일정 속도)로 같은 시간에 나타나게 한다.
      const bg = path.join(o.dir, `board-${i}.png`);
      await writeFile(bg, await svgPng(boardBackgroundSvg(doc, s), width, scale));
      args.push('-loop', '1', '-t', String(span), '-i', bg);
      chains.push(`[0:v]scale=${W}:${H},setsar=1,fps=${fps}[m0]`);
      const v = boardVisual(s),
        motion = v ? motionOf(v) : null,
        keep = exitsIntoSame({ scenes }, i),
        fromSame = i > 0 && exitsIntoSame({ scenes }, i - 1);
      let n = 1;
      for (const [j, p] of (v && motion ? visualParts(s, doc) : []).entries()) {
        const m = partMotion(motion!, p.enter),
          start = r2(
            partStart({ index: p.index, count: p.count, motion: m, seconds: dur }) + (p.delay ?? 0)
          );
        const fadeLen = m.enter === 'countup' || m.enter === 'marquee' ? IN : m.seconds,
          exit =
            m.exit && !keep && m.enter !== 'none'
              ? `,fade=t=out:st=${r2(Math.max(start, dur - OUT))}:d=${OUT}:alpha=1`
              : '';
        // 앞 장면이 같은 종류 요소면 처음부터 보인다(깜박이지 않게). 카운트업 단계는 그대로 바뀐다.
        const fadeIn =
          m.enter === 'none' || fromSame ? '' : `,fade=t=in:st=${start}:d=${fadeLen}:alpha=1`;
        const P = `max(0,min(1,(t-${start})/${m.seconds}))`,
          off =
            !fromSame && (m.enter === 'slide' || (m.enter === 'stagger' && m.dir))
              ? `*(1-(${ffmpegEase(m.ease, P)}))`
              : '';
        const px = Math.round(p.x * scale),
          py = Math.round(p.y * scale),
          dx = off ? (m.dir === 'left' ? -1 : m.dir === 'right' ? 1 : 0) * SLIDE * W : 0,
          dy = off ? (m.dir === 'up' ? -1 : m.dir === 'down' ? 1 : 0) * SLIDE * H : 0;
        const x =
            p.role === 'marquee'
              ? `${px}-mod(max(t-${start},0)*${r2(MARQUEE * W)},${r2((p.w * scale) / 2)})`
              : dx
                ? `${px}+(${r2(dx)})${off}`
                : String(px),
          y = dy ? `${py}+(${r2(dy)})${off}` : String(py);
        if ((m.enter === 'pop' || m.enter === 'grow') && !fromSame) {
          // 튀어나옴·차오름: 등장 시간 동안 초당 fps장 그림을 미리 그려 이어진 입력으로(카운트업과 같은 방식). 뷰어와 같은 partState를 쓴다.
          const list = path.join(o.dir, `anim-${i}-${j}.txt`),
            rows: string[] = [],
            steps = Math.max(2, Math.round(m.seconds * fps));
          let last0: { padX: number; padY: number; w: number } | null = null,
            lastFile = '';
          for (let k = 0; k <= steps; k++) {
            const local = start + k / fps,
              st = partState({
                index: p.index,
                count: p.count,
                motion: m,
                local: Math.min(local, start + m.seconds),
                seconds: Math.max(dur, start + m.seconds + OUT + 1),
                exitNext: true,
                delay: p.delay,
              }) ?? { scale: m.enter === 'pop' ? 0.5 : 1, sx: 0, opacity: 0 };
            const fr = framedPartSvg(p, st),
              f = path.join(o.dir, `anim-${i}-${j}-${k}.png`);
            await writeFile(f, await svgPng(fr.svg, fr.w, scale));
            last0 = fr;
            lastFile = f;
            if (k === 0) {
              const blank = path.join(o.dir, `anim-${i}-${j}-blank.png`);
              await sharp({
                create: {
                  width: Math.max(1, Math.round(fr.w * scale)),
                  height: Math.max(1, Math.round((p.h + fr.padY * 2) * scale)),
                  channels: 4,
                  background: { r: 0, g: 0, b: 0, alpha: 0 },
                },
              })
                .png()
                .toFile(blank);
              if (start > 0) rows.push(`file '${blank}'`, `duration ${start}`);
            }
            rows.push(
              `file '${f}'`,
              `duration ${k < steps ? r2(1 / fps) : r2(Math.max(0.1, span - start - m.seconds))}`
            );
          }
          rows.push(`file '${lastFile}'`);
          await writeFile(list, rows.join('\n'));
          args.push('-f', 'concat', '-safe', '0', '-i', list);
          const ax = Math.round((p.x - last0!.padX) * scale),
            ay = Math.round((p.y - last0!.padY) * scale);
          chains.push(
            `[${n}:v]format=rgba${exit}[P${j}]`,
            `[${boardLast}][P${j}]overlay=x=${ax}:y=${ay}:eof_action=repeat[b${j}]`
          );
        } else if (p.role === 'count' && p.countValue) {
          // 카운트업: 단계 그림을 하나의 이어진 입력(concat)으로 넣어 한 번에 한 장만 풀리게 한다(512MB 서버). 부분 시작 시각만큼 늦춘다.
          const steps = countFrames(
              p.countValue,
              m.seconds,
              s.visual?.kind === 'number' ? s.visual.from : undefined
            ),
            list = path.join(o.dir, `count-${i}-${j}.txt`),
            rows: string[] = [];
          // 시작 전은 투명한 그림(시각을 늦추는 setpts는 버퍼를 크게 잡아 메모리를 130MB 더 쓴다).
          const blank = path.join(o.dir, `part-${i}-${j}-blank.png`),
            pw = Math.max(1, Math.round(p.w * scale)),
            ph = Math.max(1, Math.round(p.h * scale));
          await sharp({
            create: {
              width: pw,
              height: ph,
              channels: 4,
              background: { r: 0, g: 0, b: 0, alpha: 0 },
            },
          })
            .png()
            .toFile(blank);
          if (start > 0)
            rows.push(
              `file '${fromSame ? path.join(o.dir, `part-${i}-${j}-0.png`) : blank}'`,
              `duration ${start}`
            );
          for (const [k, st] of steps.entries()) {
            const f = path.join(o.dir, `part-${i}-${j}-${k}.png`);
            await writeFile(f, await svgPng(countPartSvg(p, s, doc, st.text), p.w, scale));
            const len =
              k < steps.length - 1
                ? r2(steps[k + 1].t - st.t)
                : r2(Math.max(0.1, span - start - st.t));
            rows.push(`file '${f}'`, `duration ${len}`);
          }
          rows.push(`file '${path.join(o.dir, `part-${i}-${j}-${steps.length - 1}.png`)}'`);
          await writeFile(list, rows.join('\n'));
          args.push('-f', 'concat', '-safe', '0', '-i', list);
          chains.push(
            `[${n}:v]format=rgba${fadeIn}${exit}[P${j}]`,
            `[${boardLast}][P${j}]overlay=x='${x}':y='${y}':eof_action=repeat[b${j}]`
          );
        } else {
          const f = path.join(o.dir, `part-${i}-${j}.png`);
          await writeFile(f, await svgPng(p.svg, p.w, scale));
          args.push('-i', f);
          chains.push(
            `[${n}:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/${fps}/TB,trim=duration=${span}${fadeIn}${exit}[P${j}]`,
            `[${boardLast}][P${j}]overlay=x='${x}':y='${y}'[b${j}]`
          );
        }
        boardLast = `b${j}`;
        n++;
      }
      next = n;
    } else if (mag) {
      const P =
        lay!.panel && lay!.kind === 'body'
          ? {
              x: even(lay!.panel.x * scale),
              y: even(lay!.panel.y * scale),
              w: even(lay!.panel.w * scale),
              h: even(lay!.panel.h * scale),
            }
          : null;
      const MW = P ? P.w : W,
        MH = P ? P.h : H,
        text = path.join(o.dir, `text-${i}.png`);
      await writeFile(text, await magazineOverlayPng(s, doc, i, scale));
      if (s.video) {
        const file = await videoFile(s.video.source),
          speed = s.video.speed ?? 1,
          len = r2(Math.min(span * speed, s.video.end - s.video.start));
        const fr = s.frame ?? { x: 0.5, y: 0.5, zoom: 1 },
          zw = even(MW * fr.zoom),
          zh = even(MH * fr.zoom),
          grade = gradeFilter(s.color);
        args.push('-ss', String(s.video.start), '-t', String(len), '-i', file);
        chains.push(
          `[0:v]${speed !== 1 ? `setpts=PTS/${speed},` : ''}scale=${zw}:${zh}:force_original_aspect_ratio=increase,crop=${MW}:${MH}:(iw-${MW})*${fr.x}:(ih-${MH})*${fr.y},setsar=1,fps=${fps}${grade ? `,${grade}` : ''},tpad=stop_mode=clone:stop_duration=${span}[media]`
        );
      } else if (shots) {
        // 숏폼 컷: 컷마다 사진(첫·두 번째)을 따로 확대·이동하고 이어 붙인다. 마지막 컷은 겹침 구간(span)까지 이어진다.
        const bw = P ? MW : W,
          bh = P ? MH : H,
          bgs = [path.join(o.dir, `bg-${i}.png`)];
        await writeFile(bgs[0], await magazineBackgroundPng(s, doc, i, scale));
        if (s.image2) {
          bgs.push(path.join(o.dir, `bg-${i}-2.png`));
          await writeFile(
            bgs[1],
            await magazineBackgroundPng({ ...s, image: s.image2 }, doc, i, scale)
          );
        }
        let used = 0;
        shots.forEach((sh, k) => {
          const n =
            k === shots.length - 1
              ? Math.max(1, frames - used)
              : Math.max(1, Math.round((sh.end - sh.start) * fps));
          used += n;
          const z = `${sh.z0}+${r2(sh.z1 - sh.z0)}*on/${n}`,
            fx = `(${sh.f0[0]}+${r2(sh.f1[0] - sh.f0[0])}*on/${n})`,
            fy = `(${sh.f0[1]}+${r2(sh.f1[1] - sh.f0[1])}*on/${n})`;
          args.push('-i', bgs[sh.image] ?? bgs[0]);
          chains.push(
            `[${k}:v]scale=${even(bw * ZOOM_SRC)}:-2,zoompan=z='${z}':x='(iw-iw/zoom)*${fx}':y='(ih-ih/zoom)*${fy}':d=${n}:s=${bw}x${bh}:fps=${fps},setsar=1[sh${k}]`
          );
        });
        chains.push(
          `${shots.map((_, k) => `[sh${k}]`).join('')}concat=n=${shots.length}:v=1:a=0[media]`
        );
      } else {
        const bg = path.join(o.dir, `bg-${i}.png`);
        await writeFile(bg, await magazineBackgroundPng(s, doc, i, scale));
        // 배경 움직임: 확대는 6%까지 천천히, 밀기는 옆으로 천천히 흐르기, 나머지는 멈춤(서서히 나타남은 아래에서).
        const bw = P ? MW : W,
          bh = P ? MH : H;
        if (s.motion === 'zoom')
          chains.push(
            `[0:v]scale=${even(bw * ZOOM_SRC)}:-2,zoompan=z='1+${ZOOM_AMOUNT}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${bw}x${bh}:fps=${fps},setsar=1[media]`
          );
        else if (s.motion === 'slide')
          chains.push(
            `[0:v]scale=${even(bw * ZOOM_SRC)}:-2,zoompan=z=${SLIDE_ZOOM}:x='(iw-iw/zoom)*on/${frames}':y='ih/2-(ih/zoom/2)':d=${frames}:s=${bw}x${bh}:fps=${fps},setsar=1[media]`
          );
        else
          chains.push(
            `[0:v]scale=${bw}:${bh},setsar=1,fps=${fps},loop=-1:1:0,trim=duration=${span}[media]`
          );
        if (s.motion === 'zoom' || s.motion === 'slide') args.push('-i', bg);
        else args.push('-loop', '1', '-t', String(span), '-i', bg);
      }
      if (s.motion === 'fade') chains.push(`[media]fade=t=in:st=0:d=${MOTION_FADE_SECONDS}[mf]`);
      const media = s.motion === 'fade' ? 'mf' : 'media';
      if (P)
        chains.push(
          `color=c=0x0b0b0d:s=${W}x${H}:r=${fps}:d=${span}[base]`,
          `[base][${media}]overlay=${P.x}:${P.y}:shortest=1[m0]`
        );
      else chains.push(`[${media}]null[m0]`);
      // 글자 층: 0.15초 뒤 0.6초 동안 서서히 나타난다.
      // 한 장을 필터 안에서 되풀이한다(입력을 초당 30장씩 다시 읽어 쌓아 두지 않게).
      const textIn = shots && !s.video ? shots.length : 1;
      args.push('-i', text);
      chains.push(
        `[${textIn}:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/${fps}/TB,trim=duration=${span},fade=t=in:st=${TEXT_FADE_START}:d=${TEXT_FADE_SECONDS}:alpha=1[tx]`,
        `[m0][tx]overlay=0:0:shortest=1[mt]`
      );
      next = textIn + 1;
    } else if (s.video) {
      // 클립은 화면을 채우고(맞춰 잘림) 장면보다 짧으면 마지막 프레임이 유지된다.
      // 속도는 쓰는 원본 길이를 바꾼다: 2배속이면 3초 장면이 클립 6초를 쓴다.
      const file = await videoFile(s.video.source),
        speed = s.video.speed ?? 1,
        len = r2(Math.min(span * speed, s.video.end - s.video.start));
      const fr = s.frame ?? { x: 0.5, y: 0.5, zoom: 1 },
        zw = even(W * fr.zoom),
        zh = even(H * fr.zoom),
        grade = gradeFilter(s.color);
      args.push(
        '-ss',
        String(s.video.start),
        '-t',
        String(len),
        '-i',
        file,
        '-loop',
        '1',
        '-t',
        String(span),
        '-i',
        still
      );
      next = 2;
      chains.push(
        `[0:v]${speed !== 1 ? `setpts=PTS/${speed},` : ''}scale=${zw}:${zh}:force_original_aspect_ratio=increase,crop=${W}:${H}:(iw-${W})*${fr.x}:(ih-${H})*${fr.y},setsar=1,fps=${fps}${grade ? `,${grade}` : ''},tpad=stop_mode=clone:stop_duration=${span}[clip]`,
        `[clip][1:v]overlay=0:0${s.motion === 'fade' ? `,fade=t=in:st=0:d=${MOTION_FADE_SECONDS}` : ''}[m0]`
      );
    } else if (s.motion === 'zoom') {
      args.push('-i', still);
      chains.push(
        `[0:v]scale=${even(W * ZOOM_SRC)}:-2,zoompan=z='1+${ZOOM_AMOUNT}*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${fps},setsar=1[m0]`
      );
    } else if (s.motion === 'slide') {
      args.push('-loop', '1', '-t', String(span), '-i', still);
      chains.push(
        `color=c=black:s=${W}x${H}:r=${fps}:d=${span}[bg]`,
        `[0:v]scale=${W}:${H},setsar=1[im]`,
        `[bg][im]overlay=x='if(lt(t,${SLIDE_SECONDS}),${W}-${W}*t/${SLIDE_SECONDS},0)':y=0:shortest=1[m0]`
      );
    } else {
      args.push('-loop', '1', '-t', String(span), '-i', still);
      chains.push(
        `[0:v]scale=${W}:${H},setsar=1,fps=${fps}${s.motion === 'fade' ? `,fade=t=in:st=0:d=${MOTION_FADE_SECONDS}` : ''}[m0]`
      );
    }
    let last = board ? boardLast : mag ? 'mt' : 'm0';
    // 요소(글자·이미지): 장면 그림 위, 자막 아래. 한 장을 필터 안에서 되풀이하고 시간·나타남은 필터로 건다.
    // 낭독으로 장면이 짧아졌으면 요소 끝을 장면 끝에 맞춘다.
    const layers = (s.layers ?? []).filter(l => l.start < dur);
    for (const [j, l] of layers.entries()) {
      const f = path.join(o.dir, `layer-${i}-${j}.png`);
      await writeFile(
        f,
        l.kind === 'text'
          ? await textLayerPng(l, s, doc, scale)
          : await imageLayerPng(l, doc, scale)
      );
      const end = r2(Math.min(l.end, dur)),
        x = Math.round(l.x * W),
        y = Math.round(l.y * H),
        rise = Math.round(LAYER_RISE_PX * scale);
      args.push('-i', f);
      chains.push(
        `[${next + j}:v]format=rgba,loop=loop=-1:size=1:start=0,setpts=N/${fps}/TB,trim=duration=${span}${l.anim !== 'none' ? `,fade=t=in:st=${l.start}:d=${LAYER_ANIM_SECONDS}:alpha=1` : ''}[L${j}]`,
        `[${last}][L${j}]overlay=x='${l.anim === 'slide' ? `${x}-${Math.round(LAYER_SLIDE * W)}*(1-(${ffmpegEase(l.ease ?? 'out', `max(0,min(1,(t-${l.start})/${LAYER_ANIM_SECONDS}))`)}))` : x}':y='${l.anim === 'rise' ? `${y}+${rise}*max(0,1-(t-${l.start})/${LAYER_ANIM_SECONDS})` : y}':enable='between(t,${l.start},${end})'[l${j}]`
      );
      last = `l${j}`;
    }
    next += layers.length;
    // 자막은 한 장짜리 그림으로 넣는다. overlay 는 마지막 프레임을 계속 쓰므로(-loop 로 초당 30장씩 다시 읽지 않아 메모리가 적다).
    overlays.forEach((c, k) => {
      args.push('-i', c.file);
      chains.push(
        `[${last}][${k + next}:v]overlay=0:0:eof_action=repeat:enable='between(t,${c.start},${c.end})'[c${k}]`
      );
      last = `c${k}`;
    });
    // '부드럽게'는 경계마다: 앞 경계가 부드럽게면 들어올 때 밝아지고, 이 장면의 경계가 부드럽게면 끝에서 어두워진다.
    const fadeIn = i > 0 && boundary(join, i - 1) === 'fade' && s.motion !== 'fade',
      inLen = i > 0 ? transitionLength(join, i - 1) : 0,
      outLen = transitionLength(join, i);
    const edges = `${fadeIn ? `fade=t=in:st=0:d=${inLen},` : ''}${out === 'fade' ? `fade=t=out:st=${r2(dur - outLen)}:d=${outLen},` : ''}`;
    chains.push(`[${last}]${edges}format=yuv420p[v]`);
    const clip = path.join(o.dir, `clip-${i}.mp4`);
    await ff(
      [
        ...args,
        '-filter_complex',
        chains.join(';'),
        '-map',
        '[v]',
        '-t',
        String(span),
        '-r',
        String(fps),
        ...LEAN,
        '-c:v',
        'libx264',
        ...X264,
        '-preset',
        o.preview ? 'ultrafast' : 'veryfast',
        '-crf',
        crf,
        '-an',
        clip,
      ],
      `${i + 1}번 장면 영상을 만들지 못했습니다.`
    );
    clips.push(clip);
    const aud = path.join(o.dir, `scene-audio-${i}.wav`);
    // 장면 길이의 무음 위에 영상 원본 소리, 음성 문장, 효과음을 각자의 시각에 올린다.
    type Part = {
      file: string;
      start: number;
      volume: number;
      seek?: number;
      len?: number;
      tempo?: number;
    };
    const parts: Part[] = [
      ...voiceParts[i].map(p => ({ file: p.file, start: p.start, volume: 1 })),
      ...(await Promise.all(
        (s.sfx ?? [])
          .filter(x => x.at < dur)
          .map(async x => ({
            file: await sfxFile(x.sound, o.dir, o.musicDir),
            start: x.at,
            volume: x.volume,
          }))
      )),
    ];
    // 영상 원본 소리(교수님 10/26: 긴 영상 편집). 소리 트랙이 있고 크기가 0이 아니면 클립 구간 그대로(배속이면 같이 빠르게) 넣는다.
    if (s.video && (s.video.volume ?? 1) > 0) {
      const file = await videoFile(s.video.source);
      if ((await probe(file)).hasAudio) {
        const speed = s.video.speed ?? 1;
        parts.unshift({
          file,
          start: 0,
          volume: s.video.volume ?? 1,
          seek: s.video.start,
          len: r2(Math.min(dur * speed, s.video.end - s.video.start)),
          tempo: speed,
        });
      }
    }
    if (parts.length) {
      const ain = [
        '-f',
        'lavfi',
        '-t',
        String(dur),
        '-i',
        'anullsrc=r=48000:cl=stereo',
        ...parts.flatMap(p => [
          ...(p.seek !== undefined ? ['-ss', String(p.seek), '-t', String(p.len)] : []),
          '-i',
          p.file,
        ]),
      ];
      const mix = parts.map((p, k) => {
        const ms = Math.round(p.start * 1000);
        return `[${k + 1}:a]aresample=48000,aformat=channel_layouts=stereo,${p.tempo && p.tempo !== 1 ? `atempo=${p.tempo},` : ''}volume=${p.volume},adelay=${ms}|${ms}[a${k}]`;
      });
      mix.push(
        `[0:a]${parts.map((_, k) => `[a${k}]`).join('')}amix=inputs=${parts.length + 1}:normalize=0:duration=first[a]`
      );
      await ff(
        [...ain, '-filter_complex', mix.join(';'), '-map', '[a]', '-ar', '48000', '-ac', '2', aud],
        `${i + 1}번 장면 소리를 맞추지 못했습니다.`
      );
    } else
      await ff(
        ['-f', 'lavfi', '-t', String(dur), '-i', 'anullsrc=r=48000:cl=stereo', aud],
        '무음 구간을 만들지 못했습니다.'
      );
    sceneAudio.push(aud);
  }

  const total = r2(scenes.reduce((n, s) => n + s.seconds, 0));
  const vlist = path.join(o.dir, 'clips.txt'),
    alist = path.join(o.dir, 'audio.txt');
  o.onProgress?.({
    done: scenes.length,
    total: scenes.length,
    stage: '장면을 잇고 소리·자막을 넣는 중',
  });
  await writeFile(vlist, clips.map(c => `file '${c}'`).join('\n'));
  await writeFile(alist, sceneAudio.map(a => `file '${a}'`).join('\n'));
  const video = path.join(o.dir, 'video-only.mp4'),
    voice = path.join(o.dir, 'voice.wav');
  // 막대는 글자색을 쓴다: 브랜드색은 브랜드색 카드 위에서 보이지 않는다.
  const bar = doc.progress ? even(H * 0.008) : 0;
  const joinKinds = scenes
      .slice(0, -1)
      .map((_, i) => boundary({ transition: doc.transition, scenes }, i)),
    anyOverlap = joinKinds.some(overlaps);
  if (anyOverlap || bar) {
    // F055: 겹치는 전환과 진행 막대는 스트림 복사 대신 모든 장면에 필터를 한 번 거쳐야 한다.
    // 경계마다 겹치는 전환은 xfade, 나머지는 이어 붙이기. 겹치는 쪽 앞 장면은 전환 시간만큼 더 길게 렌더했으므로 시작 시각은 그대로다.
    const chains: string[] = [];
    let last = '0:v',
      offset = 0;
    if (anyOverlap)
      for (let i = 1; i < clips.length; i++) {
        offset += scenes[i - 1].seconds;
        const k = joinKinds[i - 1];
        chains.push(
          overlaps(k)
            ? `[${last}][${i}:v]xfade=transition=${XFADE[k as keyof typeof XFADE]}:duration=${transitionLength({ transitionSeconds: doc.transitionSeconds, scenes }, i - 1)}:offset=${r2(offset)}[x${i}]`
            : `[${last}][${i}:v]concat=n=2:v=1:a=0[x${i}]`
        );
        last = `x${i}`;
      }
    else {
      chains.push(`${clips.map((_, i) => `[${i}:v]`).join('')}concat=n=${clips.length}:v=1:a=0[x]`);
      last = 'x';
    }
    if (bar) {
      chains.push(
        `color=c=${doc.textColor ?? '#ffffff'}:s=${W}x${bar}:r=${fps}:d=${total}[bar]`,
        `[${last}][bar]overlay=x='-w+w*t/${total}':y=${H - bar}:shortest=1[pv]`
      );
      last = 'pv';
    }
    chains.push(`[${last}]format=yuv420p[vout]`);
    await ff(
      [
        ...clips.flatMap(c => ['-i', c]),
        '-filter_complex',
        chains.join(';'),
        '-map',
        '[vout]',
        '-t',
        String(total),
        '-r',
        String(fps),
        ...LEAN,
        '-c:v',
        'libx264',
        ...X264,
        '-preset',
        o.preview ? 'ultrafast' : 'veryfast',
        '-crf',
        crf,
        video,
      ],
      '장면을 이어 붙이지 못했습니다.'
    );
  } else
    await ff(
      ['-f', 'concat', '-safe', '0', '-i', vlist, '-c', 'copy', video],
      '장면을 이어 붙이지 못했습니다.'
    );
  await ff(
    ['-f', 'concat', '-safe', '0', '-i', alist, '-c', 'copy', voice],
    '음성을 이어 붙이지 못했습니다.'
  );
  const hasVoice = voiceParts.some(p => p.length),
    out = path.join(o.dir, o.preview ? 'preview.mp4' : 'video.mp4');
  // 소리 입력: 0=이어 붙인 음성, 1=배경음악.
  // 이어 붙인 음성은 채널 정보가 비어 있을 수 있어 먼저 48kHz 스테레오로 맞춘다(데모 ffmpeg 5.1이 채널을 정하지 못했다, 11/2).
  const ain = ['-i', voice],
    chains: string[] = [`[0:a]${STEREO_48K},asetpts=PTS-STARTPTS[v0]`];
  if (doc.bgm && musicFile) {
    const b = doc.bgm;
    ain.push('-ss', String(b.start), '-stream_loop', '-1', '-i', musicFile);
    chains.push(
      `[1:a]aresample=48000,aformat=channel_layouts=stereo,atrim=0:${total},asetpts=PTS-STARTPTS,volume=${b.volume}${b.fadeIn > 0 ? `,afade=t=in:st=0:d=${b.fadeIn}` : ''}${b.fadeOut > 0 ? `,afade=t=out:st=${r2(Math.max(0, total - b.fadeOut))}:d=${b.fadeOut}` : ''}[bgm]`
    );
    if (b.duck && hasVoice)
      chains.push(
        '[v0]asplit=2[v1][v2]',
        '[bgm][v1]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[duck]',
        '[v2][duck]amix=inputs=2:normalize=0:duration=first[mix]'
      );
    else chains.push('[v0][bgm]amix=inputs=2:normalize=0:duration=first[mix]');
  } else chains.push('[v0]anull[mix]');
  // loudnorm은 완전한 디지털 무음을 NaN으로 만들므로, 무음 합성 음성만 있을 때는 소리 크기를 맞추지 않는다.
  // 배경음악만 있을 때(카드·글자 모션)도 맞추지 않는다: 맞추면 음악 볼륨(0~1) 설정이 모두 같은 소리 크기로 뭉개진다.
  const loud = (hasVoice && o.tts.id !== 'synthetic') || scenes.some(s => s.sfx?.length);
  chains.push(finalAudioChain('[mix]', loud, loudnessTarget(doc)));
  // SRT는 자막 트랙 입력으로도 쓰이므로 최종 합치기 전에 만든다.
  let offset = 0,
    n = 0;
  const srtRows: string[] = [];
  for (const s of scenes) {
    for (const c of s.captions)
      srtRows.push(`${++n}\n${stamp(offset + c.start)} --> ${stamp(offset + c.end)}\n${c.text}\n`);
    offset += s.seconds;
  }
  const srt = path.join(o.dir, 'captions.srt');
  await writeFile(srt, srtRows.join('\n'));
  // 자막 트랙은 mov_text로 넣고 언어 태그를 단다(교수님 카드 영상과 같은 방식).
  const track = doc.subtitleTrack && srtRows.length ? doc.subtitleTrack : undefined;
  const silent = !!o.omitSilentAudio && !doc.bgm && !hasVoice && !scenes.some(s => s.sfx?.length);
  // 데모 서버 512MB(11/1): 소리(크기 맞추기·섞기·AAC)를 먼저 따로 만들고, 그림은 다시 인코딩하지 않고 붙인다. 한 번에 쓰는 메모리를 나눈다.
  const audio = path.join(o.dir, 'audio.m4a');
  if (!silent)
    await ff(
      [
        ...ain,
        '-filter_complex',
        chains.join(';'),
        '-map',
        '[aout]',
        '-t',
        String(total),
        ...LEAN,
        '-threads',
        '1',
        '-c:a',
        'aac',
        '-b:a',
        '160k',
        audio,
      ],
      '영상 소리를 만들지 못했습니다.'
    );
  const args = ['-i', video, ...(silent ? [] : ['-i', audio])],
    srtIdx = args.filter(x => x === '-i').length;
  if (track) args.push('-i', srt);
  await ff(
    [
      ...args,
      '-map',
      '0:v',
      ...(silent ? [] : ['-map', '1:a']),
      ...(track
        ? ['-map', `${srtIdx}:s:0`, '-c:s', 'mov_text', '-metadata:s:s:0', `language=${track.lang}`]
        : []),
      '-t',
      String(total),
      '-c:v',
      'copy',
      ...(silent ? [] : ['-c:a', 'copy']),
      '-movflags',
      '+faststart',
      out,
    ],
    '최종 영상을 합치지 못했습니다.'
  );
  const manifest = path.join(o.dir, 'manifest.json'),
    p = await probe(out);
  await writeFile(
    manifest,
    JSON.stringify(
      {
        ratio: doc.ratio,
        width: p.width,
        height: p.height,
        seconds: total,
        preview: !!o.preview,
        font: doc.font,
        voice: hasVoice ? o.tts.id : null,
        glyphCheck: 'passed',
        speechCheck: { checked: !!o.verify, issues: speechIssues },
        chapters: chapters({ scenes }).list,
        bgm: doc.bgm
          ? {
              title: doc.bgm.title,
              author: doc.bgm.author,
              source: doc.bgm.source,
              license: doc.bgm.license,
            }
          : null,
        fps,
        sfx: scenes.flatMap(s =>
          (s.sfx ?? []).map(x => ({ scene: s.id, sound: x.sound, at: x.at }))
        ),
        scenes: scenes.map(s => ({
          id: s.id,
          seconds: s.seconds,
          motion: s.motion,
          captions: s.captions,
        })),
      },
      null,
      2
    )
  );
  return { file: out, srt, manifest, seconds: total, scenes, subtitleTrack: !!track, speechIssues };
}

/** SVG 한 장 → PNG(렌더 배율). w는 SVG의 원래 폭(px). */
async function svgPng(svg: string, w: number, scale: number) {
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return scale === 1
    ? png
    : sharp(png)
        .resize(Math.max(1, Math.round(w * scale)))
        .png()
        .toBuffer();
}
