'use client';
import {usePathname} from 'next/navigation';
import {useEffect,useState} from 'react';
import {coraSections,coraSectionFor,coraSectionLink} from '@/lib/cora/navigation-model';
import {CoraNavigationContext,type NavigationScope} from './navigation-context';
export function LegacyShell({children,legacy}:{children:React.ReactNode;legacy:React.ReactNode}){
 const path=usePathname(),[scope,setScope]=useState<NavigationScope|null>(null),[query,setQuery]=useState('');
 useEffect(()=>{setQuery(window.location.search);},[path]);
 const cora=path==='/workspace'||path==='/prepare'||path==='/help'||path?.startsWith('/studio');
 if(!cora)return <>{legacy}</>;
 const section=scope?.section??coraSectionFor(path,query);
 const link=(id:typeof coraSections[number]['id'])=>coraSectionLink(id,query,scope?.clientId);
 const item=(s:typeof coraSections[number])=><a key={s.id} href={link(s.id)} aria-current={section===s.id?'page':undefined} aria-disabled={scope?.blocked||undefined} onClick={e=>{if(scope?.blocked)e.preventDefault();}}>{s.label}</a>;
 return <CoraNavigationContext.Provider value={setScope}><header className="cora-navigation"><style>{`
 .cora-navigation{background:#fff;border-bottom:1px solid #dce6df;color:#173d31;padding:18px 28px}.cora-navigation .identity{display:flex;align-items:center;gap:16px;justify-content:space-between;margin-bottom:14px}.cora-navigation .wordmark{font-size:25px;font-weight:800;letter-spacing:-1px}.cora-navigation .context{font-size:13px;color:#53695c;overflow-wrap:anywhere}.cora-navigation nav{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.cora-navigation nav>a,.cora-navigation details a{display:inline-block;padding:9px 12px;border-radius:8px;font-size:14px}.cora-navigation a[aria-current=page]{background:#e5efe7;font-weight:700;color:#164c38}.cora-navigation a[aria-disabled=true]{opacity:.5;cursor:wait}.cora-navigation summary{cursor:pointer;padding:9px 12px;font-size:13px;color:#53695c}.cora-navigation details{position:relative}.cora-navigation .support{position:absolute;right:0;top:100%;z-index:50;display:grid;min-width:230px;background:#fff;box-shadow:0 8px 28px #16382f18;border:1px solid #dce6df;border-radius:10px;padding:8px}.cora-navigation a:focus-visible,.cora-navigation summary:focus-visible{outline:2px solid #4c8669;outline-offset:2px}@media(max-width:600px){.cora-navigation{padding:14px 16px}.cora-navigation .identity{align-items:start;gap:10px}.cora-navigation nav>a{font-size:13px;padding:8px}.cora-navigation .support{right:auto;left:0}}
 `}</style><div className="identity"><span className="wordmark">Cora.</span><span className="context" aria-label="현재 브랜드">{scope?.name||(!scope?.clientId?'브랜드를 선택하고 작업을 이어가세요.':'브랜드 확인 중')}</span></div><nav aria-label="Cora 전체 작업">{coraSections.slice(0,4).map(item)}<details><summary>브랜드·설정·도움말</summary><div className="support">{coraSections.slice(4).map(item)}</div></details></nav></header>{children}</CoraNavigationContext.Provider>;
}
