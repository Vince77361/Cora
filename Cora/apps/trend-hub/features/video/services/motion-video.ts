// 교수님 글자 모션 입력(제목 + 줄 + 등장 시각)을 내 장면 렌더러로 그리는 서버 전용 어댑터.
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { videoPath } from './card-reel';
import { ratioGeometry } from '@/features/video/utils/geometry';
import { motionSchedule, type MotionInput } from '@/features/video/utils/render-motion';
import { renderSceneVideo } from '@/features/video/render/scene-video';
import { syntheticTts } from '@/features/video/render/tts';
import type { VideoDoc } from '@/features/video/utils/scene-doc';

/** 교수님 renderMotion 반환형과 같은 키. 저장소가 이 모양을 그대로 읽는다. */
export interface MotionVideoResult {
  status: 'ready';
  kind: 'motion';
  seconds: number;
  frames: number;
  width: number;
  height: number;
  ratio: MotionInput['ratio'];
  audio: boolean;
  subtitles: false;
  subtitleTrack: false;
  burned: false;
  scenes: never[];
  title: string;
  lines: string[];
  schedule: ReturnType<typeof motionSchedule>;
}

// 장면 하나: 배경색 위에 제목을 두고, 줄은 motionSchedule 시각마다 다음 줄이 나타나는 자막으로 넣는다.
// 줄은 예전처럼 쌓인다: 자막 i는 1..i번째 줄을 모두 담고, 다음 줄이 나타날 때 바뀌어 마지막 것이 끝까지 남는다.
// 제목 강조색은 장면 렌더러가 고정(#ffd84d)해 accent를 따로 받지 못한다.
export async function renderMotionVideo(
  userId: string,
  id: string,
  input: MotionInput,
  bgm?: { id: string; file: string; volume: number; fadeOut: number }
): Promise<MotionVideoResult> {
  const geo = ratioGeometry(input.ratio),
    schedule = motionSchedule(input.lines.length, input.seconds);
  const doc: VideoDoc = {
    ratio: geo.ratio,
    font: 'pretendard',
    brand: '',
    accent: input.background,
    textColor: input.color,
    captionStyle: 'custom',
    customCaption: {
      size: Math.round(1080 * 0.048),
      color: input.color,
      highlight: input.accent,
      position: 'middle',
    },
    transition: 'fade',
    burnCaptions: undefined,
    bgm: bgm
      ? {
          file: path.basename(bgm.file),
          title: bgm.id,
          author: '',
          source: '저장한 음악',
          license: '사용자 제공',
          start: 0,
          volume: bgm.volume,
          fadeIn: 0,
          fadeOut: bgm.fadeOut,
          duck: false,
        }
      : undefined,
    scenes: [
      {
        id: 'motion-1',
        headline: input.title,
        body: '',
        background: input.background,
        keywords: [input.title],
        captions: input.lines.map((_, i) => ({
          start: schedule.starts[i + 1],
          end: i < input.lines.length - 1 ? schedule.starts[i + 2] : input.seconds,
          text: input.lines.slice(0, i + 1).join('\n'),
        })),
        narration: '',
        motion: 'slide',
        seconds: input.seconds,
      },
    ],
  };
  const dir = videoPath(userId, id);
  await mkdir(dir, { recursive: true });
  const work = await mkdtemp(path.join(dir, 'work-'));
  try {
    const r = await renderSceneVideo(doc, {
      dir: work,
      tts: syntheticTts(),
      musicDir: bgm ? path.dirname(bgm.file) : undefined,
      export: { scale: 1, fps: 24, quality: 'standard' },
      omitSilentAudio: true,
      singleScene: true,
      captionMax: 6 * 60 + 5,
      timeoutMs: 120000,
    });
    await rename(r.file, path.join(dir, 'video.mp4'));
    return {
      status: 'ready',
      kind: 'motion',
      seconds: r.seconds,
      frames: 0,
      width: geo.width,
      height: geo.height,
      ratio: geo.ratio,
      audio: !!bgm,
      subtitles: false,
      subtitleTrack: false,
      burned: false,
      scenes: [],
      title: input.title,
      lines: input.lines,
      schedule,
    };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
