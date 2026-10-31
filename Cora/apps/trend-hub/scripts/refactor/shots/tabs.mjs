// 편집 화면 사이드바 탭마다 화면 캡처(편집기 위치로 스크롤).
import { mkdirSync } from 'node:fs';
import { session, browser } from './cdp.mjs';
const [origin, OUT, port, W = '1280', H = '900'] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const click = t =>
  `const b=[...document.querySelectorAll('button,a,[role=tab]')].find(b=>b.textContent.trim().includes(${JSON.stringify(t)})&&b.getBoundingClientRect().width>0);if(!b)return 'missing: '+${JSON.stringify(t)};b.click();return 'ok';`;
const token = await session(origin, `${OUT}/../cred-${new URL(origin).port}.json`);
const b = await browser(Number(port));
try {
  await b.cookie(origin, token);
  const w = Number(W),
    h = Number(H),
    m = w < 600;
  await b.size(w, h, m);
  await b.go(origin + '/studio', 7000);
  await b.eval(click('예시 자료로 먼저 해보기'));
  await sleep(2000);
  await b.eval(click('소재 방향 살펴보기'));
  await sleep(2500);
  await b.eval(click('이 방향으로'));
  await sleep(3500);
  for (const t of ['문구·사진', '디자인', '영상', '게시', '검토']) {
    const r = await b.eval(
      `const t=[...document.querySelectorAll('[role=tab]')].find(x=>x.textContent.trim()===${JSON.stringify(t)});if(!t)return 'missing';t.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,button:0}));t.click();const side=t.closest('[class*=side]');${m ? 'side.scrollIntoView();' : "window.scrollTo(0,document.querySelector('[class*=workbench]').getBoundingClientRect().top+scrollY-112);"}const p=document.querySelector('[role=tabpanel][data-state=active]');return {pane:p?.scrollHeight,text:(p?.innerText||'').slice(0,120).replace(/\\n/g,' / ')};`
    );
    console.log(t, JSON.stringify(r));
    await sleep(600);
    const H2 = m ? await b.eval('return Math.min(document.documentElement.scrollHeight,5000)') : h;
    await b.shot(
      `${OUT}/tab-${t.replace('·', '')}-${w}.png`,
      m
        ? {
            x: 0,
            y: await b.eval(
              "return Math.round(document.querySelector('[class*=studio_side]').getBoundingClientRect().top+scrollY)"
            ),
            width: w,
            height: Math.min(
              2400,
              await b.eval(
                "return Math.round(document.querySelector('[class*=studio_side]').getBoundingClientRect().height)"
              )
            ),
          }
        : { x: 0, y: await b.eval('return scrollY'), width: w, height: h }
    );
  }
} finally {
  b.close();
}
