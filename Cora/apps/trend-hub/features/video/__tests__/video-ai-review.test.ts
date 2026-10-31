// AI 검수·AI로 모두 고치기 시험: 프롬프트(숏폼 훅 기준·이미 찾은 점), 응답 검사, 하루 한도·사용 기록, 요청 묶기(실제 AI는 부르지 않는다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/cora/store';
import { releaseDenial } from '@/lib/cora/release';
import { editorAction } from '../services/editor-service';
import { aiReviewPrompt, parseAiReview, AI_REVIEW_MAX_NOTES } from '../services/ai-review';
import { fixAllInstruction, reviewVideo } from '../utils/review';
import { AI_EDIT_INSTRUCTION_MAX } from '../services/ai-edit';
import { syntheticTts } from '../render/tts';
import type { VideoDoc } from '../utils/scene-doc';

const doc = (format?: 'short'): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '시험 카페',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  ...(format ? { format } : {}),
  scenes: [
    {
      id: 'a',
      headline: '',
      body: '',
      captions: [],
      narration: '',
      motion: 'none',
      seconds: 3,
      background: '#205b4a',
    },
    {
      id: 'b',
      headline: '라떼 4,500원',
      body: '평일 오전',
      captions: [],
      narration: '라떼가 4,500원이에요.',
      motion: 'zoom',
      seconds: 3,
      background: '#205b4a',
    },
    {
      id: 'c',
      headline: '오세요',
      body: '',
      captions: [],
      narration: '오늘 들러 주세요.',
      motion: 'fade',
      seconds: 3,
      background: '#205b4a',
    },
  ],
});

test('프롬프트: 숏폼은 첫 1~2초 훅을 가장 중요하게, 규칙 검수가 이미 찾은 점은 다시 쓰지 않게', () => {
  const p = aiReviewPrompt(doc('short'));
  assert.match(p, /숏폼\(60초 이하\)/);
  assert.match(p, /첫 1~2초.*가장 중요하다/);
  assert.match(p, /<already_found>[\s\S]*첫 장면에 목소리가 없어요[\s\S]*<\/already_found>/);
  assert.match(p, /"i":1/);
  assert.match(p, /"nextTransition":"cut"/);
  assert.match(p, /지어내지 않는다/);
  // 롱폼은 첫 1~2초가 아니라 첫 30초(잘 된 롱폼의 특징 L1)를 본다.
  assert.match(aiReviewPrompt(doc()), /첫 30초/);
  assert.doesNotMatch(aiReviewPrompt(doc()), /첫 1~2초/);
});

test('응답 검사: 장면 번호·항목이 맞지 않거나 너무 많으면 버리고, 수준 기본값은 고치면 좋은 것', () => {
  const raw = JSON.stringify({
    summary: '첫 장면이 약해요',
    notes: [
      {
        scene: 0,
        area: 'hook',
        level: 'must',
        message: '첫 장면에 질문이 없어 넘기기 쉬워요.',
        instruction: '1번 장면 낭독을 질문으로 시작해 줘.',
      },
      { scene: 2, area: 'cta', message: '행동이 흐려요.', instruction: '' },
      { scene: 9, area: 'hook', message: '범위 밖' },
      { scene: 1, area: 'mood', message: '없는 항목' },
      { scene: 1, area: 'fact', message: '' },
      ...Array.from({ length: 8 }, (_, k) => ({
        scene: null,
        area: 'pace',
        message: `흐름 ${k}`,
        instruction: '전체 템포를 맞춰 줘.',
      })),
    ],
  });
  const r = parseAiReview('```json\n' + raw + '\n```', doc());
  assert.equal(r.summary, '첫 장면이 약해요');
  assert.equal(r.notes.length, AI_REVIEW_MAX_NOTES);
  assert.deepEqual(r.notes[0], {
    id: 'ai-0',
    scene: 0,
    area: 'hook',
    level: 'must',
    message: '첫 장면에 질문이 없어 넘기기 쉬워요.',
    instruction: '1번 장면 낭독을 질문으로 시작해 줘.',
  });
  assert.equal(r.notes[1].level, 'should');
  assert.equal(r.notes[1].instruction, '');
  assert.equal(r.notes[2].scene, null);
  assert.equal(r.dropped, 3 + 4);
  assert.throws(() => parseAiReview('그냥 글', doc()), /읽지 못했어요/);
});

