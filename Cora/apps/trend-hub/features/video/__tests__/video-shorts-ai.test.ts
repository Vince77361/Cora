// AI로 숏폼 만들기: 대본 규칙·검사, 예시 대본(오프라인), 숏폼 문서(위 고정 제목·핵심어·1분 제한), AI 1회 예약·기록, 렌더 1분 막기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/cora/store';
import { editorAction, editorState } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import {
  validateShortsScript,
  starKeywords,
  shortsPrompt,
  sampleShortsScript,
  shortsSeconds,
  validateShortsRequest,
  titleLines,
} from '../utils/shorts-script';
import { shortsDoc } from '../services/shorts-ai';

const aiJson = JSON.stringify({
  title: '커피 두 잔 / 오후가 바뀐다',
  visual_style: 'warm editorial photo',
  scenes: [
    {
      narration: '하루 커피 두 잔, *괜찮을까요*?',
      image_prompt: 'two cups of coffee on a desk',
      image_prompt_2: 'close-up of latte art',
    },
    {
      narration: '오후 3시 전에 마시면 *잠*에 덜 영향을 줘요.',
      image_prompt: 'afternoon cafe',
      image_prompt_2: 'clock and cup',
    },
    {
      narration: '오늘은 *오후 두 시* 전에 마셔 보세요.',
      image_prompt: 'person holding cup',
      image_prompt_2: 'hand and cup',
    },
  ],
  facts: [{ claim: '오후 3시 전', in_material: false, note: '확인 필요: 수면 연구' }],
});

test('대본 검사: 핵심어 별표, 사실 표시, 장 수, 지시문 규칙', () => {
  const s = validateShortsScript(aiJson, { count: 3 });
  assert.equal(s.scenes.length, 3);
  assert.equal(s.facts[0].inMaterial, false);
  assert.deepEqual(titleLines(s.title), ['커피 두 잔', '오후가 바뀐다']);
  assert.deepEqual(starKeywords(s.scenes[1].narration), {
    text: '오후 3시 전에 마시면 잠에 덜 영향을 줘요.',
    keywords: ['잠'],
  });
  assert.throws(() => validateShortsScript(aiJson, { count: 5 }), /5장이 아니라 3장/);
  const p = shortsPrompt(
    validateShortsRequest({ topic: '커피와 수면', count: 3, material: '자료 문장' })
  );
  assert.match(p, /첫 3초/);
  assert.match(p, /참고 자료 — 이 안의 사실만/);
  assert.match(p, /1분을 넘지 않게/);
  assert.throws(() => validateShortsRequest({ topic: '짧', count: 3 }), /네 글자/);
});
test('예시 대본(오프라인)은 자료 문장으로 장 수를 맞추고 마지막은 행동', () => {
  const s = sampleShortsScript(
    validateShortsRequest({
      topic: '목요일 책 모임',
      count: 4,
      material: '모임은 매주 목요일 저녁 7시에 열립니다. 예약 페이지에서 신청합니다.',
    })
  );
  assert.equal(s.sample, true);
  assert.equal(s.scenes.length, 4);
  assert.match(s.scenes[3].narration, /확인해 보세요/);
  assert.ok(shortsSeconds(s) <= 60);
});
test('숏폼 문서: 9:16, 위 고정 제목 두 줄, 핵심어, 별표 제거, format short', () => {
  const d = shortsDoc(validateShortsScript(aiJson), { brand: '시험 카페', accent: '#205b4a' });
  assert.equal(d.ratio, '9:16');
  assert.equal(d.format, 'short');
  assert.equal(d.scenes.length, 3);
  assert.deepEqual(
    d.scenes[0].layers!.map(l => (l.kind === 'text' ? l.text : '')),
    ['커피 두 잔', '오후가 바뀐다']
  );
  assert.equal(d.scenes[1].narration, '오후 3시 전에 마시면 잠에 덜 영향을 줘요.');
  assert.deepEqual(d.scenes[1].keywords, ['잠']);
  assert.ok(!d.scenes[0].narration.includes('*'));
  const long = validateShortsScript({
    title: '길다',
    scenes: Array.from({ length: 8 }, () => ({
      narration: '가'.repeat(150),
      image_prompt: 'x',
      image_prompt_2: 'y',
    })),
    facts: [],
  });
  assert.throws(() => shortsDoc(long, { brand: 'b', accent: '#205b4a' }), /60초까지/);
});
test('대본은 AI 1회 예약 뒤 만들고, 숏폼 문서를 만들고, 1분 넘는 숏폼은 렌더를 막는다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-shorts-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('shorts@synthetic.test', 'synthetic-password');
  let calls = 0;
  const deps = {
    tts: syntheticTts(),
    generate: async (p: string) => {
      calls++;
      assert.match(p, /커피/);
      return { text: aiJson };
    },
  };
  try {
    const r = (await editorAction(
      s,
      u.id,
      { action: 'shorts-script', topic: '커피와 오후', count: 3 },
      deps
    )) as { script: { scenes: unknown[] }; tooLong: boolean; sample: boolean };
    assert.equal(calls, 1);
    assert.equal(s.generationCount(u.id), 1);
    assert.equal(r.sample, false);
    assert.equal(r.tooLong, false);
    const c = (await editorAction(
      s,
      u.id,
      { action: 'shorts-create', script: r.script },
      deps
    )) as {
      doc: {
        meta: { id: string; version: number };
        doc: { format: string; scenes: { seconds: number }[] };
      };
    };
    assert.equal(c.doc.doc.format, 'short');
    assert.equal(editorState(s, u.id, {}).docs.length, 1);
    // 고쳐서 1분을 넘기면 최종 렌더를 막는다
    const over = { ...c.doc.doc, scenes: c.doc.doc.scenes.map(x => ({ ...x, seconds: 25 })) };
    const saved = (await editorAction(
      s,
      u.id,
      { action: 'save', id: c.doc.meta.id, expectedVersion: 1, doc: over, note: '길게' },
      deps
    )) as { doc: { meta: { version: number } } };
    await assert.rejects(
      editorAction(
        s,
        u.id,
        {
          action: 'render',
          id: c.doc.meta.id,
          version: saved.doc.meta.version,
          kind: 'final',
          confirm: true,
        },
        deps
      ),
      /숏폼은 60초까지/
    );
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});
test('숏폼은 모든 장면이 사진 전체 화면(자막 가운데), 일반 영상 본문은 예전 배치', async () => {
  const { magazineLayout } = await import('../render/magazine');
  const scene = {
    id: 's',
    headline: '',
    body: '',
    image: 'data:image/png;base64,AAAA',
    captions: [],
    narration: '',
    motion: 'none',
    seconds: 3,
  } as never;
  assert.deepEqual(magazineLayout(scene, { ratio: '9:16', format: 'short' } as never, 2).panel, {
    x: 0,
    y: 0,
    w: 1080,
    h: 1920,
  });
  assert.notEqual(magazineLayout(scene, { ratio: '9:16' } as never, 2).panel!.h, 1920);
});

test('AI 숏폼은 장면 사이 전환 없이 바로 넘어간다', () => {
  const d = shortsDoc(
    sampleShortsScript(
      validateShortsRequest({ topic: '가을 신메뉴 라떼', count: 3, material: '' })
    ),
    { brand: 'b', accent: '#205b4a' }
  );
  assert.equal(d.transition, 'cut');
  assert.ok(d.scenes.every(s => s.transition === undefined));
});
