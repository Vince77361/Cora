import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadBriefs } from '../lib/brief.mjs';
import { validateManifest, FORMATS } from '../lib/manifest.mjs';
import { layer1 } from '../eval/layer1.mjs';
import { layer2Text, layer2Contrast } from '../eval/layer2.mjs';
import { contrastOf } from '../lib/pixels.mjs';
import { capture } from '../lib/chrome.mjs';
import { ocr } from '../lib/ocr.mjs';

const briefs = await loadBriefs();
const others = id => Object.values(briefs).filter(b => b.id !== id);
const cardProbe = n => ({ cards: Array.from({ length: n }, () => ({ width: 1080, height: 1350 })) });
const card = (texts) => ({ brand: 'math', format: 'card', route: 'claude', version: 1, cards: texts.map((t, i) => ({ file: `cards/${i + 1}.png`, text: t })), caption: '캡션', video: null, minutes: 1, humanInterventions: 0, costKRW: 0, tools: [], changes: 'v1' });

test('manifest 검증', () => {
  assert.deepEqual(validateManifest(card(['a'])), []);
  assert.ok(validateManifest({ format: 'x' }).length > 0);
});

test('1층: 정상 카드는 합격', () => {
  const r = layer1({ manifest: card(['겨울방학 연산 특강', '수강료 24만 원']), brief: briefs.math, others: others('math'), texts: ['1/6 겨울방학 연산 특강 수강료 24만 원 · 12월 19일까지 상담'], probe: cardProbe(6) });
  assert.equal(r.pass, true, JSON.stringify(r.failures));
});

test('1층: 틀린 사실, 다른 브랜드 용어, 피할 표현, 장수 위반을 각각 잡는다', () => {
  const r = layer1({ manifest: card(['x']), brief: briefs.math, others: others('math'), texts: ['수강료 250,000원 성적 보장 핸드드립 클래스'], probe: cardProbe(5) });
  const checks = r.failures.map(f => f.check).sort();
  assert.deepEqual(checks, ['avoid', 'brandMix', 'facts', 'spec']);
});

test('1층: 낭독 문장에 숫자가 남으면 불합격', () => {
  const m = { ...card([]), format: 'short', video: { file: 'video.mp4', sentences: [{ display: '12월 29일 시작', narration: '12월 29일 시작', heading: '', start: 0, end: 2 }] } };
  const r = layer1({ manifest: m, brief: briefs.math, others: others('math'), texts: ['12월 29일 시작'], probe: { width: 1080, height: 1920, fps: 30, duration: 20, hasAudio: true } });
  assert.ok(r.failures.some(f => f.check === 'narrationDigits'));
});

test('1층: 영상 규격 위반', () => {
  const m = { ...card([]), format: 'short', video: { file: 'video.mp4', sentences: [] } };
  const r = layer1({ manifest: m, brief: briefs.math, others: others('math'), texts: [], probe: { width: 1080, height: 1920, fps: 25, duration: 60, hasAudio: false } });
  assert.ok(r.failures.filter(f => f.check === 'spec').length >= 3);
});

test('2층: 일치율·가장자리·안전 영역', () => {
  const ok = layer2Text({ format: 'card', expected: ['겨울방학 연산 특강'], boxesList: [[{ text: '겨울방학 연산 특강', x: 0.1, y: 0.1, w: 0.5, h: 0.05 }]], threshold: 0.9 });
  assert.deepEqual(ok.failures, []);
  const broken = layer2Text({ format: 'card', expected: ['겨울방학 연산 특강'], boxesList: [[{ text: '겨울 특', x: 0.0, y: 0.1, w: 0.5, h: 0.05 }]], threshold: 0.9 });
  assert.deepEqual(broken.failures.map(f => f.check).sort(), ['clipped', 'glyph']);
  const unsafe = layer2Text({ format: 'short', expected: [null], boxesList: [[{ text: '자막', x: 0.2, y: 0.85, w: 0.5, h: 0.04 }]], threshold: 0.85 });
  assert.deepEqual(unsafe.failures.map(f => f.check), ['safeZone', 'glyphUnmeasured']);
});

test('대비 계산', () => {
  const black = 0, white = 1;
  const lum = [...Array(70).fill(white), ...Array(30).fill(black)];
  assert.ok(Math.abs(contrastOf(lum) - 21) < 0.01);
  assert.ok(contrastOf(Array(100).fill(0.5)) < 1.01);
  // 글자가 상자의 절반을 차지해 중앙값이 글자 테두리(중간색)에 걸려도 배경·글자 양 끝으로 잰다(실제 숏폼 '법' 상자).
  const half = [...Array(40).fill(0.10), ...Array(20).fill(0.425), ...Array(40).fill(1.0)];
  assert.ok(contrastOf(half) > 6.5, String(contrastOf(half)));
});

test('2층 대비: 연한 글자는 불합격, 진한 글자는 합격', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ct-'));
  const mk = async (name, color) => {
    const html = path.join(dir, `${name}.html`), png = path.join(dir, `${name}.png`);
    await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff;font-family:'Apple SD Gothic Neo'"><p style="margin:400px 96px;font-size:40px;color:${color}">본문 대비 시험 문장입니다</p></body>`);
    await capture(html, png, { width: 1080, height: 1350 });
    return png;
  };
  const good = await mk('good', '#222222'), bad = await mk('bad', '#bbbbbb');
  const boxes = await ocr([good, bad]);
  const r = await layer2Contrast({ pngs: [good, bad], boxesList: [boxes[good], boxes[bad]], W: 1080, H: 1350 });
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].index, 1);
});

