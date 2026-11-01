// 11/1 사용자 요청: AI 사진은 실제로 찍은 사진처럼.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickImagePrompt } from '@/features/photo-planning/utils/quick-image';
import { falImageGenerator } from '@/features/photo-planning/services/prepared-images';

test('영상·카드 사진 지시문은 실제 사진이라고 못 박고 그림체를 막는다', () => {
  for (const target of ['video', 'card'] as const) {
    const p = quickImagePrompt({ description: 'a barista pouring latte art', target });
    assert.match(p, /real photograph/i);
    assert.match(p, /not an illustration/i);
    assert.match(p, /no CGI|no 3D render/i);
  }
});

test('대본이 그림체(일러스트·3D·애니) 화풍을 줘도 사진 화풍으로 바꾼다', () => {
  const p = quickImagePrompt({
    description: 'a barista pouring latte art',
    target: 'video',
    style: 'flat vector illustration, pastel 3D render',
  });
  assert.doesNotMatch(p, /flat vector illustration/);
  assert.match(p, /candid/i);
  const keep = quickImagePrompt({
    description: 'a barista pouring latte art',
    target: 'video',
    style: 'candid iPhone photo, warm window light',
  });
  assert.match(keep, /candid iPhone photo, warm window light/);
});

test('fal에는 사진이 덜 인공적으로 나오는 낮은 guidance(2.8)로 보낸다', async () => {
  const prev = process.env.FAL_KEY;
  process.env.FAL_KEY = 'synthetic-key';
  let body: Record<string, unknown> = {};
  const transport = (async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ images: [] }), { status: 200 });
  }) as unknown as typeof fetch;
  try {
    await falImageGenerator('p', new AbortController().signal, transport).catch(() => {});
    assert.equal(body.guidance_scale, 2.8);
  } finally {
    process.env.FAL_KEY = prev;
  }
});
