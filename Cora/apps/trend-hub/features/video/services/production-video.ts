import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { CoraStore } from '@/lib/db/store';
import { productionVideoSource } from '@/features/library/server';
import { videoPath } from './card-reel';
import { renderCardVideo } from './card-video';
import { probe } from './ffmpeg';
import { withUserLock } from './lock';
import { zip } from '@/features/card-editor/server';
import { assertRenderImages } from '@/features/card-editor/server';
import { savedAudioBytes, savedAudioInfo, validateSavedAudio } from '@/features/card-editor/server';

type Source = ReturnType<typeof productionVideoSource>;
/** 서버가 저장 카드로 직접 그린 PNG 한 장의 상한. 사진이 꽉 찬 매거진 표지는 2MB 안팎이라 800KB로는 막힌다. */
export const SAVED_FRAME_MAX = 6_000_000;
const enc = new TextEncoder(),
  sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const allowed = [
  'action',
  'confirm',
  'actorId',
  'clientId',
  'projectId',
  'version',
  'snapshotHash',
];
/** Only a saved source may supply visuals, timing and subtitles. Caller frames/URLs/settings are never accepted. */
export function savedVideoInput(s: CoraStore, actor: string, b: Record<string, unknown>) {
  if (
    Object.keys(b).some(k => !allowed.includes(k)) ||
    b.action !== 'render-saved-scenes' ||
    b.confirm !== true
  )
    throw new Error('INVALID_VIDEO_REQUEST');
  if (b.actorId !== actor) throw new Error('ACTOR_CHANGED');
  if (typeof b.snapshotHash !== 'string' || !/^[a-f0-9]{64}$/.test(b.snapshotHash))
    throw new Error('INVALID_VIDEO_REQUEST');
  const source = productionVideoSource(s, actor, b.clientId, b.projectId, b.version);
  if (source.snapshotHash !== b.snapshotHash) throw new Error('CONFLICT');
  return source;
}
/** Sharp is declared directly; server fonts can differ from the browser. Geometry/bytes do not prove design quality. */
export async function rasterSavedScenes(source: Source) {
  await assertRenderImages(source.scenes.map(scene => scene.svg));
  const frames: string[] = [],
    files: { sceneId: string; svgSha256: string; pngSha256: string; pngBytes: number }[] = [];
  for (const scene of source.scenes) {
    const svg = Buffer.from(scene.svg, 'utf8');
    const { data, info } = await sharp(svg, {
      density: 72,
      limitInputPixels: 1080 * 1920,
      failOn: 'error',
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    if (info.width !== source.width || info.height !== source.height)
      throw new Error('VIDEO_GEOMETRY');
    const frame = 'data:image/png;base64,' + data.toString('base64');
    if (frame.length > SAVED_FRAME_MAX) throw new Error('VIDEO_FRAME_TOO_LARGE');
    frames.push(frame);
    files.push({
      sceneId: scene.id,
      svgSha256: sha(svg),
      pngSha256: sha(data),
      pngBytes: data.length,
    });
  }
  return { frames, files };
}
/** Export only: no project/receipt/approval/hosted asset writes. Unique temporary render directories are removed on success/failure. */
export async function renderSavedVideo(source: Source, actor: string) {
  return withUserLock(actor, async () => {
    const jobId = randomUUID(),
      dir = videoPath(actor, jobId);
    try {
      let bgm: { id: string; file: string; volume: number; fadeOut: number } | undefined;
      let audioInfo:
        | (ReturnType<typeof savedAudioInfo> & {
            name: string;
            license: string;
            sha256: string;
            volume: number;
            fadeOut: number;
          })
        | undefined;
      if (source.audio) {
        const audio = validateSavedAudio(source.audio),
          bytes = savedAudioBytes(audio.data),
          info = savedAudioInfo(bytes);
        await mkdir(dir, { recursive: true });
        const file = path.join(dir, 'background.wav');
        await writeFile(file, bytes);
        bgm = {
          id: 'saved-background',
          file,
          volume: audio.volume,
          fadeOut: Math.min(audio.fadeOut, source.totalSeconds),
        };
        audioInfo = {
          ...info,
          name: audio.name,
          license: audio.license,
          sha256: sha(bytes),
          volume: bgm.volume,
          fadeOut: bgm.fadeOut,
        };
      }
      const raster = await rasterSavedScenes(source);
      await renderCardVideo(
        actor,
        jobId,
        raster.frames,
        source.rendererTimeline[0].seconds,
        source.rendererTimeline,
        {
          ratio: source.ratio,
          lang: 'kor',
          track: true,
          burn: false,
          maxFrameChars: SAVED_FRAME_MAX,
          ...(bgm ? { bgm } : {}),
        }
      );
      const file = path.join(dir, 'video.mp4');
      if ((await stat(file)).size > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
      const media = await probe(file);
      if (
        !media.hasVideo ||
        media.hasAudio !== !!source.audio ||
        media.width !== source.width ||
        media.height !== source.height ||
        Math.abs(media.duration - source.totalSeconds) > 0.1 ||
        !Number.isFinite(media.duration) ||
        (source.subtitles
          ? media.subtitleLanguages.length !== 1 || media.subtitleLanguages[0] !== 'kor'
          : media.subtitleLanguages.length !== 0)
      )
        throw new Error('VIDEO_OUTPUT_MISMATCH');
      const entries = [
        { name: 'video.mp4', bytes: new Uint8Array(await readFile(file)) },
        { name: 'subtitles.srt', bytes: enc.encode(source.subtitles) },
        { name: 'caption.txt', bytes: enc.encode(source.caption) },
      ];
      const manifest = {
        format: 'cora-saved-mp4-export-v1' as const,
        clientId: source.clientId,
        projectId: source.projectId,
        projectVersion: source.projectVersion,
        snapshotHash: source.snapshotHash,
        ...(audioInfo ? { audio: audioInfo } : {}),
        rasterizer: 'sharp-server-svg',
        frames: raster.files,
        ratio: source.ratio,
        width: source.width,
        height: source.height,
        totalSeconds: source.totalSeconds,
        media,
        files: entries.map(e => ({
          name: e.name,
          bytes: e.bytes.byteLength,
          sha256: sha(e.bytes),
        })),
        policy: {
          publishing: false,
          approvalCopied: false,
          hosted: false,
          audioIncluded: !!source.audio,
          subtitleBurned: false,
          fontPixelQualityVerified: false,
        },
      };
      entries.push(
        { name: 'manifest.json', bytes: enc.encode(JSON.stringify(manifest, null, 2)) },
        {
          name: 'README.txt',
          bytes: enc.encode(
            `현재 저장 장면 SVG를 서버에서 PNG로 변환하고 기존 영상 렌더기로 만든 MP4입니다.\n장면 시간·자막·비율·캡션은 저장본 기준입니다. ${source.audio ? '저장한 배경음악을 사용하며' : '무음이며'} 자막은 선택 가능한 한국어 트랙과 SRT입니다. 자막을 영상에 입히거나 음성을 만들지 않습니다.\n서버 글꼴은 브라우저와 다를 수 있습니다. 전체 글꼴·픽셀·배치 품질 및 유비 최종 편집 화면 통합 검수가 아닙니다.\n게시·승인·호스팅·결과 영수증 저장을 수행하지 않습니다. 이미 받은 파일은 권한 철회로 회수되지 않습니다.\n`
          ),
        }
      );
      const bytes = zip(entries);
      if (bytes.byteLength > 20_000_000) throw new Error('EXPORT_TOO_LARGE');
      return {
        bytes,
        manifest,
        filename: `cora-${source.projectId}-v${source.projectVersion}-video.zip`,
      };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
/** Call after all asynchronous work, including temporary cleanup, immediately before sending bytes. */
export function assertSavedVideoCurrent(
  s: CoraStore,
  actor: string,
  source: Source,
  currentActor: () => string | undefined
) {
  if (currentActor() !== actor) throw new Error('SESSION_CHANGED');
  const now = productionVideoSource(
    s,
    actor,
    source.clientId,
    source.projectId,
    source.projectVersion
  );
  if (now.snapshotHash !== source.snapshotHash) throw new Error('CONFLICT');
}
