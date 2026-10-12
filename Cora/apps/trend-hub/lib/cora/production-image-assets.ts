import {createHash} from 'node:crypto';
import type {CoraStore} from './store';
import {validateDraft} from './model';
import {zip} from './export';
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const enc=new TextEncoder();
const identifier=(v:unknown)=>{if(typeof v!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(v))throw new Error('INVALID_EXPORT');return v;};
function imageBytes(src:string){
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
 if(!match)throw new Error('EXPORT_IMAGE_INVALID');
 const bytes=Buffer.from(match[2],'base64');if(!bytes.length||bytes.toString('base64')!==match[2])throw new Error('EXPORT_IMAGE_INVALID');
 const mime=match[1],valid=mime==='png'?bytes.length>=24&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.subarray(12,16).toString()==='IHDR':mime==='jpeg'?bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[bytes.length-2]===255&&bytes[bytes.length-1]===217:bytes.length>=12&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP'&&bytes.readUInt32LE(4)+8===bytes.length;
 if(!valid)throw new Error('EXPORT_IMAGE_INVALID');
 return {bytes,mime:'image/'+mime,ext:mime==='jpeg'?'jpg':mime};
}
/** Saved embedded bytes only. This does not recover the original uploaded file or fetch external assets. */
export function productionImageAssets(s:CoraStore,actor:string,clientId:unknown,projectId:unknown,expectedVersion:unknown,pack=false){
 const client=identifier(clientId),project=identifier(projectId);
 if(!Number.isSafeInteger(expectedVersion)||Number(expectedVersion)<1)throw new Error('INVALID_EXPORT');
 const expected=Number(expectedVersion);
 return s.withClientAccess(actor,client,owner=>{
  const p=s.get(owner,project);if(!p||p.clientId!==client)throw new Error('NOT_FOUND');if(p.version!==expected)throw new Error('CONFLICT');
  const draft=validateDraft(p),assets:{name:string;mime:string;bytes:number;sha256:string;references:{slideId:string;slideIndex:number;slot:'photo'|'image'|'logo';layerId?:string;hidden:boolean}[]}[]=[],entries:{name:string;bytes:Uint8Array}[]=[],known=new Map<string,number>();
  function add(src:string,ref:typeof assets[number]['references'][number]){
   const image=imageBytes(src),hash=sha(image.bytes),key=image.mime+':'+hash,prior=known.get(key);
   if(prior!==undefined){assets[prior].references.push(ref);return;}
   if(assets.length>=200||entries.reduce((n,e)=>n+e.bytes.length,0)+image.bytes.length>20_000_000)throw new Error('EXPORT_TOO_LARGE');
   const name='images/image-'+String(assets.length+1).padStart(3,'0')+'.'+image.ext;known.set(key,assets.length);
   assets.push({name,mime:image.mime,bytes:image.bytes.length,sha256:hash,references:[ref]});entries.push({name,bytes:image.bytes});
  }
  draft.slides.forEach((slide,i)=>{
   if(slide.image)add(slide.image,{slideId:slide.id,slideIndex:i+1,slot:'photo',hidden:false});
   for(const layer of slide.layers??[])if((layer.type==='image'||layer.type==='logo')&&layer.src)add(layer.src,{slideId:slide.id,slideIndex:i+1,slot:layer.type,layerId:layer.id,hidden:layer.hidden===true});
  });
  const data={format:'cora-saved-image-assets-v1' as const,clientId:client,projectId:project,projectVersion:expected,assets,
   policy:{originalUploadRecovered:false,rendered:false,publishing:false,hosted:false,includesHiddenLayers:true,imageDecodeQualityVerified:false}};
  const snapshotHash=sha(enc.encode(JSON.stringify(data))),source={...data,snapshotHash};
  if(!pack)return {source};
  if(!assets.length)throw new Error('EXPORT_IMAGES_EMPTY');
  entries.push({name:'manifest.json',bytes:enc.encode(JSON.stringify(source,null,2))},{name:'README.txt',bytes:enc.encode('현재 저장 버전 안에 포함된 사진·이미지·로고의 바이트입니다. 업로드 이전 원본 파일을 복구한 것이 아닙니다.\n같은 바이트는 한 파일과 여러 참조로 기록하며 숨긴 레이어도 포함됩니다. 외부 주소를 가져오거나 이미지 변환을 하지 않습니다.\n이미지 헤더·바이트 hash 검사는 전체 디코딩·사진 품질·저작권·게시 승인이 아닙니다. 문안·자료 원문·이메일·프로젝트 JSON은 추가하지 않습니다.\n이미 받은 파일은 권한 철회로 회수되지 않습니다. 전달 직전 현재 버전/hash/로그인 범위를 다시 확인하세요.\n')});
  const bytes=zip(entries);if(bytes.length>20_000_000)throw new Error('EXPORT_TOO_LARGE');
  return {source,bytes,filename:`cora-${project}-v${expected}-images.zip`};
 });
}