test('2층 대비: 글자·숫자가 없는 기호 상자(장식 점)는 대비 검사에서 뺀다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ct-'));
  const html = path.join(dir, 'd.html'), png = path.join(dir, 'd.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff;font-family:'Apple SD Gothic Neo'"><p style="margin:400px 96px;font-size:40px;color:#222">본문 대비 시험 문장입니다</p></body>`);
  await capture(html, png, { width: 1080, height: 1350 });
  const boxes = (await ocr([png]))[png];
  const faint = { text: '•', x: 0.5, y: 0.5, w: 0.02, h: 0.02 };
  const r = await layer2Contrast({ pngs: [png], boxesList: [[...boxes, faint]], W: 1080, H: 1350 });
  assert.deepEqual(r.failures, []);
});

test('2층 대비: 색 배경 위 한 글자짜리 큰 제목도 배경을 포함해 잰다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ct-'));
  const html = path.join(dir, 'g.html'), png = path.join(dir, 'g.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#3c6e47;color:#fff;font-family:'Apple SD Gothic Neo'"><h1 style="margin:500px 90px;font-size:84px;font-weight:800">법</h1></body>`);
  await capture(html, png, { width: 1080, height: 1920 });
  const boxes = (await ocr([png], { robust: true }))[png];
  assert.ok(boxes.some(b => b.text.includes('법')), JSON.stringify(boxes));
  const r = await layer2Contrast({ pngs: [png], boxesList: [boxes], W: 1080, H: 1920 });
  assert.deepEqual(r.failures, []);
});

test('2층: 원본·보정본 판독이 다르면 기대 문장에 더 맞는 쪽을 쓴다', () => {
  const r = layer2Text({ format: 'long', expected: ['수업 장소'], boxesList: [[{ text: '수업 정소', alts: ['수업 잫소', '수업 장소'], x: 0.1, y: 0.2, w: 0.3, h: 0.05 }]], threshold: 0.9 });
  assert.deepEqual(r.failures, []);
});

test('2층 대비: 보조 판독에서만 나온 상자(extra)는 대비 검사에서 뺀다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ct-'));
  const html = path.join(dir, 'e.html'), png = path.join(dir, 'e.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#1f4e79"></body>`);
  await capture(html, png, { width: 1080, height: 1350 });
  const ghost = { text: '• C', x: 0.8, y: 0.9, w: 0.1, h: 0.02, extra: true };
  const r = await layer2Contrast({ pngs: [png], boxesList: [[ghost]], W: 1080, H: 1350 });
  assert.deepEqual(r.failures, []);
});

test('1층: 띄어쓰기를 넘어 이어 붙은 글자는 다른 브랜드 용어로 보지 않는다', () => {
  const card6 = card(['x']);
  const ok = layer1({ manifest: card6, brief: briefs.damum, others: others('damum'), texts: ['1L 16,900원 두 가지 크기'], probe: cardProbe(6) });
  assert.ok(!ok.failures.some(f => f.check === 'brandMix'), JSON.stringify(ok.failures));
  const bad = layer1({ manifest: card6, brief: briefs.damum, others: others('damum'), texts: ['가을 원두 200g'], probe: cardProbe(6) });
  assert.ok(bad.failures.some(f => f.check === 'brandMix'));
  const spaced = layer1({ manifest: card6, brief: briefs.cafe, others: others('cafe'), texts: ['하루 연산루틴'], probe: cardProbe(6) });
  assert.ok(spaced.failures.some(f => f.check === 'brandMix'), '용어 안의 띄어쓰기는 있어도 없어도 잡는다');
});

test('2층: 6자 이하 짧은 문장은 한 글자 오독을 허용한다', () => {
  const r = layer2Text({ format: 'long', expected: ['수업 장소'], boxesList: [[{ text: '수업 잠소', x: 0.1, y: 0.2, w: 0.3, h: 0.05 }]], threshold: 0.9 });
  assert.deepEqual(r.failures, []);
  const r2 = layer2Text({ format: 'long', expected: ['수업 장소'], boxesList: [[{ text: '수엄 잠소', x: 0.1, y: 0.2, w: 0.3, h: 0.05 }]], threshold: 0.9 });
  assert.equal(r2.failures.length, 1);
});


test('리뷰 6: 보정본에서만 읽힌 글자(2자 이상)는 대비를 잰다', { timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-ct-'));
  const html = path.join(dir, 'f.html'), png = path.join(dir, 'f.png');
  await writeFile(html, `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#888"><p style="margin:400px 96px;font-size:40px;color:#9a9a9a;font-family:'Apple SD Gothic Neo'">흐린 글자 문장</p></body>`);
  await capture(html, png, { width: 1080, height: 1350 });
  const faint = { text: '흐린 글자 문장', x: 96 / 1080, y: 400 / 1350, w: 0.3, h: 0.04, extra: true };
  const r = await layer2Contrast({ pngs: [png], boxesList: [[faint]], W: 1080, H: 1350 });
  assert.equal(r.failures.length, 1);
});
