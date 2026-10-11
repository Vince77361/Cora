import {createHash} from 'node:crypto';
import type {CoraStore} from './store';
import {validateDraft} from './model';
import {figmaExport} from './editor/figma-export';
import {zip} from './export';
import {artwork} from './artwork';

const enc=new TextEncoder();
const sha=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const id=(v:unknown)=>{if(typeof v!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(v))throw new Error('INVALID_EXPORT');return v;};
const version=(v:unknown)=>{if(!Number.isSafeInteger(v)||Number(v)<1)throw new Error('INVALID_EXPORT');return Number(v);};
/** A bounded saved snapshot for the existing browser PNG renderer. Recomputed for the final delivery check. */
export function productionPngSource(s:CoraStore,actor:string,clientId:unknown,projectId:unknown,expectedVersion:unknown){
 const client=id(clientId),project=id(projectId),expected=version(expectedVersion);
 return s.withClientAccess(actor,client,owner=>{
  const p=s.get(owner,project);
  if(!p||p.clientId!==client)throw new Error('NOT_FOUND');
  if(p.version!==expected)throw new Error('CONFLICT');
  const draft=validateDraft(p),cards=draft.slides.map((slide,i)=>artwork(slide,draft,i));
  if(cards.some(c=>c.overflow))throw new Error('EXPORT_OVERFLOW');
  const height=Number(/height="(\d+)"/.exec(cards[0].svg)![1]);
  const data={format:'cora-saved-png-source-v1' as const,clientId:client,projectId:project,projectVersion:expected,width:1080,height,cards:cards.map(c=>c.svg),caption:draft.caption};
  const encoded=enc.encode(JSON.stringify(data));if(encoded.byteLength>20_000_000)throw new Error('EXPORT_TOO_LARGE');
  return {...data,snapshotHash:sha(encoded)};
 });
}
/** Explicit export of one current saved version. No project, receipt, approval or hosted asset is written. */
export function productionSvgExport(s:CoraStore,actor:string,clientId:unknown,projectId:unknown,expectedVersion:unknown){
 const client=id(clientId),project=id(projectId),expected=version(expectedVersion);
 return s.withClientAccess(actor,client,owner=>{
  const p=s.get(owner,project);
  if(!p||p.clientId!==client)throw new Error('NOT_FOUND');
  if(p.version!==expected)throw new Error('CONFLICT');
  // Validate old stored data as well: only embedded raster images, escaped text and known layers.
  const draft=validateDraft(p),rendered=figmaExport(draft);
  if(rendered.cards.some(c=>c.overflow))throw new Error('EXPORT_OVERFLOW');
  const entries=[...rendered.cards.map(c=>({name:'cards/'+c.name,bytes:enc.encode(c.svg)})),
   {name:'frames.svg',bytes:enc.encode(rendered.frames)},
   {name:'caption.txt',bytes:enc.encode(draft.caption)}];
  if(entries.reduce((n,e)=>n+e.bytes.byteLength,0)>20_000_000)throw new Error('EXPORT_TOO_LARGE');
  const manifest={format:'cora-saved-svg-export-v1',clientId:client,projectId:project,projectVersion:p.version,
   width:1080,height:rendered.height,cardCount:rendered.cards.length,
   files:entries.map(e=>({name:e.name,bytes:e.bytes.byteLength,sha256:sha(e.bytes)})),
   policy:{publishing:false,approvalCopied:false,hosted:false,pngVerified:false,videoVerified:false},
   fontPolicy:'text elements use installed fonts; replacement fonts may change appearance'};
  entries.push({name:'manifest.json',bytes:enc.encode(JSON.stringify(manifest,null,2))},
   {name:'README.txt',bytes:enc.encode('Cora 저장 버전의 SVG 카드·캡션\n\nmanifest.json의 프로젝트 ID·버전과 파일 바이트·SHA256을 확인하세요.\n현재 저장 버전을 서버에서 읽어 생성한 파일입니다. 내보내기는 저장·검토·게시 승인이 아닙니다.\nSVG 글자는 text로 유지하며 설치된 글꼴에 따라 모양이 달라질 수 있습니다. 사진·로고는 데이터로 포함됩니다.\n브랜드 원문 자료 필드·프로젝트 JSON·이메일·자격증명은 추가로 포함하지 않습니다. 카드 문안과 사진에는 선택한 자료가 담길 수 있습니다.\nPNG·MP4 파일과 유비 모듈의 실제 렌더 통합은 이 계약에 포함되지 않습니다.\n')});
  return {bytes:zip(entries),manifest,filename:`cora-${project}-v${expected}-svg.zip`};
 });
}
