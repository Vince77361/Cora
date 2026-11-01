// 11/2 사용자 요청: 음성(TTS)을 타임라인 '음성' 줄에 따로 두고 장면마다 목소리·빠르기를 고른다.
// 자막과 낭독 문장은 꼭 같을 필요가 없다: 자막을 따로 고쳤으면 MP4에서도 그 글을 그대로 쓰고 시간만 음성에 맞춘다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import { sceneVoice, followsNarration, captionsForSpeech, voiceSpan } from '../utils/voice-track';

const scene = (o: Partial<VideoScene> = {}): VideoScene => ({
  id: 's1',
  headline: '',
  body: '',
  captions: [],
  narration: '',
  motion: 'none',
  seconds: 4,
  ...o,
});
const doc = (scenes: VideoScene[], o: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '책방',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes,
  ...o,
});

test('장면마다 목소리·빠르기를 저장하고, 범위 밖이면 막는다', () => {
  const two = [scene(), scene({ id: 's2' })];
  const ok = validateVideoDoc(
    doc([{ ...two[0], voice: { name: 'nova', speed: 1.2 } } as VideoScene, two[1]])
  );
  assert.deepEqual(ok.scenes[0].voice, { name: 'nova', speed: 1.2 });
  assert.equal(ok.scenes[1].voice, undefined);
  assert.throws(
    () =>
      validateVideoDoc(
        doc([{ ...two[0], voice: { name: 'nova', speed: 2 } } as VideoScene, two[1]])
      ),
    /1번 장면.*0\.7~1\.3배/
  );
});

test('장면 목소리가 없으면 영상 전체 목소리를 따른다', () => {
  const d = doc([scene()], { voice: { name: 'alloy', speed: 1.15 } });
  assert.deepEqual(sceneVoice(d, d.scenes[0]), { name: 'alloy', speed: 1.15 });
  assert.deepEqual(sceneVoice(d, scene({ voice: { name: 'echo', speed: 0.9 } })), {
    name: 'echo',
    speed: 0.9,
  });
  assert.equal(sceneVoice(doc([scene()]), scene()), undefined);
});

test('자막이 낭독 문장을 그대로 나눈 것이면 낭독을 따른다(별표·띄어쓰기·문장부호는 무시)', () => {
  const s = scene({
    narration: '가을 *롱슬리브*, 또 무지색만 샀지?',
    captions: [
      { start: 0, end: 1, text: '가을 롱슬리브,' },
      { start: 1, end: 2, text: '또 무지색만 샀지' },
    ],
  });
  assert.equal(followsNarration(s), true);
  assert.equal(followsNarration(scene({ narration: '안녕', captions: [] })), true);
  assert.equal(
    followsNarration({ ...s, captions: [{ start: 0, end: 2, text: '무지색 말고 이거' }] }),
    false
  );
});

test('따로 쓴 자막은 글을 그대로 두고 음성이 말하는 구간에 글 길이 비율로 놓는다', () => {
  const s = scene({
    narration: '가을 롱슬리브, 또 무지색만 샀지?',
    captions: [
      { start: 0, end: 1, text: '무지색은 그만' },
      { start: 1, end: 4, text: '이번엔 색 있는 롱슬리브로 가 보자' },
    ],
  });
  const speech = [{ start: 0.1, end: 2.5, text: '가을 롱슬리브, 또 무지색만 샀지?' }];
  const out = captionsForSpeech(s, speech);
  assert.deepEqual(
    out.map(c => c.text),
    ['무지색은 그만', '이번엔 색 있는 롱슬리브로 가 보자']
  );
  assert.equal(out[0].start, 0.1);
  assert.equal(out[1].end, 2.5);
  assert.equal(out[0].end, out[1].start);
  assert.ok(out[0].end - out[0].start < out[1].end - out[1].start);
});

test('낭독을 따르는 자막은 음성 자막을 그대로 쓴다', () => {
  const s = scene({ narration: '또 샀지?', captions: [{ start: 0, end: 4, text: '또 샀지?' }] });
  const speech = [{ start: 0, end: 1.2, text: '또 샀지?' }];
  assert.deepEqual(captionsForSpeech(s, speech), speech);
});

test('음성 블록은 말 시작부터 끝 여유 앞까지, 음성이 없으면 없다', () => {
  assert.deepEqual(voiceSpan(scene({ narration: '또 샀지?', lead: 0.5, hold: 1, seconds: 4 })), {
    start: 0.5,
    end: 3,
  });
  assert.deepEqual(voiceSpan(scene({ narration: '또 샀지?', seconds: 2.4 })), {
    start: 0,
    end: 2.4,
  });
  assert.equal(voiceSpan(scene()), null);
  assert.deepEqual(voiceSpan(scene({ voiceTake: { file: 'take-12345678.wav', seconds: 2 } })), {
    start: 0,
    end: 4,
  });
});

test('렌더: 따로 쓴 자막은 글 그대로, 장면 목소리로 읽는다', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = (await import('node:path')).default;
  const { renderSceneVideo } = await import('../render/scene-video');
  const { syntheticTts } = await import('../render/tts');
  const root = await mkdtemp(path.join(tmpdir(), 'cora-voice-track-'));
  const syn = syntheticTts(),
    voices: (string | undefined)[] = [];
  const tts = {
    ...syn,
    synthesize: (t: string, f: string, o?: { voice?: string; speed?: number }) => {
      voices.push(o?.voice);
      return syn.synthesize(t, f, o);
    },
  } as typeof syn;
  try {
    const d = doc(
      [
        scene({
          narration: '첫 문장입니다.',
          captions: [{ start: 0, end: 2, text: '따로 쓴 자막' }],
          voice: { name: 'nova', speed: 1 },
        }),
        scene({ id: 's2', narration: '둘째 문장입니다.', captions: [] }),
      ],
      { voice: { name: 'alloy', speed: 1 } }
    );
    const r = await renderSceneVideo(d, { dir: root, tts, preview: true });
    assert.deepEqual(
      r.scenes[0].captions.map(c => c.text),
      ['따로 쓴 자막']
    );
    assert.deepEqual(
      r.scenes[1].captions.map(c => c.text),
      ['둘째 문장입니다.']
    );
    assert.deepEqual(voices, ['nova', 'alloy']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
