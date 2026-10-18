import test from 'node:test';
import assert from 'node:assert/strict';
import { loadBriefs } from '../lib/brief.mjs';
import { unexpectedValues } from '../lib/text.mjs';
import { layer1 } from '../eval/layer1.mjs';
import { videoTextChecks } from '../eval/layer2.mjs';
const briefs = await loadBriefs();
const others = id => Object.values(briefs).filter(b => b.id !== id);

test('리뷰 1: 오전/오후가 바뀐 시각은 잡는다(맨 "3시" 만 12시간 표기로 허용)', () => {
  assert.deepEqual(unexpectedValues('클래스는 오전 3시에 열립니다', briefs.cafe), ['time:3:00']);
  assert.deepEqual(unexpectedValues('매장은 오전 8시까지', briefs.cafe), ['time:8:00']);
  assert.deepEqual(unexpectedValues('토요일 3시, 오전 11시부터', briefs.cafe), []);
});

test('리뷰 2: 시+분 이어 읽기 허용은 OCR 글자에만 적용한다', () => {
  assert.deepEqual(unexpectedValues('수업은 오후 2시 50분 시작', briefs.math), ['time:14:50']);
  assert.deepEqual(unexpectedValues('오후 2시 50분 수업', briefs.math, { ocr: true }), []);
});

test('리뷰 3: 슬래시 날짜는 날짜로 읽고, 작은 N/M 쪽 번호만 지운다', () => {
  assert.deepEqual(unexpectedValues('특강 12/30 시작', briefs.math), ['date:12-30']);
  assert.deepEqual(unexpectedValues('10/19 토요일', briefs.cafe), ['date:10-19']);
  assert.deepEqual(unexpectedValues('12/29(월) 시작 · 3/7', briefs.math), []);
});

test('리뷰 4: 낭독 문장도 다른 브랜드 용어·피할 표현을 검사한다', () => {
  const m = { brand: 'math', format: 'short', route: 'claude', version: 1, cards: [], caption: '', minutes: 1, humanInterventions: 0, costKRW: 0, tools: [], changes: 'x',
    video: { file: 'v.mp4', sentences: [{ display: '수강료 안내', narration: '핸드드립 클래스처럼 성적 보장', heading: '', start: 0, end: 2 }] } };
  const r = layer1({ manifest: m, brief: briefs.math, others: others('math'), texts: ['수강료 안내'], probe: { width: 1080, height: 1920, fps: 30, duration: 20, hasAudio: true } });
  const checks = r.failures.map(f => f.check);
  assert.ok(checks.includes('brandMix') && checks.includes('avoid'), JSON.stringify(r.failures));
});

test('리뷰 5: 영상 제목은 제목 영역, 자막은 자막 영역 글자로만 확인한다', () => {
  // 자막 영역(y>=0.60)에 제목과 같은 글자만 있고 제목 영역은 비어 있으면 제목 검사 실패
  const boxes = [{ text: '클래스는 언제 열리나요?', x: 0.1, y: 0.62, w: 0.8, h: 0.03 }];
  const r = videoTextChecks({ format: 'short', sentences: [{ display: '클래스는 언제 열리나요?', heading: '클래스는 언제 열리나요?' }], boxesList: [boxes] });
  assert.deepEqual(r.failures.map(f => f.check), ['headingGlyph']);
  // 제목만 있고 자막이 없으면 자막 동기 실패
  const r2 = videoTextChecks({ format: 'short', sentences: [{ display: '클래스는 언제 열리나요?', heading: '클래스는 언제 열리나요?' }], boxesList: [[{ ...boxes[0], y: 0.24 }]] });
  assert.deepEqual(r2.failures.map(f => f.check), ['glyph']);
  // 2자 제목은 자동 통과하지 않는다
  const r3 = videoTextChecks({ format: 'long', sentences: [{ display: '수업은 한입수학 연구소 2층 강의실입니다', heading: '장소' }], boxesList: [[{ text: '수업은 한입수학 연구소 2층 강의실입니다', x: 0.1, y: 0.8, w: 0.8, h: 0.03 }, { text: '수업', x: 0.1, y: 0.2, w: 0.2, h: 0.05 }]] });
  assert.deepEqual(r3.failures.map(f => f.check), ['headingGlyph']);
});
