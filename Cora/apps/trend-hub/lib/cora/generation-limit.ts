/** 계정 전체 최근 24시간 AI 호출 한도(초안·장면·사진·대화 등 모든 AI 요청이 함께 쓴다).
 * 기본 10(교수님 기준). 운영자가 서버 환경변수 CORA_DAILY_AI_CALLS 로 1~1000 사이에서 바꾼다. 브라우저에서는 서버가 보낸 값을 쓴다. */
export const DEFAULT_DAILY_GENERATIONS = 10;
export function dailyGenerationLimit(env: Record<string, string | undefined> = process.env) {
  const n = Number(env.CORA_DAILY_AI_CALLS);
  return Number.isSafeInteger(n) && n >= 1 && n <= 1000 ? n : DEFAULT_DAILY_GENERATIONS;
}
