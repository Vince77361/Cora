/**
 * Colour correction for a scene's photo or video (not its text). One set of numbers drives both the photo path
 * (sharp, before the still is drawn) and the video path (FFmpeg filters), so a look matches across the two.
 */
export const GRADE_PRESETS=[
 {id:'none',label:'없음'},{id:'warm',label:'따뜻하게'},{id:'cool',label:'차갑게'},
 {id:'mono',label:'흑백'},{id:'vivid',label:'선명하게'},{id:'film',label:'필름'},
] as const;
export type GradePreset=(typeof GRADE_PRESETS)[number]['id'];
/** brightness -0.3..0.3 (added), contrast 0.5..1.5, saturation 0..2 (1 = unchanged). */
export interface ColorGrade {preset:GradePreset;brightness:number;contrast:number;saturation:number}
export const NO_GRADE:ColorGrade={preset:'none',brightness:0,contrast:1,saturation:1};

const PRESET:Record<GradePreset,{sat:number;con:number;lift:number;gain:[number,number,number]}>={
 none:{sat:1,con:1,lift:0,gain:[1,1,1]},
 warm:{sat:1.05,con:1,lift:0,gain:[1.08,1.01,.9]},
 cool:{sat:1,con:1,lift:0,gain:[.92,1,1.08]},
 mono:{sat:0,con:1.05,lift:0,gain:[1,1,1]},
 vivid:{sat:1.35,con:1.1,lift:0,gain:[1,1,1]},
 film:{sat:.82,con:.9,lift:.04,gain:[1.05,1,.94]},
};
const num=(v:unknown,min:number,max:number,label:string)=>{if(typeof v!=='number'||!(v>=min&&v<=max))throw new Error(`${label}은 ${min}~${max} 사이입니다.`);return Math.round(v*100)/100;};
export function validateGrade(value:unknown,where:string):ColorGrade{
 const v=value as Record<string,unknown>;
 if(!v||typeof v!=='object'||!GRADE_PRESETS.some(p=>p.id===v.preset))throw new Error(`${where} 색 필터를 목록에서 골라 주세요.`);
 return {preset:v.preset as GradePreset,brightness:num(v.brightness,-.3,.3,`${where} 밝기`),contrast:num(v.contrast,.5,1.5,`${where} 대비`),saturation:num(v.saturation,0,2,`${where} 채도`)};
}
export const isNeutral=(g:ColorGrade|undefined)=>!g||(g.preset==='none'&&g.brightness===0&&g.contrast===1&&g.saturation===1);

/** The combined numbers: contrast and saturation multiply with the preset, brightness adds to its lift. */
export function gradeParams(g:ColorGrade){
 const p=PRESET[g.preset];
 return {contrast:Math.round(g.contrast*p.con*1000)/1000,brightness:Math.round((g.brightness+p.lift)*1000)/1000,saturation:Math.round(g.saturation*p.sat*1000)/1000,gain:p.gain};
}

/** FFmpeg filter chain (no leading/trailing comma); '' when nothing changes. */
export function gradeFilter(g:ColorGrade|undefined){
 if(isNeutral(g))return '';
 const p=gradeParams(g!),out=[`eq=contrast=${p.contrast}:brightness=${p.brightness}:saturation=${p.saturation}`];
 if(p.gain.some(x=>x!==1))out.push(`colorchannelmixer=rr=${p.gain[0]}:gg=${p.gain[1]}:bb=${p.gain[2]}`);
 return out.join(',');
}

type Sharp=import('sharp').Sharp;
/** The same grade on a sharp pipeline: out = contrast·(x−128)+128 + 255·brightness, then saturation and channel gains. */
export function gradeSharp(img:Sharp,g:ColorGrade|undefined):Sharp{
 if(isNeutral(g))return img;
 const p=gradeParams(g!);
 let out=img.linear(p.contrast,128-128*p.contrast+255*p.brightness);
 if(p.saturation!==1)out=out.modulate({saturation:p.saturation});
 if(p.gain.some(x=>x!==1))out=out.recomb([[p.gain[0],0,0],[0,p.gain[1],0],[0,0,p.gain[2]]]);
 return out;
}
