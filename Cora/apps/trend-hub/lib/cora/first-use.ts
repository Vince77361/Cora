// 작업 16 첫 사용 안내: 브랜드 등록부터 첫 카드 다운로드까지 다섯 단계와 각 단계의 완료 여부.
// 문구는 교수님·유경 확정 전 초안이다(FIRST_USE_DRAFT_NOTE).
export const FIRST_USE_DRAFT_NOTE = '안내 문구는 교수님·유경 확정 전 초안입니다.';
export interface FirstUseInput {
  hasBrand: boolean;
  hasBrief: boolean;
  projectCount: number;
  editedProject: boolean;
  downloaded: boolean;
}
export interface FirstUseStep {
  id: 'brand' | 'brief' | 'draft' | 'edit' | 'download';
  title: string;
  hint: string;
  href: string;
  action: string;
  done: boolean;
}
export function firstUseSteps(v: FirstUseInput): FirstUseStep[] {
  return [
    {
      id: 'brand',
      title: '브랜드 등록',
      hint: '고객사 이름과 색·글꼴을 저장해요. 새 카드의 기본값이 돼요.',
      href: '/studio',
      action: '브랜드 등록하기',
      done: v.hasBrand,
    },
    {
      id: 'brief',
      title: '독자와 목표 정하기',
      hint: '누구에게 무엇을 알릴지 답하고 브리프를 확정해요.',
      href: '/workspace?tab=brief',
      action: '브리프 정하기',
      done: v.hasBrief,
    },
    {
      id: 'draft',
      title: '첫 카드 초안 만들기',
      hint: '자료를 붙여 넣고 방향을 고르면 카드 초안이 생겨요.',
      href: '/studio',
      action: '카드 만들기',
      done: v.projectCount > 0,
    },
    {
      id: 'edit',
      title: '문구 고치고 저장',
      hint: '카드 위 글자를 누르면 입력칸으로 가요. 고친 뒤 작업 저장.',
      href: '/studio?view=library',
      action: '초안 열기',
      done: v.editedProject,
    },
    {
      id: 'download',
      title: 'PNG로 내려받기',
      hint: '편집 화면의 PNG 묶음 내보내기로 카드와 캡션을 받아요.',
      href: '/studio?view=library',
      action: '내려받으러 가기',
      done: v.downloaded,
    },
  ];
}
/** 다음에 할 단계(모두 끝났으면 null). */
export const nextFirstUseStep = (steps: FirstUseStep[]) => steps.find(s => !s.done) ?? null;
export const firstDownloadKey = (userId: string) => `cora-first-download:${userId}`;
export const firstUseHiddenKey = (userId: string) => `cora-first-use-hidden:${userId}`;
