// 시험 계정에 예시 브랜드 하나 등록(로컬 전용).
import { session, browser } from './cdp.mjs';
const [origin, port] = process.argv.slice(2);
const token = await session(origin, `${process.cwd()}/cred-${new URL(origin).port}.json`);
const b = await browser(Number(port));
try {
  await b.cookie(origin, token);
  await b.size(1280, 900, false);
  await b.go(origin + '/workspace', 5000);
  console.log(
    await b.eval(
      `return fetch('/api/cora/clients').then(r=>r.json()).then(async v=>{const list=v.clients||v;if(Array.isArray(list)&&list.length)return 'have '+list.length;const r=await fetch('/api/cora/clients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'모퉁이 책방',audience:'동네에서 책 모임을 찾는 20~30대',goal:'목요일 독서 모임 참여 늘리기',voice:'다정하고 짧게',visualRules:'사진 위주, 글은 짧게',pillars:'책 추천, 모임 후기, 신간 소개',avoid:'과장 광고',accent:'#205b4a'})});return r.status+' '+(await r.text()).slice(0,120);})`
    )
  );
} finally {
  b.close();
}
