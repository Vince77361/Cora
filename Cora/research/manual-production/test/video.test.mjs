import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadBriefs } from '../lib/brief.mjs';
import { speak } from '../make/tts.mjs';
import { buildVideo } from '../make/video.mjs';
import { probe, freezeSegments, blackSegments } from '../lib/media.mjs';
const { math } = await loadBriefs();

test('say 로 한국어 음성을 만들고 길이를 잰다', { timeout: 60000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-tts-'));
  const sec = await speak('겨울방학 연산 특강을 소개합니다.', path.join(dir, 'a.wav'));
  assert.ok(sec > 1 && sec < 6, String(sec));
});

test('디스크 여유가 2GB 미만이면 시작하지 않는다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-v-'));
  await assert.rejects(buildVideo({ brief: math, script: { scenes: [] }, format: 'short', outDir: dir, freeBytes: async () => 1e9 }), /디스크/);
});

test('짧은 영상: 규격·음성·멈춤 없음', { timeout: 600000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mp-v-'));
  const script = { scenes: [
    { heading: '겨울방학 연산 특강', sentences: [{ display: '하루 10분 연산 루틴', narration: '하루 십 분, 연산 루틴으로 시작합니다.' }, { display: '초등 3~5학년 대상', narration: '초등 삼 학년부터 오 학년까지 들을 수 있습니다.' }] },
    { heading: '상담 신청', sentences: [{ display: '12월 19일까지 네이버 예약', narration: '십이월 십구일까지 네이버 예약으로 신청하세요.' }] },
  ] };
  const r = await buildVideo({ brief: math, script, format: 'short', outDir: dir, freeBytes: async () => 1e12 }); // 실제 남은 공간과 무관하게 조립을 시험한다
  const p = await probe(r.file);
  assert.deepEqual([p.width, p.height, p.fps, p.hasAudio], [1080, 1920, 30, true]);
  assert.ok(Math.abs(p.duration - r.duration) < 0.3, `${p.duration} vs ${r.duration}`);
  assert.equal(r.sentences.length, 3);
  for (let i = 1; i < r.sentences.length; i++) assert.ok(r.sentences[i].start >= r.sentences[i - 1].end);
  assert.deepEqual(await freezeSegments(r.file), []);
  assert.deepEqual(await blackSegments(r.file), []);
});

test('롱폼은 숏폼보다 천천히 읽는다', async () => {
  const { RATE } = await import('../make/video.mjs');
  assert.ok(RATE.long < RATE.short);
});


test('장면 배경은 브랜드 무늬를 그린다(단색 배경만 쓰지 않는다)', async () => {
  const { sceneHtml } = await import('../make/video-html.mjs');
  const briefs = await loadBriefs();
  const html = Object.values(briefs).map(b => sceneHtml(b, { heading: '제목' }, 'short'));
  for (const h of html) assert.match(h, /class="motif/);
  assert.equal(new Set(html.map(h => /class="motif (\w+)"/.exec(h)[1])).size, 3);
});
