// 음성 원고 다듬기(교수님 speech_text.py): 숫자 한글 읽기·발음 사전·일치율, 음성에만 적용(자막은 그대로), 숏폼 시간.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sino, native, speakable, parsePronounce, matchRatio } from '../utils/speech-text';
import { timeNarration, SHORT_SENTENCE_GAP, SENTENCE_GAP } from '../render/scene-video';
import { silentWav, wavSeconds, type TtsProvider } from '../render/tts';
import { validateVideoDoc } from '../utils/scene-doc';

test('수 읽기: 한자어·고유어', () => {
  assert.equal(sino(1936), '천구백삼십육');
  assert.equal(sino(10000), '만');
  assert.equal(sino(25000), '이만오천');
  assert.equal(sino(0), '영');
  assert.equal(native(3), '세');
  assert.equal(native(25), '스물다섯');
  assert.equal(native(20), '스물');
});

test('음성 원고: 퍼센트·소수, 세는 말은 고유어(19까지, 나이는 99까지), 발음 사전', () => {
  assert.equal(
    speakable('예측은 54%, 실제는 60.8%'),
    '예측은 오십사 퍼센트, 실제는 육십 점 팔 퍼센트'
  );
  assert.equal(speakable('3명이 왔어요'), '세 명이 왔어요');
  assert.equal(speakable('25살 사장님'), '스물다섯 살 사장님');
  assert.equal(speakable('25명이 왔어요'), '이십오 명이 왔어요');
  assert.equal(speakable('라떼 4,500원'), '라떼 사천오백 원');
  assert.equal(speakable('2.5%p 올랐어요'), '이 점 오 퍼센트포인트 올랐어요');
  assert.equal(speakable('AI로 만든 SNS 영상'), '에이아이로 만든 에스엔에스 영상');
  assert.equal(
    speakable('HaruCafe에 오세요', [{ from: 'HaruCafe', to: '하루카페' }]),
    '하루카페에 오세요'
  );
  assert.equal(speakable('FAIR 단어 속 AI는 그대로'), 'FAIR 단어 속 에이아이는 그대로');
});

test('발음 사전 글 읽기와 검사', () => {
  assert.deepEqual(parsePronounce('HaruCafe=하루카페\n\n latte = 라떼 '), [
    { from: 'HaruCafe', to: '하루카페' },
    { from: 'latte', to: '라떼' },
  ]);
  assert.throws(() => parsePronounce('그냥 글'), /1번째 줄/);
  const base = {
    ratio: '9:16',
    font: 'pretendard',
    brand: 'b',
    accent: '#205b4a',
    captionStyle: 'basic',
    transition: 'cut',
    scenes: [
      { id: 'a', headline: '', body: '', captions: [], narration: '', motion: 'zoom', seconds: 3 },
      { id: 'b', headline: '', body: '', captions: [], narration: '', motion: 'zoom', seconds: 3 },
    ],
  };
  assert.deepEqual(
    validateVideoDoc({ ...base, pronounce: [{ from: 'HaruCafe', to: '하루카페' }] }).pronounce,
    [{ from: 'HaruCafe', to: '하루카페' }]
  );
  assert.throws(
    () => validateVideoDoc({ ...base, pronounce: [{ from: '', to: 'x' }] }),
    /발음 사전/
  );
});

test('일치율: 숫자 읽기를 맞춰 비교하고, 영어 이름은 빼고, 빠진 글자만큼 낮아진다', () => {
  assert.equal(matchRatio('세 명이 왔어요', '3명이 왔어요'), 1);
  assert.equal(matchRatio('Landon 54% 사람', '랜던 오십사 퍼센트 사람'), 1);
  assert.ok(matchRatio('오늘은 라떼를 소개합니다', '오늘은 소개합니다') < 0.8);
});

