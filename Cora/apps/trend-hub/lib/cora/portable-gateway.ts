/** Portable llmgw adapter for an explicitly selected collaborator review session.
 * Same private key location, fixed verified test model, no fallback or retries.
 * The instructor's Python llmgw path remains the default gateway.
 */
import {createHash,createHmac} from 'node:crypto';
import {mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {GenerationResponseError} from './generation-receipt';
export const reviewModel='deepseek-flash';
const receipt={provider:'deepseek',model:reviewModel,cost:null};
const MAX=200000;
export async function portableGeneration(userId:string,prompt:string,format:'text'|'json',system:string,options:{fetch?:typeof fetch;key?:string;cacheDir?:string}={}){
 const key=options.key??process.env.DEEPSEEK_API_KEY;
 if(!key||key.length>512||/[\s"'`$\\]/.test(key))throw new Error('개인 AI 키 설정이 필요합니다. npm run review:setup-ai 안내를 따르세요.');
 const payload={model:reviewModel,messages:[{role:'system',content:system},{role:'user',content:prompt}],temperature:0,max_tokens:6000,thinking:{type:'disabled'},...(format==='json'?{response_format:{type:'json_object'}}:{})};
 const namespace=createHmac('sha256',key).update(userId).digest('hex');
 const cache=path.join(options.cacheDir??path.join(process.env.CORA_DATA_DIR??path.join(process.cwd(),'data','cora-review'),'llmgw-cache'),namespace,createHash('sha256').update(JSON.stringify(payload)).digest('hex')+'.json');
 const validate=(value:unknown)=>{
  if(typeof value!=='string'||!value.trim()||value.length>MAX)throw new GenerationResponseError(receipt);
  if(format==='json'){try{JSON.parse(value);}catch{throw new GenerationResponseError(receipt);}}
  return {text:value,...receipt};
 };
 try{if((await stat(cache)).size<=MAX){const cached=JSON.parse(await readFile(cache,'utf8'));return validate(cached.text);}}catch{/* Invalid/missing local cache is not a provider response. */}
 let response:Response;
 try{response=await(options.fetch??fetch)('https://api.deepseek.com/chat/completions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(payload),signal:AbortSignal.timeout(150000),redirect:'error'});}
 catch{throw new Error('AI 연결에 실패했거나 시간이 초과됐습니다. 자동 재시도하지 않았습니다.');}
 if(!response.ok){await response.body?.cancel();throw new Error('AI 요청이 거절됐습니다. 개인 키·잔액·사용 한도를 확인해 주세요. 자동 재시도하지 않았습니다.');}
 const reader=response.body?.getReader();if(!reader)throw new GenerationResponseError(receipt);
 let raw='',bytes=0;const decoder=new TextDecoder();
 try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>MAX){await reader.cancel();throw new GenerationResponseError(receipt);}raw+=decoder.decode(part.value,{stream:true});}raw+=decoder.decode();}
 catch{throw new GenerationResponseError(receipt);}
 let result;try{const data=JSON.parse(raw);if(data.model!==reviewModel||data.choices?.[0]?.finish_reason!=='stop')throw new Error();result=validate(data.choices[0].message?.content);}catch{throw new GenerationResponseError(receipt);}
 try{await mkdir(path.dirname(cache),{recursive:true,mode:0o700});await writeFile(cache,JSON.stringify(result),{mode:0o600});}catch{/* A local cache failure does not cause another paid request. */}
 return result;
}
