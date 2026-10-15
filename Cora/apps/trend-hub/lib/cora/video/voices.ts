/** OpenAI TTS voices (F041). Kept free of Node imports so the editor page can list them. */
export const OPENAI_VOICES=['alloy','ash','ballad','coral','echo','fable','nova','onyx','sage','shimmer'] as const;
export type OpenAiVoice=(typeof OPENAI_VOICES)[number];
