// 최종 합치기(11/1 데모 서버 512MB): 실제 음성(소리 크기 맞추기)은 소리만 먼저 따로 만들고, 그림은 다시 인코딩하지 않고 붙인다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { renderSceneVideo } from '../render/scene-video';
import { wavSeconds, type TtsProvider } from '../render/tts';
import { probe, run, ffmpegBin } from '@/features/video/services/ffmpeg';
import type { VideoDoc } from '../utils/scene-doc';

test('실제 음성이 있는 렌더: 소리 파일을 먼저 만들고, 최종 MP4에 그림·소리·자막 트랙이 모두 들어간다', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cora-merge-'));
  try {
    const tone = path.join(dir, 'tone.wav');
    await run(
      ffmpegBin(),
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-ar',
        '24000',
        '-ac',
        '1',
        tone,
      ],
      { failMessage: 'tone' }
    );
    const tts: TtsProvider = {
      id: 'openai',
      async synthesize(_t, out) {
        await writeFile(out, await readFile(tone));
        return { file: out, seconds: wavSeconds(await readFile(tone)) };
      },
    };
    const d: VideoDoc = {
      ratio: '9:16',
      font: 'pretendard',
      brand: '샘플',
      accent: '#205b4a',
      captionStyle: 'yellow',
      transition: 'cut',
      subtitleTrack: { lang: 'kor' },
      scenes: [
        {
          id: 'a',
          headline: '하나',
          body: '',
          captions: [],
          narration: '첫 문장이에요.',
          motion: 'none',
          seconds: 2,
        },
        {
          id: 'b',
          headline: '둘',
          body: '',
          captions: [],
          narration: '둘째 문장이에요.',
          motion: 'none',
          seconds: 2,
        },
      ],
    } as VideoDoc;
    const r = await renderSceneVideo(d, { dir, tts, preview: true });
    assert.ok((await stat(path.join(dir, 'audio.m4a'))).size > 0, '소리를 먼저 따로 만든다');
    const p = await probe(r.file);
    assert.ok(p.hasVideo && p.hasAudio, '그림과 소리');
    assert.deepEqual(p.subtitleLanguages, ['kor']);
    assert.ok(Math.abs(p.duration - r.seconds) < 0.3, `길이 ${p.duration} / ${r.seconds}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
