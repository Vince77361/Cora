import sharp from 'sharp';
import {textSvg,layoutText,assertGlyphs} from './text-outline';
import type {VideoDoc,VideoScene} from './scene-doc';
import type {CaptionPreset} from './video-template';
import {gradeSharp} from './grade';

/** Scene stills and caption overlays drawn with bundled-font outlines (no system font involved). */
export const frameSize=(ratio:VideoDoc['ratio'])=>({'9:16':{width:1080,height:1920},'16:9':{width:1920,height:1080},'4:5':{width:1080,height:1350},'1:1':{width:1080,height:1080}} as const)[ratio];

/** D92: four caption presets checked with Korean text. Only these are offered. */
export const CAPTION_PRESETS:{id:CaptionPreset;label:string}[]=[
 {id:'basic',label:'기본 흰 글자 + 검은 상자'},{id:'yellow',label:'노란 강조'},{id:'brand-box',label:'브랜드색 상자'},{id:'top-small',label:'상단 작은 자막'},
];
const svgDoc=(w:number,h:number,body:string)=>`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
/** Mixes a #RRGGBB color toward black; amount 0 keeps it, 1 is black. */
export const shade=(hex:string,amount:number)=>'#'+[1,3,5].map(i=>Math.round(parseInt(hex.slice(i,i+2),16)*(1-amount)).toString(16).padStart(2,'0')).join('');
const escapeAttr=(s:string)=>s.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');

export const chartValue=(v:number,unit:string)=>v.toLocaleString('ko-KR')+unit;
const chartTexts=(scene:VideoScene)=>scene.chart?[...scene.chart.items.map(i=>i.label),...scene.chart.items.map(i=>chartValue(i.value,scene.chart!.unit))]:[];

/** F055: horizontal bars, longest = 78% of the width; label above each bar and value at its end. */
function chartSvg(chart:NonNullable<VideoScene['chart']>,a:{font:VideoDoc['font'];x:number;y:number;width:number;bottom:number;W:number;color:string}){
 const n=chart.items.length,row=Math.max(24,Math.min(Math.round(a.W*.12),Math.floor((a.bottom-a.y)/n)));
 const max=Math.max(...chart.items.map(i=>i.value),1),label=Math.round(row*.3),barH=Math.round(row*.36),out:string[]=[];
 chart.items.forEach((it,k)=>{
  const top=a.y+k*row,bw=Math.max(4,Math.round(a.width*.78*it.value/max));
  out.push(textSvg(it.label,{font:a.font,weight:700,size:label,maxWidth:a.width,x:a.x,y:top,align:'left',color:a.color}));
  out.push(`<rect x="${a.x}" y="${top+Math.round(label*1.35)}" width="${bw}" height="${barH}" rx="${Math.round(barH*.2)}" fill="${a.color}" fill-opacity="${k===0?1:.75}"/>`);
  out.push(textSvg(chartValue(it.value,chart.unit),{font:a.font,weight:700,size:label,maxWidth:Math.round(a.width*.22),x:a.x+bw+Math.round(label*.4),y:top+Math.round(label*1.35)+Math.round((barH-label*1.2)/2),align:'left',color:a.color}));
 });
 return out.join('');
}

/**
 * The scene photo cut to the frame: cover-fit, enlarged by `zoom`, with the point (x,y) kept in view, then
 * colour-corrected. Done here (not in SVG) so position, zoom and colour match what the editor promises.
 */
export async function framedPhoto(dataUri:string,W:number,H:number,frame:VideoScene['frame'],color:VideoScene['color']){
 const buf=Buffer.from(dataUri.slice(dataUri.indexOf(',')+1),'base64'),meta=await sharp(buf).metadata();
 const iw=meta.width??W,ih=meta.height??H,f=frame??{x:.5,y:.5,zoom:1};
 const cover=Math.max(W/iw,H/ih)*f.zoom,sw=Math.min(iw,Math.round(W/cover)),sh=Math.min(ih,Math.round(H/cover));
 const left=Math.round((iw-sw)*f.x),top=Math.round((ih-sh)*f.y);
 const out=await gradeSharp(sharp(buf).extract({left,top,width:sw,height:sh}).resize(W,H,{fit:'fill'}),color).png().toBuffer();
 return 'data:image/png;base64,'+out.toString('base64');
}

/** `overlay`: text and shade only on a transparent frame, laid over a scene video clip. */
export async function sceneFramePng(scene:VideoScene,doc:VideoDoc,scale=1,overlay=false){
 const {width:W,height:H}=frameSize(doc.ratio),side=Math.round(W*.08),inner=W-side*2;
 // Text is sized from the shorter side so a 16:9 frame is not crowded by 1920px-wide letters.
 const u=Math.min(W,H);
 const font=scene.font??doc.font,color=scene.textColor??doc.textColor??'#ffffff';
 assertGlyphs([scene.headline,scene.body,doc.brand,...chartTexts(scene)],font);
 const parts:string[]=[];
 if(overlay){
  parts.push(`<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".45" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#shade)"/>`);
 } else if(scene.image){
  const photo=await framedPhoto(scene.image,W,H,scene.frame,scene.color);
  parts.push(`<rect width="${W}" height="${H}" fill="#000000"/><image href="${escapeAttr(photo)}" x="0" y="0" width="${W}" height="${H}"/>`);
  parts.push(`<defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".45" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect width="${W}" height="${H}" fill="url(#shade)"/>`);
 } else parts.push(`<rect width="${W}" height="${H}" fill="${scene.background??doc.accent}"/>`);
 const brandSize=Math.round(u*.03);
 parts.push(textSvg(doc.brand,{font,weight:400,size:brandSize,maxWidth:inner,x:side,y:Math.round(H*.05),align:'left',color:'#ffffff'}));
 const onMedia=overlay||!!scene.image;
 let y=Math.round(onMedia||scene.chart?H*.1:H*.3);
 if(scene.headline.trim()){
  const size=Math.round(u*(onMedia?.07:.085)),o={font,weight:700 as const,size,maxWidth:inner,lineHeight:1.25};
  parts.push(textSvg(scene.headline,{...o,x:W/2,y,align:'center',color,highlight:scene.keywords?.length?{words:scene.keywords,color:'#ffd84d'}:undefined}));
  y+=layoutText(scene.headline,o).height+Math.round(size*.5);
 }
 if(scene.body.trim()){
  const size=Math.round(u*.042),o={font,weight:400 as const,size,maxWidth:inner,lineHeight:1.45};
  parts.push(textSvg(scene.body,{...o,x:W/2,y,align:'center',color:'#f2f2f2'}));
  y+=layoutText(scene.body,o).height+Math.round(size*.8);
 }
 if(scene.chart)parts.push(chartSvg(scene.chart,{font,x:side,y,width:inner,bottom:Math.round(H*(doc.ratio==='16:9'?.76:.68)),W:u,color}));
 const png=await sharp(Buffer.from(svgDoc(W,H,parts.join(''))),{limitInputPixels:W*H*4}).png().toBuffer();
 return scale===1?png:sharp(png).resize(Math.round(W*scale)).png().toBuffer();
}

