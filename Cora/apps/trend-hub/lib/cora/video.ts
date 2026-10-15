import path from'node:path';
import type {MediaItem}from'./video/manifest';
export const videoPath=(userId:string,id:string)=>path.join(process.env.CORA_DATA_DIR||path.join(process.cwd(),'data','cora'),'videos',userId,id);
export interface RenderOptions{ratio?:unknown;lang?:unknown;track?:boolean;burn?:boolean;style?:unknown;bgm?:{id:string;file:string;volume:number;fadeOut:number};manifest?:MediaItem[];narrationRate?:number}
/** Shared audio chain: volume, fade-out at the end, loop when shorter than the video, trim when longer. */
export const bgmFilter=(input:number,total:number,volume:number,fadeOut:number)=>`[${input}:a]volume=${volume},${fadeOut>0?`afade=t=out:st=${Math.max(0,total-fadeOut).toFixed(2)}:d=${fadeOut},`:''}atrim=0:${total},asetpts=PTS-STARTPTS[aout]`;
