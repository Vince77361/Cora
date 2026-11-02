// 11/2 사용자: 자막과 음성(TTS)도 길이를 고칠 수 있게.
// 음성 길이 → 장면 말 빠르기(0.7~1.3배)로 맞춘다. 음성 장면에서 손으로 정한 자막 시간은 MP4에서도 그대로 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateVideoDoc, type VideoDoc, type VideoScene } from '../utils/scene-doc';
import {
  naturalVoiceSeconds,
  setVoiceLength,
  voiceSpan,
  manualCaptions,
  resetCaptionsToVoice,
} from '../utils/voice-track';
import { resizeCaption } from '../utils/timeline';

const NARR = '가을 니트는 두께부터 보면 됨';
const scene = (o: Partial<VideoScene> = {}): VideoScene => ({
  id: 's1',
  headline: '',
  body: '',
  captions: [{ start: 0, end: 2, text: NARR }],
  narration: NARR,
  motion: 'none',
  seconds: 2,
  ...o,
});
const doc = (scenes: VideoScene[], o: Partial<VideoDoc> = {}): VideoDoc => ({
  ratio: '9:16',
  font: 'pretendard',
  brand: '',
  accent: '#205b4a',
  captionStyle: 'basic',
  transition: 'cut',
  scenes,
  ...o,
});

test('음성 길이를 정하면 그 길이에 맞는 말 빠르기(0.05 단위)로 장면 목소리를 바꾼다', () => {
  const nat = naturalVoiceSeconds(NARR);
  const d = doc([scene({ seconds: nat })], { voice: { name: 'alloy', speed: 1 } });
  const slower = setVoiceLength(d, 0, nat / 0.8);
  assert.deepEqual(slower.scenes[0].voice, { name: 'alloy', speed: 0.8 });
  const span = voiceSpan(slower.scenes[0])!;
  assert.ok(Math.abs(span.end - span.start - nat / 0.8) < 0.15, JSON.stringify(span));
  // 범위 밖은 0.7~1.3배에서 멈춘다.
  assert.equal(setVoiceLength(d, 0, nat * 5).scenes[0].voice!.speed, 0.7);
  assert.equal(setVoiceLength(d, 0, 0.1).scenes[0].voice!.speed, 1.3);
  // 기준은 지금 보이는 음성 길이와 빠르기: 1.2배로 3초였으면 1배속 3.6초, 4초로 늘리면 0.9배.
  const measured = doc([scene({ seconds: 3, voice: { name: 'alloy', speed: 1.2 } })]);
  const longer = setVoiceLength(measured, 0, 4).scenes[0];
  assert.equal(longer.voice!.speed, 0.9);
  assert.ok(longer.seconds > 3, '길게 끌면 길어진다');
  // 장면 목소리가 있으면 그 목소리 이름을 지킨다.
  const nova = doc([scene({ seconds: nat, voice: { name: 'nova', speed: 1 } })]);
  assert.equal(setVoiceLength(nova, 0, nat / 1.2).scenes[0].voice!.name, 'nova');
});

test('음성 길이가 바뀌면 자동 자막은 음성 길이에 맞춰 늘고 준다(말 시작·끝 여유는 그대로)', () => {
  const nat = naturalVoiceSeconds(NARR);
  const d = doc([
    scene({
      seconds: 0.5 + nat + 1,
      lead: 0.5,
      hold: 1,
      captions: [{ start: 0.5, end: 0.5 + nat, text: NARR }],
    }),
  ]);
  const s = setVoiceLength(d, 0, nat / 0.8).scenes[0];
  assert.equal(s.lead, 0.5);
  assert.equal(s.hold, 1);
  assert.equal(s.captions[0].start, 0.5);
  assert.ok(Math.abs(s.captions[0].end - (0.5 + nat / 0.8)) < 0.15);
});

test('음성 장면에서 자막 시간을 손으로 바꾸면 수동으로 표시되고, 음성에 다시 맞추기로 되돌린다', () => {
  const d = doc([
    scene({
      seconds: 3,
      captions: [
        { start: 0, end: 1, text: '앞' },
        { start: 1, end: 3, text: '뒤' },
      ],
    }),
  ]);
  const moved = manualCaptions(resizeCaption(d, 0, 0, 'end', 0.6), 0);
  assert.equal(moved.scenes[0].captionTiming, 'manual');
  assert.equal(moved.scenes[0].captions[0].end, 0.6);
  assert.equal(validateVideoDoc(moved).scenes[0].captionTiming, 'manual');
  // 음성이 없는 장면은 원래 손으로 정하는 자막이라 표시하지 않는다.
  const silent = doc([scene({ narration: '', seconds: 3 })]);
  assert.equal(manualCaptions(silent, 0).scenes[0].captionTiming, undefined);
  const back = resetCaptionsToVoice(moved, 0).scenes[0];
  assert.equal(back.captionTiming, undefined);
  assert.deepEqual(
    back.captions.map(c => c.text),
    [NARR]
  );
  assert.equal(back.captions[back.captions.length - 1].end, voiceSpan(back)!.end);
});

test('렌더: 손으로 정한 자막 시간은 음성 장면에서도 그대로 쓴다', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const path = (await import('node:path')).default;
  const { renderSceneVideo } = await import('../render/scene-video');
  const { syntheticTts } = await import('../render/tts');
  const root = await mkdtemp(path.join(tmpdir(), 'cora-voice-length-'));
  try {
    const manual = [
      { start: 0.2, end: 0.9, text: '첫 문장' },
      { start: 0.9, end: 1.4, text: '입니다' },
    ];
    const d = doc([
      scene({ narration: '첫 문장입니다.', captions: manual, seconds: 2, captionTiming: 'manual' }),
      scene({ id: 's2', narration: '둘째 문장입니다.', captions: [], seconds: 2 }),
    ]);
    const r = await renderSceneVideo(d, { dir: root, tts: syntheticTts(), preview: true });
    assert.deepEqual(r.scenes[0].captions, manual);
    assert.deepEqual(
      r.scenes[1].captions.map(c => c.text),
      ['둘째 문장입니다.']
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
