// 내레이션 음성(TTS) 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  syntheticTts,
  openaiTts,
  ttsFromEnv,
  wavSeconds,
  silentWav,
  OPENAI_VOICES,
} from '../render/tts';

async function dir() {
  return mkdtemp(path.join(tmpdir(), 'cora-tts-'));
}

test('무음 WAV 바이트는 자기 길이를 알려 준다', () => {
  assert.equal(Math.round(wavSeconds(silentWav(2.5)) * 100) / 100, 2.5);
  assert.throws(() => wavSeconds(Buffer.from('not a wav')), /WAV/);
});

test('합성 음성은 네트워크 없이 예상 읽기 시간만큼의 무음 파일을 만든다', async () => {
  const d = await dir();
  try {
    const r = await syntheticTts().synthesize(
      '평일 점심, 5분이면 받아 가요.',
      path.join(d, 'a.wav')
    );
    assert(r.seconds >= 1 && r.seconds < 6);
    assert.equal(Math.round(wavSeconds(await readFile(r.file)) * 10), Math.round(r.seconds * 10));
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});

test('OpenAI 음성은 키를 헤더에만 담아 요청하고, WAV 길이가 장면 시각이 된다', async () => {
  const d = await dir();
  const calls: { url: string; init: RequestInit }[] = [];
  const transport = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(silentWav(1.8), { status: 200, headers: { 'content-type': 'audio/wav' } });
  }) as typeof fetch;
  try {
    const r = await openaiTts({ apiKey: 'synthetic-openai-key', transport }).synthesize(
      '라떼 4,500원입니다.',
      path.join(d, 'b.wav'),
      { voice: 'nova', speed: 1.1 }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.openai.com/v1/audio/speech');
    assert.equal(
      new Headers(calls[0].init.headers).get('authorization'),
      'Bearer synthetic-openai-key'
    );
    const body = JSON.parse(String(calls[0].init.body));
    assert.deepEqual(
      {
        input: body.input,
        voice: body.voice,
        response_format: body.response_format,
        speed: body.speed,
      },
      { input: '라떼 4,500원입니다.', voice: 'nova', response_format: 'wav', speed: 1.1 }
    );
    assert.equal(String(calls[0].init.body).includes('synthetic-openai-key'), false);
    assert.equal(Math.round(r.seconds * 10), 18);
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});

test('제공자 오류는 키나 제공자 메시지를 되돌려 주지 않고, 잘못된 목소리나 빈 글은 거절된다', async () => {
  const d = await dir();
  const fail = (async () =>
    new Response(
      JSON.stringify({ error: { message: 'Incorrect API key provided: synthetic-openai-key' } }),
      { status: 401 }
    )) as typeof fetch;
  try {
    await assert.rejects(
      () =>
        openaiTts({ apiKey: 'synthetic-openai-key', transport: fail }).synthesize(
          '안녕하세요.',
          path.join(d, 'c.wav')
        ),
      e =>
        e instanceof Error &&
        !e.message.includes('synthetic-openai-key') &&
        !e.message.includes('Incorrect') &&
        /음성/.test(e.message)
    );
    await assert.rejects(
      () =>
        openaiTts({ apiKey: 'k', transport: fail }).synthesize(
          '안녕하세요.',
          path.join(d, 'd.wav'),
          { voice: 'robot' }
        ),
      /목소리/
    );
    await assert.rejects(() => syntheticTts().synthesize('  ', path.join(d, 'e.wav')), /낭독/);
    assert(OPENAI_VOICES.includes('alloy'));
  } finally {
    await rm(d, { recursive: true, force: true });
  }
});

test('요청하고 키가 있을 때만 OpenAI를 고르고, 아니면 합성 음성을 쓴다', () => {
  assert.equal(ttsFromEnv({}).id, 'synthetic');
  assert.equal(ttsFromEnv({ CORA_TTS: 'openai', CORA_OPENAI_API_KEY: 'k' }).id, 'openai');
  assert.throws(() => ttsFromEnv({ CORA_TTS: 'openai' }), /CORA_OPENAI_API_KEY/);
  assert.throws(() => ttsFromEnv({ CORA_TTS: 'elevenlabs' }), /CORA_TTS/);
});