test('편집기 동작: 하루 횟수 한도 없이 쓰고, 사용 기록은 남기며, 문서는 바꾸지 않는다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-ai-review-'));
  process.env.CORA_DATA_DIR = root;
  const prev = process.env.CORA_DAILY_AI_CALLS;
  process.env.CORA_DAILY_AI_CALLS = '2';
  const s = new CoraStore(':memory:'),
    u = s.signup('ai-review@synthetic.test', 'synthetic-password');
  try {
    let calls = 0;
    const ok = {
      tts: syntheticTts(),
      generate: async (prompt: string) => {
        calls++;
        assert.match(prompt, /검수자/);
        return {
          text: JSON.stringify({
            summary: '좋아요',
            notes: [
              {
                scene: 2,
                area: 'cta',
                level: 'should',
                message: '예약 방법이 없어요.',
                instruction: '3번 장면 낭독을 예약 안내로 끝내 줘.',
              },
            ],
          }),
        };
      },
    };
    const d = doc('short');
    const r = (await editorAction(s, u.id, { action: 'ai-review', doc: d }, ok)) as {
      notes: { instruction: string }[];
      usage: { used: number; limit: number };
    };
    assert.equal(r.notes.length, 1);
    assert.equal(r.usage.used, 0);
    assert.equal(calls, 1);
    assert.deepEqual(d, doc('short'));
    await assert.rejects(
      editorAction(
        s,
        u.id,
        { action: 'ai-review', doc: d },
        {
          tts: syntheticTts(),
          generate: async () => {
            throw new Error('AI 요청에 실패했습니다.');
          },
        }
      ),
      /실패/
    );
    assert.equal(s.generationCount(u.id), 0);
    for (let k = 0; k < 3; k++) await editorAction(s, u.id, { action: 'ai-review', doc: d }, ok);
    assert.equal(calls, 4, '한도(2회)를 넘어도 계속 받는다');
    assert.equal(
      (
        s
          .module('test-db', db => db)
          .prepare("SELECT COUNT(*) n FROM work_items WHERE user_id=? AND kind='run'")
          .get(u.id) as { n: number }
      ).n,
      5
    );
    assert.equal(
      releaseDenial('/api/cora/video-editor', 'POST', { action: 'ai-review' }, 'focused'),
      null
    );
  } finally {
    s.close();
    if (prev === undefined) delete process.env.CORA_DAILY_AI_CALLS;
    else process.env.CORA_DAILY_AI_CALLS = prev;
    await rm(root, { recursive: true, force: true });
  }
});

test('AI로 모두 고치기: 규칙 검수와 AI 의견의 고칠 요청을 순서대로 하나로 묶고, 길이 상한을 넘는 것은 뺀다', () => {
  const rules = reviewVideo(doc('short'))
    .filter(f => f.ai)
    .map(f => ({ scene: f.ai!.scene, instruction: f.ai!.instruction }));
  assert.ok(rules.length >= 1);
  const r = fixAllInstruction([
    ...rules,
    { scene: 2, instruction: '3번 장면 낭독을 예약 안내로 끝내 줘.' },
    { scene: null, instruction: '  ' },
  ]);
  assert.equal(r.count, rules.length + 1);
  assert.match(r.instruction, /^검수에서 나온 점을 한 번에 고쳐 줘/);
  assert.match(r.instruction, /1\) 1번 장면: /);
  assert.match(r.instruction, /3번 장면: 3번 장면 낭독을 예약 안내로/);
  assert.ok(r.instruction.length <= AI_EDIT_INSTRUCTION_MAX);
  const long = fixAllInstruction(
    Array.from({ length: 20 }, () => ({ scene: 0, instruction: '가'.repeat(200) }))
  );
  assert.ok(
    long.count > 0 &&
      long.skipped > 0 &&
      Array.from(long.instruction).length <= AI_EDIT_INSTRUCTION_MAX
  );
  assert.equal(fixAllInstruction([]).instruction, '');
});
