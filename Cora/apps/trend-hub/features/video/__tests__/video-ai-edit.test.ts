// 'AI로 수정' 시험: 프롬프트 범위, 응답 검사, 적용, 하루 한도와 사용 기록(실제 AI는 부르지 않는다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/cora/store';
import { editorAction } from '../services/editor-service';
import { aiEditPrompt, parseAiEdit, applyAiEdit } from '../services/ai-edit';
import { syntheticTts } from '../render/tts';
import { validateVideoDoc, type VideoDoc } from '../utils/scene-doc';

const doc = (): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '시험 카페',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'fade',
  scenes: [
    {
      id: 'a',
      headline: '라떼 4,500원',
      body: '평일 오전',
      captions: [
        { start: 0, end: 1, text: '라떼가 왔어요' },
        { start: 1, end: 2, text: '4,500원이에요' },
      ],
      narration: '',
      motion: 'zoom',
      seconds: 2,
      layers: [
        {
          id: 't1',
          kind: 'text',
          text: '오늘만',
          start: 0,
          end: 2,
          x: 0.1,
          y: 0.1,
          w: 0.8,
          anim: 'none',
          size: 60,
          weight: 700,
          color: '#ffffff',
          align: 'center',
          lineHeight: 1.2,
          letterSpacing: 0,
        },
      ],
    },
    {
      id: 'b',
      headline: '원두',
      body: '',
      captions: [{ start: 0, end: 2, text: '갓 볶은 원두' }],
      narration: '',
      motion: 'fade',
      seconds: 2,
    },
  ],
});

test('프롬프트: 고칠 범위의 장면만 자료로 주고, 요청은 따로 감싼다', () => {
  const one = aiEditPrompt(doc(), 1, '더 짧게');
  assert.match(one, /2번 장면만/);
  assert.match(one, /"i":1/);
  assert.doesNotMatch(one, /"i":0/);
  assert.match(one, /<request>\n더 짧게\n<\/request>/);
  const all = aiEditPrompt(doc(), 'all', '톤 통일');
  assert.match(all, /"i":0/);
  assert.match(all, /"i":1/);
  assert.match(all, /"id":"t1"/);
});

