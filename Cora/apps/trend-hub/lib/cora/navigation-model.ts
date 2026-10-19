export const coraSections = [
 {id:'home',label:'홈',path:'/workspace',params:{tab:'overview'}},
 {id:'plan',label:'기획',path:'/workspace',params:{tab:'campaign'}},
 {id:'content',label:'만들기',path:'/prepare',params:{}},
 {id:'results',label:'결과',path:'/studio',params:{view:'library'}},
 {id:'brand',label:'브랜드·계정',path:'/workspace',params:{tab:'knowledge'}},
 {id:'settings',label:'설정',path:'/studio',params:{view:'settings'}},
 {id:'help',label:'도움말',path:'/help',params:{}},
] as const;
export type CoraSection=typeof coraSections[number]['id'];
/** Carry only the customer context. Request/project/actor/credentials never enter a menu link.
 * Even an invalid explicit customer remains explicit, so destination authorization cannot
 * silently fall back to a different customer's work. */
export function coraSectionLink(section:CoraSection,query:string,selectedClient?:string|null){
 const target=coraSections.find(s=>s.id===section)!;
 const params=new URLSearchParams(target.params),source=new URLSearchParams(query);
 if(selectedClient!==undefined&&selectedClient!==null){if(selectedClient)params.set('clientId',selectedClient);else if(selectedClient==='')params.set('newClient','1');}
 else if(source.has('clientId'))params.set('clientId',source.get('clientId')!);
 else if(source.get('newClient')==='1')params.set('newClient','1');
 return target.path+(params.size?'?'+params.toString():'');
}
export function coraSectionFor(path:string,query:string):CoraSection{
 const q=new URLSearchParams(query);
 if(path==='/help')return 'help';
 if(path==='/prepare'||path.startsWith('/video'))return 'content';
 if(path==='/workspace')return q.get('tab')==='overview'||!q.get('tab')?'home':q.get('tab')==='reports'?'results':q.get('tab')==='executions'?'settings':['knowledge','account'].includes(q.get('tab')!)?'brand':'plan';
 if(path.startsWith('/studio'))return ['library','performance','publications'].includes(q.get('view')??'')?'results':['settings','team','billing'].includes(q.get('view')??'')?'settings':['clients','connections','assets'].includes(q.get('view')??'clients')?'brand':'content';
 return 'home';
}