test('음성에는 다듬은 글, 자막은 쓴 글 그대로, 숏폼은 짧은 문장 사이 여백', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-speech-'));
  try {
    const sent: string[] = [];
    const tts: TtsProvider = {
      id: 'synthetic',
      async synthesize(text, out) {
        sent.push(text);
        const b = silentWav(1);
        await writeFile(out, b);
        return { file: out, seconds: wavSeconds(b) };
      },
    };
    const r = await timeNarration('라떼는 4,500원이에요. 3명이 왔어요.', tts, dir, 'v', {
      pronounce: [{ from: '라떼', to: '라테' }],
      gap: SHORT_SENTENCE_GAP,
      tail: 0.3,
    });
    assert.deepEqual(sent, ['라테는 사천오백 원이에요.', '세 명이 왔어요.']);
    assert.deepEqual(
      r.captions.map(c => c.text),
      ['라떼는 4,500원이에요.', '3명이 왔어요.']
    );
    assert.equal(r.captions[1].start, Math.round((1 + SHORT_SENTENCE_GAP) * 100) / 100);
    assert.equal(r.seconds, Math.round((2 + SHORT_SENTENCE_GAP + 0.3) * 100) / 100);
    const long = await timeNarration('하나. 둘.', tts, dir, 'w');
    assert.equal(long.captions[1].start, 1 + SENTENCE_GAP);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('숏폼 음성 앞뒤 무음 자르기: 실제 소리는 남기고 앞뒤 무음만 뺀다(무음뿐이면 원래 것)', async () => {
  const { spawnSync } = await import('node:child_process'),
    { readFile } = await import('node:fs/promises');
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-trim-'));
  try {
    const tone = path.join(dir, 'tone.wav');
    spawnSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-af',
      'adelay=500,apad=pad_dur=0.5',
      '-ar',
      '24000',
      '-ac',
      '1',
      tone,
    ]);
    const tts: TtsProvider = {
      id: 'openai',
      async synthesize(_t, out) {
        await writeFile(out, await readFile(tone));
        return { file: out, seconds: wavSeconds(await readFile(tone)) };
      },
    };
    const r = await timeNarration('한 문장.', tts, dir, 't', { trim: true, tail: 0.3, gap: 0.14 });
    assert.ok(
      r.captions[0].end > 0.85 && r.captions[0].end < 1.15,
      `잘린 길이 ${r.captions[0].end}`
    );
    const silent: TtsProvider = {
      id: 'openai',
      async synthesize(_t, out) {
        const b = silentWav(1.5);
        await writeFile(out, b);
        return { file: out, seconds: 1.5 };
      },
    };
    assert.equal(
      (await timeNarration('무음.', silent, dir, 's', { trim: true })).captions[0].end,
      1.5
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('발음 검사: 90% 미만이면 또박또박 읽기로 최대 3번 다시 만들고, 가장 잘 맞은 것을 쓰며, 끝까지 못 미치면 알린다', async () => {
  const { SPEECH_ATTEMPTS } = await import('../render/scene-video');
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-verify-'));
  try {
    const calls: { text: string; instructions?: string }[] = [];
    const tts: TtsProvider = {
      id: 'openai',
      async synthesize(text, out, o = {}) {
        calls.push({ text, instructions: o.instructions });
        const b = silentWav(1 + calls.length / 10);
        await writeFile(out, b);
        return { file: out, seconds: wavSeconds(b) };
      },
    };
    // 첫 문장: 두 번째 시도에서 맞는다. 둘째 문장: 끝까지 틀린다.
    const heard = [
      '오늘은 소개해요',
      '오늘은 라떼를 소개해요',
      '엉뚱한 말',
      '완전히 다른 말',
      '전혀 다른 말',
    ];
    let k = 0;
    const r = await timeNarration('오늘은 라떼를 소개해요. 4,500원이에요.', tts, dir, 'v', {
      verify: async () => heard[k++],
    });
    assert.equal(calls.length, 2 + SPEECH_ATTEMPTS);
    assert.equal(calls[0].instructions, undefined);
    assert.match(calls[1].instructions!, /또박또박/);
    assert.equal(r.captions[0].end, 1.2, '두 번째 시도(맞은 것)의 길이를 쓴다');
    assert.equal(r.issues.length, 1);
    assert.equal(r.issues[0].sentence, '4,500원이에요.');
    assert.ok(r.issues[0].match < 0.9);
    // 받아 적기가 실패하면 검사 없이 그 음성을 쓴다
    const r2 = await timeNarration('한 문장.', tts, dir, 'w', {
      verify: async () => {
        throw new Error('x');
      },
    });
    assert.equal(r2.issues.length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('받아 적기: 실제 음성·키가 있을 때만 켜고(끄기 CORA_TTS_VERIFY=0), 한국어로 mp3를 보낸다', async () => {
  const { transcriberFromEnv, openaiTranscriber } = await import('../render/transcribe');
  assert.equal(transcriberFromEnv({ CORA_TTS: 'synthetic', CORA_OPENAI_API_KEY: 'k' }), undefined);
  assert.equal(transcriberFromEnv({ CORA_TTS: 'openai' }), undefined);
  assert.equal(
    transcriberFromEnv({ CORA_TTS: 'openai', CORA_OPENAI_API_KEY: 'k', CORA_TTS_VERIFY: '0' }),
    undefined
  );
  assert.equal(
    typeof transcriberFromEnv({ CORA_TTS: 'openai', CORA_OPENAI_API_KEY: 'k' }),
    'function'
  );
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-tr-'));
  try {
    const wav = path.join(dir, 's.wav');
    await writeFile(wav, silentWav(0.5));
    let seen: FormData | null = null;
    const t = openaiTranscriber({
      apiKey: 'synthetic-key',
      transport: (async (url: string, init?: RequestInit) => {
        assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
        seen = init!.body as FormData;
        return new Response(JSON.stringify({ text: ' 세 명이 왔어요 ' }));
      }) as typeof fetch,
    });
    assert.equal(await t(wav), '세 명이 왔어요');
    assert.equal(seen!.get('language'), 'ko');
    assert.equal((seen!.get('file') as File).type, 'audio/mpeg');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
