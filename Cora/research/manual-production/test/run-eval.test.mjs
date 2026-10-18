import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { capture } from '../lib/chrome.mjs';
import { evaluate } from '../eval/run.mjs';

const cardHtml = (head, body, extra = '') => `<!doctype html><meta charset="utf-8"><body style="margin:0;width:1080px;height:1350px;background:#fff;color:#1d1d1f;font-family:'Apple SD Gothic Neo'"><div style="padding:160px 96px"><h1 style="font-size:72px;margin:0 0 40px">${head}</h1><p style="font-size:44px;line-height:1.6;margin:0">${body}</p></div>${extra}</body>`;

async function makeSet(name, cards) {
  const dir = await mkdtemp(path.join(tmpdir(), `mp-eval-${name}-`));
  await mkdir(path.join(dir, 'cards'));
  const entries = [];
  for (const [i, c] of cards.entries()) {
    const html = path.join(dir, `c${i}.html`), file = `cards/${String(i + 1).padStart(2, '0')}.png`;
    await writeFile(html, cardHtml(c.head, c.body, c.extra));
    await capture(html, path.join(dir, file), { width: 1080, height: 1350 });
    entries.push({ file, text: `${c.head} ${c.body}` });
  }
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ brand: 'math', format: 'card', route: 'claude', version: 1, cards: entries, caption: '12월 19일까지 네이버 예약으로 상담을 신청하세요.', video: null, minutes: 1, humanInterventions: 0, costKRW: 0, tools: [], changes: 'fixture' }));
  return dir;
}
const good = [
  { head: '겨울방학 연산 특강', body: '하루 10분 연산 루틴으로 겨울을 보내요' },
  { head: '언제 하나요', body: '12월 29일부터 1월 23일까지 4주입니다' },
  { head: '수업 시간', body: '주 3회 월·수·금 오후 2시부터 50분' },
  { head: '누가 듣나요', body: '초등 3~5학년, 반당 최대 8명' },
  { head: '수강료', body: '4주 240,000원, 교재비 포함' },
  { head: '상담 신청', body: '12월 19일까지 네이버 예약으로 받습니다' },
];

test('평가기 자체 시험: 정상 세트 합격', { timeout: 300000 }, async () => {
  const dir = await makeSet('good', good);
  const r = await evaluate(dir);
  assert.equal(r.pass12, true, JSON.stringify([r.layer1.failures, r.layer2.failures]));
  assert.ok(JSON.parse(await readFile(path.join(dir, 'eval.json'), 'utf8')).pass12);
});

test('평가기 자체 시험: 결함 세트 불합격', { timeout: 300000 }, async () => {
  const bad = structuredClone(good);
  bad[4].body = '4주 250,000원, 교재비 포함';                         // 틀린 사실
  bad[2].body += ' 핸드드립 클래스도 함께';                            // 다른 브랜드 용어
  bad[3].extra = '<div style="position:absolute;left:-40px;top:1200px;font-size:60px">잘린 글자 예시입니다</div>'; // 가장자리 잘림
  const r = await evaluate(await makeSet('bad', bad));
  assert.equal(r.pass12, false);
  const checks = new Set([...r.layer1.failures, ...r.layer2.failures].map(f => f.check));
  for (const c of ['facts', 'brandMix', 'clipped']) assert.ok(checks.has(c), c);
});
