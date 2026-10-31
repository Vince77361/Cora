// 고를 수 있는 목소리 목록.
/** OpenAI TTS 목소리 (F041). 편집 페이지가 목록을 보여 줄 수 있게 Node import를 쓰지 않는다. */
export const OPENAI_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
] as const;
export type OpenAiVoice = (typeof OPENAI_VOICES)[number];
