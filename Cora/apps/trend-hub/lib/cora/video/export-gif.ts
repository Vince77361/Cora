import {run,ffmpegBin} from './ffmpeg';
import {GIF_MAX_SECONDS,GIF_WIDTH,GIF_FPS} from './export-settings';

/** A looping GIF (≤480px wide, 12fps, 256-colour palette made for this video) from the rendered MP4. */
export async function gifFromMp4(mp4:string,out:string,seconds:number,timeoutMs=180000){
 if(seconds>GIF_MAX_SECONDS)throw new Error(`GIF는 ${GIF_MAX_SECONDS}초 이하 영상만 만들 수 있습니다(지금 ${seconds}초). MP4로 받아 주세요.`);
 const f=`fps=${GIF_FPS},scale='min(${GIF_WIDTH},iw)':-2:flags=lanczos`;
 await run(ffmpegBin(),['-v','error','-y','-i',mp4,'-filter_complex',`[0:v]${f},split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4`,'-loop','0',out],{timeoutMs,failMessage:'GIF를 만들지 못했습니다.'});
}
