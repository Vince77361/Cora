import type { ProductionSettings } from './preparation-model';

export interface ReadinessInput {
  settings: ProductionSettings;
  sources: { id: string; title: string; text: string }[];
  backlog: number;
  calls: number;
  globalCalls: number;
  globalLimit?: number;
  running: boolean;
  unsaved: { brand: boolean; settings: boolean; content: boolean };
}
/** Local explanation of the server's reservation gates; never permission to spend. */
export function preparationReadiness(v: ReadinessInput): string[] {
  const issues: string[] = [];
  if (v.unsaved.brand) issues.push('브랜드 설정을 먼저 저장해 주세요.');
  if (v.unsaved.settings) issues.push('제작 설정을 먼저 저장해 주세요.');
  if (v.unsaved.content) issues.push('편집 중인 콘텐츠를 먼저 저장해 주세요.');
  const selected = v.settings.sourceIds.map(id => v.sources.find(s => s.id === id));
  if (selected.some(s => !s))
    issues.push('보관함에서 없어진 자료가 있습니다. 사용할 소재를 다시 선택해 주세요.');
  const sources = [
    ...(v.settings.material ? [{ title: '브랜드 사실 자료', text: v.settings.material }] : []),
    ...selected.filter((s): s is NonNullable<typeof s> => !!s),
  ];
  if (!sources.length || sources.every(s => s.text.trim().length < 10))
    issues.push('확인 가능한 사실 자료를 10자 이상 입력하거나 보관한 소재를 선택해 주세요.');
  if (sources.reduce((n, s) => n + s.title.length + s.text.length + 4, 0) > 20000)
    issues.push('선택한 원문이 묶음 한도 20,000자를 넘었습니다. 자료를 줄여 주세요.');
  if (v.backlog + v.settings.count > v.settings.maxBacklog)
    issues.push(
      `새 묶음 ${v.settings.count}개를 넣을 재고 여유가 없습니다. 후보를 제외·보관 완료로 정리하거나 재고 한도를 바꿔 저장해 주세요.`
    );
  if (v.calls >= v.settings.dailyCallLimit)
    issues.push(
      '이 브랜드의 최근 24시간 호출 한도에 도달했습니다. 예약이 집계 구간에서 빠진 뒤 다시 준비할 수 있습니다.'
    );
  if (v.globalCalls >= (v.globalLimit ?? 10))
    issues.push(`계정 전체의 최근 24시간 호출 한도 ${v.globalLimit ?? 10}회에 도달했습니다.`);
  if (v.running)
    issues.push('이미 처리 중인 요청이 있습니다. 결과 새로고침으로 상태를 확인해 주세요.');
  return issues;
}
