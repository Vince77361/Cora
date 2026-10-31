// 선택자에 걸리는 CSS 규칙과 계산된 값을 보여 준다: node rules.mjs <origin> <port> <path> <selector> <속성>
import { session, browser } from './cdp.mjs';
const [origin, port, path, sel, prop] = process.argv.slice(2);
const token = await session(origin, '/tmp/cred-3511.json');
const b = await browser(Number(port));
try {
  await b.cookie(origin, token);
  await b.size(1280, 900);
  await b.go(origin + path, 6000);
  console.log(
    JSON.stringify(
      await b.eval(`const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return 'no element';
const out=[]; const walk=(rule,sheet)=>{ if(rule.cssRules && rule.type!==1){ for(const c of rule.cssRules) walk(c,sheet); return;} if(rule.selectorText && el.matches(rule.selectorText) && rule.style.getPropertyValue(${JSON.stringify(prop)})) out.push(rule.selectorText+' => '+rule.style.getPropertyValue(${JSON.stringify(prop)})+' @'+(sheet.href||'inline').split('/').pop());};
for(const sh of document.styleSheets){ try{ for(const r of sh.cssRules) walk(r,sh);}catch(e){} }
return {computed:getComputedStyle(el).getPropertyValue(${JSON.stringify(prop)}), rules:out};`),
      null,
      1
    )
  );
} finally {
  b.close();
}
