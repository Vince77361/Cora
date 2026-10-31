// 주요 화면 전체 캡처(데스크톱 1280 + 휴대폰 390). 사용: node pages.mjs <origin> <out> <port> [로그아웃 화면도]
import { mkdirSync } from 'node:fs';
import { session, browser } from './cdp.mjs';
const [origin, OUT, port] = process.argv.slice(2);
mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const PAGES = [
  ['home', '/workspace?tab=overview'],
  ['plan', '/workspace?tab=campaign'],
  ['brand', '/workspace?tab=knowledge'],
  ['make', '/prepare'],
  ['studio', '/studio'],
  ['library', '/studio?view=library'],
  ['settings', '/studio?view=settings'],
  ['video', '/video'],
  ['autopost', '/results/autopost'],
  ['tracking', '/results/tracking'],
  ['help', '/help'],
  ['terms', '/terms'],
];
const token = await session(origin, `${OUT}/../cred-${new URL(origin).port}.json`);
const b = await browser(Number(port));
try {
  // 로그아웃 상태(로그인 화면)
  for (const [w, h, m, tag] of [
    [1280, 900, false, 'd'],
    [390, 844, true, 'm'],
  ]) {
    await b.size(w, h, m);
    await b.go(origin + '/', 6000);
    const H = await b.eval('return Math.min(document.documentElement.scrollHeight,6000)');
    await b.shot(`${OUT}/login-${tag}.png`, { x: 0, y: 0, width: w, height: H });
  }
  await b.cookie(origin, token);
  for (const [name, path] of PAGES)
    for (const [w, h, m, tag] of [
      [1280, 900, false, 'd'],
      [390, 844, true, 'm'],
    ]) {
      await b.size(w, h, m);
      await b.go(origin + path, 7000);
      const H = await b.eval('return Math.min(document.documentElement.scrollHeight,7000)');
      await b.shot(`${OUT}/${name}-${tag}.png`, { x: 0, y: 0, width: w, height: H });
      const over = await b.eval(
        'return document.documentElement.scrollWidth>innerWidth+1?document.documentElement.scrollWidth:0'
      );
      console.log(name, tag, H, over ? 'OVERFLOW ' + over : '');
    }
} finally {
  b.close();
}
