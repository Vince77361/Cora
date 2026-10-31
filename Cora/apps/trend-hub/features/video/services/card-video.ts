// 교수님 카드→MP4 입력(카드 PNG + 장면 시간·자막)을 장면 렌더러로 그리는 서버 전용 어댑터.
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { timeline, subtitles, type SceneTiming } from '@/features/video/utils/card-timeline';
import { videoPath, type RenderOptions } from './card-reel';
import {
  ratioGeometry,
  parseLang,
  BRAND_COLOR,
  type Lang,
  type Ratio,
} from '@/features/video/utils/geometry';
import { validateStyle, type SubtitleStyle } from '@/features/video/utils/render-template';
import { checkNarration } from '@/features/video/utils/narration';
import type { MediaItem } from '@/features/video/utils/manifest';
import { renderSceneVideo } from '@/features/video/render/scene-video';
import { syntheticTts } from '@/features/video/render/tts';
import type { VideoDoc } from '@/features/video/utils/scene-doc';

/** 교수님 renderVideo 반환형과 같은 키. 저장소·편집기가 이 모양을 그대로 읽는다. */
export interface CardVideoResult {
  status: 'ready';
  seconds: number;
  frames: number;
  width: number;
  height: number;
  ratio: Ratio;
  audio: boolean;
  subtitles: boolean;
  subtitleTrack: boolean;
  burned: boolean;
  lang: Lang;
  scenes: SceneTiming[];
  warnings: string[];
  narration: ReturnType<typeof checkNarration>;
  manifest: MediaItem[];
  settings: {
    ratio: Ratio;
    lang: Lang;
    track: boolean;
    burn: boolean;
    style: SubtitleStyle;
    bgm: { id: string; volume: number; fadeOut: number } | null;
  };
}

/** 예전 렌더기와 같은 프레임 검사(형식·크기·PNG 서명)와 같은 오류 문구. */
/** 브라우저가 보낸 장면은 800KB까지. 서버가 저장 카드로 직접 그린 장면(사진이 꽉 찬 표지 등)은 maxChars 로 더 받는다. */
function pngBytes(f: unknown, maxChars = 800000) {
  if (
    typeof f !== 'string' ||
    f.length > maxChars ||
    !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(f)
  )
    throw new Error('PNG 장면 형식을 확인해 주세요.');
  const data = Buffer.from(f.split(',')[1], 'base64');
  if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw new Error('올바른 PNG가 아닙니다.');
  return data;
}

/**
 * 카드 PNG를 영상 크기에 맞춘다. 예전 렌더기(fitFilter)처럼 늘리거나 자르지 않고 가운데 두고 브랜드색 여백을 채운다.
 * 장면 렌더러의 카드 장면은 화면을 채우게 자르므로, 미리 화면 크기로 맞춰 두면 자르는 일이 없다.
 */
async function fitCard(data: Buffer, width: number, height: number) {
  const out = await sharp(data)
    .resize(width, height, { fit: 'contain', background: BRAND_COLOR })
    .png()
    .toBuffer();
  return 'data:image/png;base64,' + out.toString('base64');
}

// 교수님 카드→MP4 입력(카드 PNG + 장면 시간·자막)을 내 장면 렌더러로 그린다. 저장 위치·결과 모양은 교수님 renderVideo와 같다.
export async function renderCardVideo(
  userId: string,
  id: string,
  frames: string[],
  seconds: number,
  sceneInput?: unknown,
  opts: RenderOptions & { maxFrameChars?: number } = {}
): Promise<CardVideoResult> {
  const scenes = timeline(frames.length, sceneInput, seconds),
    srt = subtitles(scenes);
  const geo = ratioGeometry(opts.ratio),
    lang = parseLang(opts.lang),
    style = validateStyle(opts.style),
    warnings: string[] = [];
  const wantTrack = opts.track ?? true;
  let burn = !!opts.burn;
  if (burn && !srt) {
    burn = false;
    warnings.push('자막이 있는 장면이 없어 자막 입히기는 건너뛰었습니다.');
  }
  // 프레임 검사는 폴더를 만들기 전에 끝낸다.
  const bytes = frames.map(f => pngBytes(f, opts.maxFrameChars));
  const images = await Promise.all(bytes.map(b => fitCard(b, geo.width, geo.height)));
  const doc: VideoDoc = {
    ratio: geo.ratio,
    font: 'pretendard',
    brand: '',
    accent: '#000000',
    captionStyle: 'custom',
    customCaption: style,
    transition: 'cut',
    subtitleTrack: wantTrack ? { lang } : undefined,
    burnCaptions: burn ? undefined : false,
    bgm: opts.bgm
      ? {
          file: path.basename(opts.bgm.file),
          title: opts.bgm.id,
          author: '',
          source: '저장한 음악',
          license: '사용자 제공',
          start: 0,
          volume: opts.bgm.volume,
          fadeIn: 0,
          fadeOut: opts.bgm.fadeOut,
          duck: false,
        }
      : undefined,
    // 교수님 subtitles()처럼 빈 줄을 접는다: 빈 줄은 SRT 항목을 일찍 끝낸다.
    scenes: scenes.map((s, i) => ({
      id: `card-${i + 1}`,
      headline: '',
      body: '',
      image: images[i],
      card: true,
      captions: s.subtitle
        ? [{ start: 0, end: s.seconds, text: s.subtitle.replace(/\n\s*\n/g, '\n') }]
        : [],
      narration: '',
      motion: 'none',
      seconds: s.seconds,
      keywords: s.keyword ? [s.keyword] : undefined,
    })),
  };
  const dir = videoPath(userId, id);
  await mkdir(dir, { recursive: true });
  const work = await mkdtemp(path.join(dir, 'work-'));
  try {
    // 예전 카드 영상 규격에 가장 가까운 내보내기: 원본 크기, 24fps, 보통 화질.
    const r = await renderSceneVideo(doc, {
      dir: work,
      tts: syntheticTts(),
      musicDir: opts.bgm ? path.dirname(opts.bgm.file) : undefined,
      export: { scale: 1, fps: 24, quality: 'standard' },
      omitSilentAudio: true,
      timeoutMs: 120000,
    });
    // SRT는 교수님 형식(장면 경계 초 단위) 그대로 쓴다. 영상 안 자막 트랙과 시각이 같다.
    if (srt) await writeFile(path.join(dir, 'subtitles.srt'), srt);
    await rename(r.file, path.join(dir, 'video.mp4'));
    return {
      status: 'ready',
      seconds: r.seconds,
      frames: frames.length,
      width: geo.width,
      height: geo.height,
      ratio: geo.ratio as Ratio,
      audio: !!opts.bgm,
      subtitles: !!srt,
      subtitleTrack: r.subtitleTrack,
      burned: burn,
      lang,
      scenes,
      warnings,
      narration: checkNarration(scenes, opts.narrationRate),
      manifest: opts.manifest ?? [],
      settings: {
        ratio: geo.ratio as Ratio,
        lang,
        track: r.subtitleTrack,
        burn,
        style,
        bgm: opts.bgm
          ? { id: opts.bgm.id, volume: opts.bgm.volume, fadeOut: opts.bgm.fadeOut }
          : null,
      },
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
