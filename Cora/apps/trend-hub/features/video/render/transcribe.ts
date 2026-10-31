// 발음 검사용 받아 적기(교수님 숏츠 engine.transcribe: Whisper). 서버 전용.
// 우리 음성이 OpenAI라 같은 키로 OpenAI 받아 적기를 쓴다. 16kHz 모노 mp3로 줄여 보낸다.
import { readFile, rm } from 'node:fs/promises';
import { run, ffmpegBin } from '@/features/video/services/ffmpeg';

export type Transcriber = (wav: string) => Promise<string>;
export const OPENAI_TRANSCRIBE_MODEL = 'gpt-4o-mini-transcribe';

export function openaiTranscriber({
  apiKey,
  model = OPENAI_TRANSCRIBE_MODEL,
  transport = fetch,
}: {
  apiKey: string;
  model?: string;
  transport?: typeof fetch;
}): Transcriber {
  return async wav => {
    const small = wav.replace(/\.wav$/, '') + '.check.mp3';
    await run(
      ffmpegBin(),
      ['-v', 'error', '-y', '-i', wav, '-ac', '1', '-ar', '16000', '-b:a', '48k', small],
      { timeoutMs: 60000, failMessage: '발음 검사용 음성을 만들지 못했습니다.' }
    );
    try {
      const form = new FormData();
      form.append('model', model);
      form.append('language', 'ko');
      form.append(
        'file',
        new Blob([new Uint8Array(await readFile(small))], { type: 'audio/mpeg' }),
        'sentence.mp3'
      );
      let r: Response;
      try {
        r = await transport('https://api.openai.com/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey },
          body: form,
          signal: AbortSignal.timeout(60000),
          redirect: 'error',
        });
      } catch {
        throw new Error('발음 검사 요청이 중단되었습니다.');
      }
      if (!r.ok) throw new Error(`발음 검사에 실패했습니다(상태 ${r.status}).`);
      const v = (await r.json()) as { text?: unknown };
      return typeof v.text === 'string' ? v.text.trim() : '';
    } finally {
      await rm(small, { force: true });
    }
  };
}
/** 실제 음성(openai)일 때만, CORA_TTS_VERIFY=0이 아니면 켠다(교수님 기본값처럼 켜짐). */
export function transcriberFromEnv(
  env: Record<string, string | undefined> = process.env
): Transcriber | undefined {
  if (env.CORA_TTS !== 'openai' || env.CORA_TTS_VERIFY === '0' || !env.CORA_OPENAI_API_KEY?.trim())
    return undefined;
  return openaiTranscriber({
    apiKey: env.CORA_OPENAI_API_KEY.trim(),
    model: env.CORA_OPENAI_TRANSCRIBE_MODEL?.trim() || OPENAI_TRANSCRIBE_MODEL,
  });
}
