// 글자 모션 어댑터(renderMotionVideo) 시험: 교수님 renderMotion과 같은 파일 위치·결과 모양을 장면 렌더러로 만든다.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import {run,ffmpegBin,probe} from '@/lib/cora/video/ffmpeg';
import {videoPath} from '@/lib/cora/video';
import {parseMotion,motionSchedule} from '@/lib/cora/video/motion';
import {renderMotionVideo} from '../services/motion-video';

let tmp='';
before(async()=>{tmp=await mkdtemp(path.join(tmpdir(),'cora-motion-video-'));process.env.CORA_DATA_DIR=path.join(tmp,'data');});
after(()=>rm(tmp,{recursive:true,force:true}));
const mp4=(u:string,id:string)=>path.join(videoPath(u,id),'video.mp4');
async function frame(file:string,t:number){
 const out=path.join(tmp,`f-${Math.random().toString(36).slice(2)}.png`);
 await run(ffmpegBin(),['-v','error','-y','-ss',String(t),'-i',file,'-frames:v','1',out],{failMessage:'frame'});
 return sharp(out).removeAlpha().raw().toBuffer();
}
const input=(o:Record<string,unknown>={})=>parseMotion({title:'가을 신메뉴 출시',lines:['따뜻한 라테','30% 할인','9월 30일까지'],seconds:6,ratio:'4:5',...o});

test('글자 모션은 요청한 크기·길이로 만들어지고 폴더에는 영상만 남는다',async()=>{
 const i=input(),r=await renderMotionVideo('u1','m1',i);
 const p=await probe(mp4('u1','m1'));
 assert.deepEqual([p.width,p.height],[1080,1350]);assert(Math.abs(p.duration-6)<.2,String(p.duration));
 assert.equal(p.hasAudio,false);assert.deepEqual(p.subtitleLanguages,[]);
 assert.deepEqual((await readdir(videoPath('u1','m1'))).sort(),['video.mp4']);
 assert.deepEqual(Object.keys(r).sort(),['audio','burned','frames','height','kind','lines','ratio','scenes','schedule','seconds','status','subtitleTrack','subtitles','title','width'].sort());
 assert.deepEqual([r.status,r.kind,r.seconds,r.width,r.height,r.ratio,r.audio,r.title,r.lines],['ready','motion',6,1080,1350,'4:5',false,i.title,i.lines]);
 assert.deepEqual(r.schedule,motionSchedule(3,6));
});

test('줄이 나타나는 시각에 따라 화면이 달라진다',async()=>{
 await renderMotionVideo('u1','m2',input());
 const f=mp4('u1','m2'),a=await frame(f,.1),b=await frame(f,1.8),c=await frame(f,4);
 assert.notDeepEqual(a,b);assert.notDeepEqual(b,c);
});

test('줄이 없는 글자 모션도 만들어진다',async()=>{
 const r=await renderMotionVideo('u1','m3',input({lines:[],seconds:5}));
 assert.equal(r.seconds,5);assert(Math.abs((await probe(mp4('u1','m3'))).duration-5)<.2);
});

test('배경음악이 있으면 영상 길이로 잘린 소리가 들어간다',async()=>{
 const long=path.join(tmp,'long.wav');await run(ffmpegBin(),['-v','error','-y','-f','lavfi','-i','sine=frequency=330:duration=12',long],{failMessage:'wav'});
 const r=await renderMotionVideo('u1','m4',input(),{id:'x',file:long,volume:1,fadeOut:0});
 const p=await probe(mp4('u1','m4'));assert.equal(p.hasAudio,true);assert(Math.abs(p.duration-6)<.2);assert.equal(r.audio,true);
});

test('줄은 예전처럼 쌓인다: 줄이 하나씩 늘 때마다 화면의 글자가 많아진다',async()=>{
 const sizes:number[]=[];
 await renderMotionVideo('u1','m5',input());
 const f=mp4('u1','m5');
 const ink=async(t:number)=>{const b=await frame(f,t);const bg=[b[0],b[1],b[2]];let n=0;for(let i=0;i<b.length;i+=3)if(Math.abs(b[i]-bg[0])+Math.abs(b[i+1]-bg[1])+Math.abs(b[i+2]-bg[2])>60)n++;return n;};
 for(const t of [1.2,2.2,3.2])sizes.push(await ink(t));
 assert(sizes[0]<sizes[1]&&sizes[1]<sizes[2],sizes.join(' < '));
});

test('줄 6개에 각 60자인 최대 입력도 만들어진다',async()=>{
 const lines=Array.from({length:6},(_,i)=>String.fromCharCode(0xac00+i).repeat(60));
 const r=await renderMotionVideo('u1','m6',input({lines,seconds:30}));
 assert.equal(r.seconds,30);assert(Math.abs((await probe(mp4('u1','m6'))).duration-30)<.3);
});
