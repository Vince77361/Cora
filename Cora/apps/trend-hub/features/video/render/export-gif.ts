// 렌더된 MP4를 GIF로 바꾸는 서버 전용 코드.
import { run, ffmpegBin } from '@/features/video/services/ffmpeg';
import { GIF_MAX_SECONDS, GIF_WIDTH, GIF_FPS } from '@/features/video/utils/export-settings';

/** 렌더된 MP4에서 반복되는 GIF(폭 480px 이하, 12fps, 이 영상용 256색 팔레트)를 만든다. */
export async function gifFromMp4(mp4: string, out: string, seconds: number, timeoutMs = 180000) {
  if (seconds > GIF_MAX_SECONDS)
    throw new Error(
      `GIF는 ${GIF_MAX_SECONDS}초 이하 영상만 만들 수 있습니다(지금 ${seconds}초). MP4로 받아 주세요.`
    );
  const f = `fps=${GIF_FPS},scale='min(${GIF_WIDTH},iw)':-2:flags=lanczos`;
  await run(
    ffmpegBin(),
    [
      '-v',
      'error',
      '-y',
      '-i',
      mp4,
      '-filter_complex',
      `[0:v]${f},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`,
      '-loop',
      '0',
      out,
    ],
    { timeoutMs, failMessage: 'GIF를 만들지 못했습니다.' }
  );
}
