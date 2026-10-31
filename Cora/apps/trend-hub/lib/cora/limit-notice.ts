// D44 상한 도달 안내: 버튼을 막기만 하지 않고 이유와 대안을 문장으로, 다음 행동 링크와 함께 돌려준다.
export interface LimitNotice {
  error: string;
  next?: { label: string; href: string };
}
export function backlogNotice(backlog: number, max: number, count: number): LimitNotice {
  const need = Math.max(1, backlog + count - max);
  return {
    error: `대기 초안 ${backlog}개가 차 있어(한도 ${max}개) 새 초안 ${count}개를 만들 수 없습니다. 결과함에서 ${need}개를 정리하면 다시 만들 수 있습니다.`,
    next: { label: '결과함 열기', href: '/prepare' },
  };
}
export const callLimitNotice = (): LimitNotice => ({
  error:
    '오늘 AI 호출 한도에 닿았습니다. 내일 0시(한국 시간)에 다시 만들 수 있고, 하루 한도는 제작 설정에서 바꿀 수 있습니다.',
  next: { label: '제작 설정 열기', href: '/prepare' },
});
/** prepareBatch가 던지는 'BACKLOG_LIMIT:대기:한도:요청' 문자열을 안내로 바꾼다. */
export function limitNoticeFor(message: string): LimitNotice | null {
  const m = /^BACKLOG_LIMIT:(\d+):(\d+):(\d+)$/.exec(message);
  if (m) return backlogNotice(+m[1], +m[2], +m[3]);
  if (message === 'CALL_LIMIT') return callLimitNotice();
  return null;
}
/** D133 공유받은 브랜드에서 꺼진 버튼들의 공통 사유(버튼마다 같은 문장을 반복하지 않는다). */
export const OWNER_ONLY_NOTE = {
  preparation:
    '공유받은 브랜드예요. 제작 설정·자동 실행·묶음 준비·브랜드 기억은 소유자만 바꿀 수 있어 그 버튼은 꺼져 있어요. 초안 고치기와 검토는 할 수 있어요.',
  campaign:
    '공유받은 브랜드예요. 기획 후보 저장·선택·제작 요청은 소유자만 할 수 있어 그 버튼은 꺼져 있어요. 기획과 이력은 볼 수 있어요.',
} as const;
