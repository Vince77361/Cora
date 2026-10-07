/** Links never grant access: every destination still authorizes the account and client. */
const uuid=(s:string)=>/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(s);
export const entryViews=['clients','ads','performance','connections','reviews','publications','library','settings','weekly','workbench','assets','team'] as const;
export type EntryView=typeof entryViews[number];
export function studioLink({clientId,projectId,view}:{clientId?:string;projectId?:string;view?:string}){
 const q=new URLSearchParams();if(clientId&&uuid(clientId))q.set('clientId',clientId);if(projectId&&uuid(projectId))q.set('projectId',projectId);else if(view&&entryViews.includes(view as EntryView))q.set('view',view);return '/studio'+(q.size?'?'+q.toString():'');
}
export function studioEntry(query:string){
 const q=new URLSearchParams(query),clientId=q.get('clientId')??'',projectId=q.get('projectId')??'',view=q.get('view')??'clients';
 if((clientId&&!uuid(clientId))||(projectId&&!uuid(projectId)))throw new Error('작업 링크의 고객사·콘텐츠 ID를 확인해 주세요.');
 if(q.has('view')&&!entryViews.includes(view as EntryView))throw new Error('자동 준비에서 지원하지 않는 작업 화면입니다.');
 return {clientId,projectId,view:view as EntryView,hasEntry:q.has('clientId')||q.has('projectId')||q.has('view')};
}