/** Transparent full-frame caption overlay for one sentence. Highlight words are colored per preset. */
export async function captionPng(text:string,preset:CaptionPreset,doc:VideoDoc,highlight:string[],scale=1,visible?:number){
 const {width:W,height:H}=frameSize(doc.ratio);
 assertGlyphs([text],doc.font);
 const small=preset==='top-small',size=Math.round(W*(small?.036:.05)),maxWidth=Math.round(W*.84),pad=Math.round(size*.45);
 const o={font:doc.font,weight:700 as const,size,maxWidth,lineHeight:1.3};
 const lay=layoutText(text,o),boxW=Math.round(Math.max(...lay.lines.map(l=>l.width))+pad*2),boxH=lay.height+pad*2;
 const top=small?Math.round(H*.08):Math.round(H*(doc.ratio==='16:9'?.8:.74)-boxH/2);
 // The brand box is a darker shade of the accent so it still stands out on a brand-color card.
 const fill=preset==='brand-box'?shade(doc.accent,.55):'#000000',opacity=preset==='brand-box'?1:.62;
 const hiColor=preset==='yellow'?'#ffd84d':preset==='brand-box'?'#ffffff':'#ffd84d';
 const box=`<rect x="${Math.round(W/2-boxW/2)}" y="${top}" width="${boxW}" height="${boxH}" rx="${Math.round(size*.25)}" fill="${fill}" fill-opacity="${opacity}"/>`;
 const words=preset==='brand-box'?[]:highlight;
 const body=textSvg(text,{...o,x:W/2,y:top+pad,align:'center',color:'#ffffff',highlight:words.length?{words,color:hiColor}:undefined,visible});
 const png=await sharp(Buffer.from(svgDoc(W,H,box+body))).png().toBuffer();
 return scale===1?png:sharp(png).resize(Math.round(W*scale)).png().toBuffer();
}
