// 정보 전달 영상 MP4 렌더: 판 배경 위 요소 부분이 뷰어와 같은 때 나타나고(스태거), 숫자는 카운트업으로 올라가 최종값에서 멈춘다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { renderSceneVideo } from '../render/scene-video';
import { syntheticTts } from '../render/tts';
import { visualParts } from '../render/visual';
import { DELAY, IN, GAP } from '../utils/motion';
import type { VideoDoc } from '../utils/scene-doc';

const doc = (): VideoDoc => ({
  ratio: '16:9',
  font: 'pretendard',
  brand: 'b',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  look: 'board',
  scenes: [
    {
      id: 'a',
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 3,
      visual: {
        kind: 'flow',
        steps: [
          { title: '평가 중단' },
          { title: 'Pro 권고' },
          { title: '권고 철회', pending: true },
        ],
      },
    },
    {
      id: 'b',
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 3,
      visual: { kind: 'number', value: '27.6%', label: '다시 본 문제' },
    },
  ],
});

async function frame(file: string, t: number, dir: string) {
  const out = path.join(dir, `f-${t}.png`);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', out]);
  return out;
}
async function regionMean(png: string, r: { x: number; y: number; w: number; h: number }) {
  const s = await sharp(png)
    .extract({
      left: Math.round(r.x),
      top: Math.round(r.y),
      width: Math.max(1, Math.round(r.w)),
      height: Math.max(1, Math.round(r.h)),
    })
    .greyscale()
    .raw()
    .toBuffer();
  return s.reduce((a, b) => a + b, 0) / s.length;
}
async function region(png: string, r: { x: number; y: number; w: number; h: number }) {
  return sharp(png)
    .extract({
      left: Math.round(r.x),
      top: Math.round(r.y),
      width: Math.round(r.w),
      height: Math.round(r.h),
    })
    .greyscale()
    .raw()
    .toBuffer();
}

