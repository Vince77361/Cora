// 내 목소리로 낭독: 녹음 파일을 장면 낭독으로 쓰면 장면 길이·자막이 녹음 길이를 따르고, AI 음성 글자 수에서 빠진다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CoraStore } from '@/lib/db/store';
import { editorAction } from '../services/editor-service';
import { syntheticTts } from '../render/tts';
import { saveAudio } from '@/features/video/services/audio';
import { validateVideoDoc, VOICE_TAKE_LICENSE } from '../utils/scene-doc';

test('녹음 검사: 파일 이름·길이', () => {
  const base = {
    ratio: '9:16',
    font: 'pretendard',
    brand: 'b',
    accent: '#205b4a',
    captionStyle: 'basic',
    transition: 'cut',
    scenes: [1, 2].map(i => ({
      id: 's' + i,
      headline: '',
      body: '',
      captions: [],
      narration: '안녕하세요',
      motion: 'none',
      seconds: 3,
    })),
  };
  assert.equal(
    validateVideoDoc({
      ...base,
      scenes: [
        { ...base.scenes[0], voiceTake: { file: 'abcdef12-3456.wav', seconds: 2.5 } },
        base.scenes[1],
      ],
    }).scenes[0].voiceTake!.seconds,
    2.5
  );
  assert.throws(
    () =>
      validateVideoDoc({
        ...base,
        scenes: [
          { ...base.scenes[0], voiceTake: { file: '../etc/passwd', seconds: 2 } },
          base.scenes[1],
        ],
      }),
    /내 목소리 녹음/
  );
  assert.throws(
    () =>
      validateVideoDoc({
        ...base,
        scenes: [
          { ...base.scenes[0], voiceTake: { file: 'abcdef12.wav', seconds: 99 } },
          base.scenes[1],
        ],
      }),
    /30초 이하/
  );
});
test('녹음한 장면은 녹음 길이로 렌더된다', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cora-voice-'));
  process.env.CORA_DATA_DIR = root;
  const s = new CoraStore(':memory:'),
    u = s.signup('voice@synthetic.test', 'synthetic-password'),
    deps = { tts: syntheticTts() };
  try {
    const wav = path.join(root, 'take.wav');
    spawnSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2.5',
      '-ar',
      '24000',
      '-ac',
      '1',
      wav,
    ]);
    const audio = await saveAudio(u.id, {
      name: '내 목소리 · 1번 장면',
      license: VOICE_TAKE_LICENSE,
      data: (await readFile(wav)).toString('base64'),
    });
    const { doc } = (await editorAction(
      s,
      u.id,
      {
        action: 'create',
        templateId: 'narrated-scenes',
        title: '녹음',
        values: { brand: 'b' },
        groups: {
          beats: [
            { narration: '첫 문장입니다. 둘째 문장입니다.' },
            { narration: '둘째 장면입니다.' },
          ],
        },
        music: false,
      },
      deps
    )) as unknown as {
      doc: { meta: { id: string; version: number }; doc: { scenes: Record<string, unknown>[] } };
    };
    const next = {
      ...doc.doc,
      scenes: doc.doc.scenes.map((x, i) =>
        i === 0 ? { ...x, voiceTake: { file: `${audio.id}.${audio.ext}`, seconds: 2.5 } } : x
      ),
    };
    const saved = (await editorAction(
      s,
      u.id,
      { action: 'save', id: doc.meta.id, expectedVersion: 1, doc: next, note: '녹음' },
      deps
    )) as unknown as { doc: { meta: { version: number } } };
    const r = (await editorAction(
      s,
      u.id,
      {
        action: 'render',
        id: doc.meta.id,
        version: saved.doc.meta.version,
        kind: 'preview',
        confirm: true,
      },
      deps
    )) as unknown as { scenes: { seconds: number; captions: { start: number; end: number }[] }[] };
    assert.equal(r.scenes[0].seconds, 2.95);
    assert.equal(r.scenes[0].captions.length, 2);
    assert.ok(r.scenes[0].captions[0].start >= 0.1);
    assert.ok(r.scenes[0].captions.at(-1)!.end <= 2.65);
  } finally {
    s.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('목소리 설정은 실제로 쓸 때만 읽는다(키가 없어도 저장 같은 요청은 막지 않음)', async () => {
  const { lazyTts } = await import('../render/tts');
  const t = lazyTts({ CORA_TTS: 'openai' });
  assert.throws(() => t.id, /CORA_OPENAI_API_KEY/);
  assert.equal(lazyTts({ CORA_TTS: 'synthetic' }).id, 'synthetic');
});
