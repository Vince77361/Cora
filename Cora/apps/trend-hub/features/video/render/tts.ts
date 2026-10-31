// 내레이션 음성(합성 무음 또는 OpenAI TTS)을 만드는 서버 전용 코드.
import { writeFile } from 'node:fs/promises';
import { estimateNarrationSeconds } from '@/features/video/utils/narration';

/**
 * D98 내레이션 장면의 음성. 문장마다 WAV 길이가 장면과 자막 시각을 정한다.
 * `synthetic`(기본값, 시험·로컬 작업)은 예상 읽기 시간만큼의 무음을 쓰고 네트워크 호출을 하지 않는다.
 * `openai`는 서버에 CORA_TTS=openai와 CORA_OPENAI_API_KEY가 모두 있을 때만 쓴다.
 */
export interface TtsResult {
  file: string;
  seconds: number;
}
export interface TtsOptions {
  voice?: string;
  speed?: number;
  /** 읽는 방식 지시(gpt-4o-mini-tts). 발음 검사에서 다시 만들 때 또박또박 읽게 한다. */
  instructions?: string;
}
export interface TtsProvider {
  id: 'openai' | 'synthetic';
  synthesize(text: string, out: string, o?: TtsOptions): Promise<TtsResult>;
}
import { OPENAI_VOICES } from '@/features/video/utils/voices';
export { OPENAI_VOICES };
export const OPENAI_TTS_MODEL = 'gpt-4o-mini-tts';
const RATE = 24000,
  MAX_INPUT = 1000,
  MAX_BYTES = 20 * 1024 * 1024;

export function silentWav(seconds: number) {
  const samples = Math.max(1, Math.round(seconds * RATE)),
    data = samples * 2,
    b = Buffer.alloc(44 + data);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + data, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(data, 40);
  return b;
}
/** RIFF 헤더에서 길이를 구한다: 데이터 조각 크기 / 초당 바이트. 크기를 모르는 스트리밍 WAV는 있는 바이트를 쓴다. */
export function wavSeconds(buf: Buffer) {
  if (
    buf.length < 44 ||
    buf.toString('latin1', 0, 4) !== 'RIFF' ||
    buf.toString('latin1', 8, 12) !== 'WAVE'
  )
    throw new Error('WAV 음성 파일 형식이 아닙니다.');
  let off = 12,
    byteRate = 0;
  while (off + 8 <= buf.length) {
    const id = buf.toString('latin1', off, off + 4),
      size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') byteRate = buf.readUInt32LE(off + 16);
    if (id === 'data') {
      if (!byteRate) break;
      const present = buf.length - off - 8,
        bytes = size === 0xffffffff || size > present ? present : size;
      return bytes / byteRate;
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV 음성 파일 형식이 아닙니다.');
}
const clean = (text: string) => {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('낭독 문장이 비어 있습니다.');
  if (t.length > MAX_INPUT) throw new Error(`낭독 문장은 ${MAX_INPUT}자 이내입니다.`);
  return t;
};

export function syntheticTts(): TtsProvider {
  return {
    id: 'synthetic',
    async synthesize(text, out, o = {}) {
      const t = clean(text),
        speed = o.speed ?? 1;
      const seconds = Math.max(0.6, estimateNarrationSeconds(t) / speed);
      await writeFile(out, silentWav(seconds));
      return { file: out, seconds: wavSeconds(silentWav(seconds)) };
    },
  };
}

export function openaiTts({
  apiKey,
  model = OPENAI_TTS_MODEL,
  transport = fetch,
}: {
  apiKey: string;
  model?: string;
  transport?: typeof fetch;
}): TtsProvider {
  return {
    id: 'openai',
    async synthesize(text, out, o = {}) {
      const input = clean(text),
        voice = o.voice ?? 'alloy',
        speed = o.speed ?? 1;
      if (!(OPENAI_VOICES as readonly string[]).includes(voice))
        throw new Error('지원하지 않는 목소리입니다: ' + OPENAI_VOICES.join(', '));
      if (!(speed >= 0.5 && speed <= 2)) throw new Error('말 속도는 0.5~2배입니다.');
      let r: Response;
      try {
        r = await transport('https://api.openai.com/v1/audio/speech', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            input,
            voice,
            response_format: 'wav',
            speed,
            ...(o.instructions ? { instructions: o.instructions.slice(0, 300) } : {}),
          }),
          signal: AbortSignal.timeout(60000),
          redirect: 'error',
        });
      } catch {
        throw new Error('음성 합성 요청이 중단되었습니다. 자동으로 다시 요청하지 않았습니다.');
      }
      // 제공자 메시지에는 요청 내용이나 키 일부가 들어 있을 수 있어 그대로 전달하지 않는다.
      if (!r.ok)
        throw new Error(
          `음성 합성에 실패했습니다(상태 ${r.status}). 서버의 음성 설정과 사용 한도를 확인해 주세요.`
        );
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > MAX_BYTES) throw new Error('음성 파일이 너무 큽니다.');
      const seconds = wavSeconds(buf);
      await writeFile(out, buf);
      return { file: out, seconds };
    },
  };
}

/** 목소리 설정을 실제로 쓸 때(렌더·미리 듣기) 읽는다. 키가 없어도 저장·AI 검수 같은 다른 요청은 막지 않는다. */
export function lazyTts(env: Record<string, string | undefined> = process.env): TtsProvider {
  let real: TtsProvider | null = null;
  const get = () => (real ??= ttsFromEnv(env));
  return {
    get id() {
      return get().id;
    },
    synthesize: (text, out, o) => get().synthesize(text, out, o),
  };
}
export function ttsFromEnv(env: Record<string, string | undefined> = process.env): TtsProvider {
  const mode = env.CORA_TTS ?? 'synthetic';
  if (mode === 'synthetic') return syntheticTts();
  if (mode !== 'openai') throw new Error('CORA_TTS는 synthetic 또는 openai입니다.');
  if (!env.CORA_OPENAI_API_KEY?.trim())
    throw new Error('CORA_TTS=openai에는 서버 환경변수 CORA_OPENAI_API_KEY가 필요합니다.');
  return openaiTts({
    apiKey: env.CORA_OPENAI_API_KEY.trim(),
    model: env.CORA_OPENAI_TTS_MODEL?.trim() || OPENAI_TTS_MODEL,
  });
}