test('렌더: 흐름 상자가 차례로 나타나고 숫자는 카운트업 뒤 최종값에서 멈춘다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-board-'));
  try {
    const d = doc(),
      r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    assert.ok(Math.abs(r.seconds - 6) < 0.2, `길이 ${r.seconds}`);
    const k = 0.5,
      box = (p: { x: number; y: number; w: number; h: number }) => ({
        x: p.x * k + p.w * k * 0.3,
        y: p.y * k + p.h * k * 0.3,
        w: p.w * k * 0.2,
        h: p.h * k * 0.2,
      });
    const flow = visualParts(d.scenes[0], d);
    // 둘째 상자(검은 상자): 시작 직후는 흰 판, 다 나타난 뒤에는 검다.
    const before = await regionMean(await frame(r.file, 0.03, root), box(flow[1]));
    const after = await regionMean(
      await frame(r.file, DELAY + GAP + IN + 0.15, root),
      box(flow[1])
    );
    assert.ok(before > 200, `시작 직후 ${before}`);
    assert.ok(after < 80, `나타난 뒤 ${after}`);
    // 숫자 게이지: 카운트업 도중 그림은 최종값과 다르고, 끝나면(사라지기 전) 최종값 그림 그대로다.
    const num = visualParts(d.scenes[1], d)[0],
      nb = { x: num.x * k, y: num.y * k, w: num.w * k, h: num.h * k * 0.6 };
    const mid = await region(await frame(r.file, 3 + DELAY + 0.25, root), nb),
      end = await region(await frame(r.file, 5.4, root), nb),
      done = await region(await frame(r.file, 3 + DELAY + 0.85, root), nb);
    const diff = (a: Buffer, b: Buffer) =>
      a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
    assert.ok(diff(mid, end) > 2, `카운트업 도중은 최종값과 달라야 함(${diff(mid, end)})`);
    assert.ok(diff(done, end) < 1, `카운트업이 끝나면 최종값 그대로(${diff(done, end)})`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('렌더: 같은 종류 요소가 이어지면 다음 장면 시작에도 상자가 그대로 보인다(깜박임 없음)', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-board-same-'));
  try {
    const base = doc(),
      flow = base.scenes[0];
    const d = {
      ...base,
      scenes: [
        flow,
        {
          ...flow,
          id: 'c',
          visual: {
            kind: 'flow' as const,
            steps: [{ title: '다음 단계' }, { title: '그다음' }, { title: '끝', pending: true }],
          },
        },
      ],
    };
    const r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    const k = 0.5,
      p = visualParts(d.scenes[1], d)[0],
      box = {
        x: p.x * k + p.w * k * 0.3,
        y: p.y * k + p.h * k * 0.3,
        w: p.w * k * 0.2,
        h: p.h * k * 0.2,
      };
    const atStart = await regionMean(await frame(r.file, 3.03, root), box);
    assert.ok(atStart < 80, `다음 장면 시작에 첫 상자가 보여야 함(${atStart})`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('렌더: 큰 글자는 튀어나오며 커지고(도중엔 작음), 바탕색 장면, 진행 막대는 왼쪽부터 차오른다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-board-pop-'));
  try {
    const d: VideoDoc = {
      ratio: '9:16',
      format: 'short',
      font: 'pretendard',
      brand: 'b',
      accent: '#205b4a',
      captionStyle: 'basic',
      transition: 'cut',
      look: 'board',
      scenes: [
        {
          id: 'a',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#FFE14D',
          visual: { kind: 'headline', lines: [{ text: '잠깐!', tone: 'ink' }] },
        },
        {
          id: 'b',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#0E3B2E',
          visual: {
            kind: 'progress',
            items: [
              { tag: '0~1초', label: '로고 스케일업', value: 0.9 },
              { tag: '1~3초', label: '텍스트', value: 0.9 },
            ],
          },
        },
      ],
    };
    const r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    const k = 0.5,
      h = visualParts(d.scenes[0], d)[0];
    // 바탕색: 구석은 노랑
    const corner = await sharp(await frame(r.file, 1, root))
      .extract({ left: 5, top: 5, width: 10, height: 10 })
      .raw()
      .toBuffer();
    assert.ok(corner[0] > 200 && corner[1] > 180 && corner[2] < 140, `노랑 ${corner.slice(0, 3)}`);
    // 글자 줄 영역: 도중(작게)과 끝(제자리)의 그림이 다르고, 끝은 1.5초 장면 안에서 그대로
    const box = { x: h.x * k, y: h.y * k, w: h.w * k, h: h.h * k },
      mid = await region(await frame(r.file, DELAY + 0.08, root), box),
      done = await region(await frame(r.file, 1.2, root), box),
      late = await region(await frame(r.file, 1.5, root), box);
    const diff = (a: Buffer, b: Buffer) =>
      a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
    assert.ok(diff(mid, done) > 3, `튀어나오는 도중은 다름(${diff(mid, done)})`);
    assert.ok(diff(done, late) < 1, '다 나온 뒤엔 그대로');
    // 진행 막대: 막 시작했을 때 오른쪽 끝은 아직 비었고, 다 찬 뒤엔 칠해짐
    const fill = visualParts(d.scenes[1], d).find(x => x.anchor === 'left')!,
      tip = {
        x: (fill.x + fill.w * 0.85) * k,
        y: (fill.y + fill.h * 0.3) * k,
        w: fill.w * 0.05 * k,
        h: Math.max(1, fill.h * 0.4 * k),
      };
    const early = await regionMean(await frame(r.file, 2 + DELAY + 0.15 + 0.05, root), tip),
      full = await regionMean(await frame(r.file, 3.5, root), tip);
    assert.ok(full - early > 40, `차오름(${early}→${full})`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('렌더: 위로 닦아내기 도중 앞 장면 글자는 제자리, 아래부터 새 장면 색', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-board-wipe-'));
  try {
    const d: VideoDoc = {
      ratio: '9:16',
      format: 'short',
      font: 'pretendard',
      brand: 'b',
      accent: '#205b4a',
      captionStyle: 'basic',
      transition: 'wipeup',
      look: 'board',
      burnCaptions: false,
      scenes: [
        {
          id: 'a',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#FFE14D',
          visual: {
            kind: 'headline',
            lines: [{ text: '잠깐!', tone: 'ink' }],
            motion: { enter: 'none', ease: 'out', seconds: 0.4, exit: false },
          },
        },
        {
          id: 'b',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#0B0B0D',
          visual: { kind: 'headline', lines: [{ text: '다음', tone: 'white' }] },
        },
      ],
    };
    const r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    const k = 0.5,
      h = visualParts(d.scenes[0], d)[0],
      box = { x: h.x * k, y: h.y * k, w: h.w * k, h: h.h * k };
    const before = await region(await frame(r.file, 1.6, root), box),
      during = await region(await frame(r.file, 2.08, root), box);
    const diff = (a: Buffer, b: Buffer) =>
      a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
    assert.ok(diff(before, during) < 2, `앞 장면 글자는 그대로(${diff(before, during)})`);
    const bottom = await sharp(await frame(r.file, 2.1, root))
      .extract({ left: 200, top: 900, width: 20, height: 20 })
      .raw()
      .toBuffer();
    assert.ok(bottom[0] < 40 && bottom[1] < 40, `아래는 새 장면(어두운 색) ${bottom.slice(0, 3)}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('렌더: 전환 시간을 1초로 늘리면 닦아내기가 그만큼 천천히 진행된다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-board-wipe-len-'));
  try {
    const d: VideoDoc = {
      ratio: '9:16',
      format: 'short',
      font: 'pretendard',
      brand: 'b',
      accent: '#205b4a',
      captionStyle: 'basic',
      transition: 'wipeup',
      transitionSeconds: 1,
      look: 'board',
      burnCaptions: false,
      scenes: [
        {
          id: 'a',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#FFE14D',
          visual: { kind: 'headline', lines: [{ text: '잠깐!', tone: 'ink' }] },
        },
        {
          id: 'b',
          headline: '',
          body: '',
          captions: [],
          narration: '',
          motion: 'none',
          seconds: 2,
          boardBg: '#0B0B0D',
          visual: { kind: 'headline', lines: [{ text: '다음', tone: 'white' }] },
        },
      ],
    };
    const r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    const px = async (t: number, y: number) =>
      sharp(await frame(r.file, t, root))
        .extract({ left: 20, top: y, width: 10, height: 10 })
        .raw()
        .toBuffer();
    const top = await px(2.5, 40),
      bottom = await px(2.5, 900);
    assert.ok(
      top[0] > 200 && top[1] > 180,
      `절반쯤에서 위는 아직 앞 장면(노랑) ${top.slice(0, 3)}`
    );
    assert.ok(bottom[0] < 40, `아래는 새 장면 ${bottom.slice(0, 3)}`);
    assert.ok(Math.abs(r.seconds - 4) < 0.1, `전체 길이는 그대로 ${r.seconds}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