test('응답 검사: 바꾼 것만 받고, 범위 밖·자막 수 불일치·너무 긴 글·없는 요소는 버린다', () => {
  const r = parseAiEdit(
    '```json\n' +
      JSON.stringify({
        summary: '짧게 다듬었어요',
        scenes: [
          {
            i: 0,
            headline: '라떼 한 잔 4,500원',
            captions: ['라떼 등장', '4,500원'],
            keywords: ['4,500원'],
            motion: 'slide',
            transition: 'wipe',
            layers: [
              { id: 't1', text: '오늘 하루만' },
              { id: 'zz', text: '없음' },
            ],
          },
          { i: 1, headline: '원두', captions: ['하나', '둘'], body: '가'.repeat(200) },
          { i: 5, headline: '범위 밖' },
        ],
      }) +
      '\n```',
    doc(),
    'all'
  );
  assert.equal(r.summary, '짧게 다듬었어요');
  assert.deepEqual(r.scenes, [
    {
      i: 0,
      headline: '라떼 한 잔 4,500원',
      captions: ['라떼 등장', '4,500원'],
      keywords: ['4,500원'],
      motion: 'slide',
      transition: 'wipe',
      layers: [{ id: 't1', text: '오늘 하루만' }],
    },
  ]);
  assert.ok(r.dropped.some(d => /자막\(개수/.test(d)));
  assert.ok(r.dropped.some(d => /본문/.test(d)));
  assert.ok(r.dropped.some(d => /범위 밖/.test(d)));
  assert.ok(r.dropped.some(d => /글자 요소/.test(d)));
  // 한 장면 범위면 다른 장면 제안은 버린다
  assert.equal(
    parseAiEdit(JSON.stringify({ scenes: [{ i: 0, headline: '바뀜' }] }), doc(), 1).scenes.length,
    0
  );
  assert.throws(() => parseAiEdit('그냥 글', doc(), 'all'), /찾지 못했습니다/);
});

test('적용: 자막 시간은 그대로, 글·움직임·전환·요소 글만 바뀌고 문서는 유효하다', () => {
  const p = parseAiEdit(
    JSON.stringify({
      scenes: [
        {
          i: 0,
          captions: ['하나', '둘'],
          motion: 'none',
          transition: 'slide',
          layers: [{ id: 't1', text: '바뀐 라벨' }],
        },
      ],
    }),
    doc(),
    0
  );
  const next = applyAiEdit(doc(), p);
  assert.deepEqual(next.scenes[0].captions, [
    { start: 0, end: 1, text: '하나' },
    { start: 1, end: 2, text: '둘' },
  ]);
  assert.equal(next.scenes[0].motion, 'none');
  assert.equal(next.scenes[0].transition, 'slide');
  assert.equal((next.scenes[0].layers![0] as { text: string }).text, '바뀐 라벨');
  assert.deepEqual(next.scenes[1], doc().scenes[1]);
  validateVideoDoc(next);
});

test('편집기 동작: 하루 횟수 한도에 넣지 않고(유비 요청 10/23), 요청마다 사용 기록을 남기며, 실패도 기록한다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-ai-edit-'));
  process.env.CORA_DATA_DIR = root;
  const prev = process.env.CORA_DAILY_AI_CALLS;
  process.env.CORA_DAILY_AI_CALLS = '2';
  const s = new CoraStore(':memory:'),
    u = s.signup('ai-edit@synthetic.test', 'synthetic-password');
  try {
    let calls = 0;
    const ok = {
      tts: syntheticTts(),
      generate: async (prompt: string) => {
        calls++;
        assert.match(prompt, /영상 전체/);
        return {
          text: JSON.stringify({ summary: '다듬음', scenes: [{ i: 1, headline: '갓 볶은 원두' }] }),
        };
      },
    };
    const r = (await editorAction(
      s,
      u.id,
      { action: 'ai-edit', doc: doc(), scope: 'all', instruction: '제목을 더 구체적으로' },
      ok
    )) as { proposal: { scenes: unknown[] }; usage: { used: number; limit: number } };
    assert.deepEqual(r.proposal.scenes, [{ i: 1, headline: '갓 볶은 원두' }]);
    assert.equal(r.usage.used, 0, '하루 횟수에 들지 않는다');
    assert.equal(r.usage.limit, 2);
    assert.equal(calls, 1);
    const bad = {
      tts: syntheticTts(),
      generate: async () => {
        throw new Error('AI 요청에 실패했습니다.');
      },
    };
    await assert.rejects(
      editorAction(s, u.id, { action: 'ai-edit', doc: doc(), scope: 0, instruction: '짧게' }, bad),
      /실패/
    );
    assert.equal(s.generationCount(u.id), 0, '실패도 하루 횟수에는 들지 않는다');
    for (let k = 0; k < 3; k++)
      await editorAction(
        s,
        u.id,
        { action: 'ai-edit', doc: doc(), scope: 'all', instruction: '짧게' },
        ok
      );
    assert.equal(calls, 4, '한도(2회)를 넘어도 계속 쓸 수 있다');
    const runs = s
      .module('test-db', db => db)
      .prepare("SELECT data FROM work_items WHERE user_id=? AND kind='run'")
      .all(u.id) as { data: string }[];
    assert.equal(runs.length, 5, '요청마다 사용 기록은 남는다');
    assert.ok(runs.every(r => JSON.parse(r.data).uncounted === true));
    // 다른 AI 기능은 그대로 하루 한도를 쓴다.
    s.reserveGeneration(u.id, null, '다른 AI', {});
    s.reserveGeneration(u.id, null, '다른 AI', {});
    assert.throws(() => s.reserveGeneration(u.id, null, '다른 AI', {}), /CALL_LIMIT/);
    await assert.rejects(
      editorAction(s, u.id, { action: 'ai-edit', doc: doc(), scope: 9, instruction: '짧게' }, ok),
      /범위/
    );
    await assert.rejects(
      editorAction(s, u.id, { action: 'ai-edit', doc: doc(), scope: 'all', instruction: ' ' }, ok),
      /1,500자/
    );
  } finally {
    s.close();
    if (prev === undefined) delete process.env.CORA_DAILY_AI_CALLS;
    else process.env.CORA_DAILY_AI_CALLS = prev;
    await rm(root, { recursive: true, force: true });
  }
});

test('AI로 수정: 요청에 전환이 없으면 AI가 끼워 넣은 전환 바꾸기는 버린다(요청하면 받는다)', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-ai-trans-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('ai-trans@synthetic.test', 'synthetic-password');
  try {
    const gen = {
      tts: syntheticTts(),
      generate: async () => ({
        text: JSON.stringify({
          summary: '다듬음',
          scenes: [
            { i: 0, headline: '라떼 한 잔', transition: 'wipe' },
            { i: 1, transition: 'zoom' },
          ],
        }),
      }),
    };
    const plain = (await editorAction(
      s,
      u.id,
      { action: 'ai-edit', doc: doc(), scope: 'all', instruction: '제목을 더 짧게' },
      gen
    )) as { proposal: { scenes: { i: number; transition?: string }[]; dropped: string[] } };
    assert.deepEqual(plain.proposal.scenes, [{ i: 0, headline: '라떼 한 잔' }]);
    assert.ok(plain.proposal.dropped.some(d => /전환 2곳/.test(d)));
    const asked = (await editorAction(
      s,
      u.id,
      { action: 'ai-edit', doc: doc(), scope: 'all', instruction: '장면 흐름과 전환 다듬기' },
      gen
    )) as { proposal: { scenes: { transition?: string }[] } };
    assert.equal(asked.proposal.scenes[0].transition, 'wipe');
    assert.match(aiEditPrompt(doc(), 'all', 'x'), /전환·트랜지션이 직접 들어 있을 때만/);
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});
