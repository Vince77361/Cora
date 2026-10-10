import {createHash,randomUUID} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import type {CoraStore} from './store';
import {schemaStep} from './schema';
import {validateDraft,type Draft} from './model';
import type {ProductionPacket} from './production-request-model';

/** Receipt of editable card content, never proof of rendered files, approval or publication. */
export interface ProductionResult {
 id:string;requestId:string;requestVersion:number;leaseId:string;leaseVersion:number;
 actorId:string;createdAt:string;format:'cora-editor-cards-v1';
 projects:{id:string;version:number}[];
}
type Row={id:string;request_id:string;request_version:number;lease_id:string;lease_version:number;actor_id:string;created:string;projects:string;digest:string};
const receipt=(r:Row):ProductionResult=>({id:r.id,requestId:r.request_id,requestVersion:r.request_version,leaseId:r.lease_id,leaseVersion:r.lease_version,actorId:r.actor_id,createdAt:r.created,format:'cora-editor-cards-v1',projects:JSON.parse(r.projects)});
export class ProductionResults {
 constructor(private db:DatabaseSync){}
 exists(){return !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='production_results'").get();}
 ensure(){schemaStep(this.db,'production-results-v1',()=>this.db.exec(`
  CREATE TABLE IF NOT EXISTS production_results(
   request_id TEXT PRIMARY KEY REFERENCES production_requests(id) ON DELETE CASCADE,
   user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
   id TEXT NOT NULL UNIQUE,request_version INTEGER NOT NULL,lease_id TEXT NOT NULL,
   lease_version INTEGER NOT NULL,actor_id TEXT NOT NULL REFERENCES users(id),
   created TEXT NOT NULL,projects TEXT NOT NULL,digest TEXT NOT NULL);
 `));}
 row(owner:string,client:string,requestId:string){return this.exists()?this.db.prepare('SELECT * FROM production_results WHERE user_id=? AND client_id=? AND request_id=?').get(owner,client,requestId) as Row|undefined:undefined;}
 get(owner:string,client:string,requestId:string){const r=this.row(owner,client,requestId);return r?receipt(r):null;}
 save(owner:string,client:string,r:ProductionResult,digest:string){
  this.db.prepare('INSERT INTO production_results VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(r.requestId,owner,client,r.id,r.requestVersion,r.leaseId,r.leaseVersion,r.actorId,r.createdAt,JSON.stringify(r.projects),digest);
  return this.get(owner,client,r.requestId)!;
 }
}
export const productionResultsModule=(s:CoraStore)=>s.module('production-results',db=>new ProductionResults(db));
export const resultDigest=(drafts:Draft[])=>createHash('sha256').update(JSON.stringify(drafts)).digest('hex');
export const newResultId=()=>randomUUID();
/** Only content/design comes from the editor. Scope, source, brand and workflow status come from the frozen packet. */
export function productionCardDrafts(packet:ProductionPacket,value:unknown):Draft[]{
 if(packet.campaign.plan.format!=='carousel')throw new Error('영상 제작 결과는 아직 이 저장 계약에서 지원하지 않습니다.');
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('카드 결과 계약을 확인해 주세요.');
 const v=value as Record<string,unknown>;
 if(v.format!=='cora-editor-cards-v1'||!Array.isArray(v.cards)||v.cards.length!==packet.campaign.plan.count)throw new Error('선택 기획과 결과 형식·묶음 수량이 다릅니다.');
 if(Object.keys(v).some(k=>!['format','cards'].includes(k)))throw new Error('카드 결과에는 형식과 카드 묶음만 넣어 주세요.');
 const r=packet.brandRules,material=packet.brief.knowledge.map(k=>k.title+'\n'+k.text).join('\n\n');
 return v.cards.map(raw=>{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('카드 묶음을 확인해 주세요.');
  const c=raw as Record<string,unknown>;
  if(Object.keys(c).some(k=>!['slides','caption','design'].includes(k)))throw new Error('카드 결과에는 카드·캡션·디자인만 넣어 주세요.');
  if(!Array.isArray(c.slides)||c.slides.length!==packet.campaign.plan.slideCount)throw new Error('선택 기획과 카드 장수가 다릅니다.');
  return validateDraft({clientId:packet.clientId,brandRules:r,
   brief:{brand:r.name,audience:r.audience,goal:r.goal,accent:r.accent,material,sourceUrl:packet.brief.knowledge.find(k=>k.url)?.url??''},
   idea:packet.campaign.plan.title,slides:c.slides,caption:c.caption,design:c.design,
   origin:'source-outline',postedUrl:'',workStatus:'draft',reviewNotes:'제작 모듈이 제출한 편집 초안. 렌더링 파일·사실 확인·품질 검수·게시 승인 완료가 아닙니다.'});
 });
}
