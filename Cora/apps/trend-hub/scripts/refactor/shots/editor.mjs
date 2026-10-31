// 카드뉴스 편집 화면 캡처: 예시 자료 → 소재 방향 → 첫 방향으로 만들기(AI 없이).
import { mkdirSync } from 'node:fs';
import { session, browser } from './cdp.mjs';
import { readFileSync } from 'node:fs';
const AUDIT = readFileSync(new URL('./audit.js', import.meta.url), 'utf8');
const SECT = readFileSync(new URL('./sections.js', import.meta.url), 'utf8');
const [origin, OUT, port] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const click = t =>
  `const b=[...document.querySelectorAll('button,a')].find(b=>b.textContent.trim().includes(${JSON.stringify(t)})&&b.getBoundingClientRect().width>0);if(!b)return 'missing: '+${JSON.stringify(t)};b.click();return 'ok';`;
const tiny = `const out={};for(const e of document.querySelectorAll('body *')){const t=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join('');if(!t)continue;const r=e.getBoundingClientRect();if(!r.width||!r.height)continue;const f=parseFloat(getComputedStyle(e).fontSize);if(f<12){const k=f+'px '+e.tagName+'.'+String(e.className).replace(/__[A-Za-z0-9_-]+/g,'').slice(0,30);out[k]=(out[k]||'')+(out[k]?' | ':'')+t.slice(0,20);}}return {tiny:out,overflow:document.documentElement.scrollWidth>innerWidth+1?document.documentElement.scrollWidth:0};`;
const token = await session(origin, `${OUT}/../cred-${new URL(origin).port}.json`);
const b = await browser(Number(port));
const full = async (name, w) => {
  const H = await b.eval('return Math.min(document.documentElement.scrollHeight,6000)');
  await b.shot(`${OUT}/${name}.png`, { x: 0, y: 0, width: w, height: H });
};
try {
  await b.cookie(origin, token);
  for (const [w, h, m, tag] of [
    [1280, 900, false, 'd'],
    [390, 844, true, 'm'],
  ]) {
    await b.size(w, h, m);
    await b.go(origin + '/studio', 7000);
    console.log(tag, 'start', await b.eval(click('이 브랜드 콘텐츠 만들기')));
    await sleep(1500);
    console.log(tag, 'sample', await b.eval(click('예시로 먼저')));
    await sleep(2500);
    await full(`brief-${tag}`, w);
    console.log(tag, 'brief', JSON.stringify(await b.eval(tiny)));
    console.log(tag, 'ideas', await b.eval(click('소재 방향 살펴보기')));
    await sleep(3000);
    await full(`ideas-${tag}`, w);
    console.log(tag, 'make', await b.eval(click('이 방향으로')));
    await sleep(4000);
    await full(`edit-${tag}`, w);
    console.log(tag, 'edit', JSON.stringify(await b.eval(tiny)));
    if (tag === 'd') {
      console.log('SECT', JSON.stringify(await b.eval(SECT)));
    }
  }
} finally {
  b.close();
}
