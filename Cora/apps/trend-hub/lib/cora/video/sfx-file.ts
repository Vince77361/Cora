import path from 'node:path';
import {access} from 'node:fs/promises';
import {run,ffmpegBin} from './ffmpeg';
import {SFX_SOURCES} from './sfx';

/** A WAV file for the sound: built-ins are made once per render folder, own audio comes from the music folder. */
export async function sfxFile(sound:string,dir:string,musicDir:string|undefined){
 const b=SFX_SOURCES[sound];
 if(b){
  const out=path.join(dir,`sfx-${sound.slice(8)}.wav`);
  try{await access(out);}catch{await run(ffmpegBin(),['-v','error','-y','-f','lavfi','-i',b.src,'-af',b.filter,'-ac','2','-ar','48000',out],{failMessage:'효과음을 만들지 못했습니다.'});}
  return out;
 }
 const own=path.join(musicDir??dir,sound);
 try{await access(own);}catch{throw new Error('효과음 파일을 찾을 수 없습니다. 음악·효과음을 다시 골라 주세요.');}
 return own;
}
