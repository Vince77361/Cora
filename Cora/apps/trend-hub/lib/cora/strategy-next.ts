import {
  questions,
  diagnose,
  type StrategyDraft,
  type StrategyBrief,
  type Proposal,
} from './strategy-model';
export type NextTask = {
  id: string;
  title: string;
  reason: string;
  target: 'concept' | 'knowledge' | 'account' | 'brief' | 'prepare' | 'campaign' | 'recovery';
  required: boolean;
  question?: number;
};
/** Operational prerequisites, not a growth prediction or an AI judgement. Never fetches or mutates. */
export function strategyNext(input: {
  draft: StrategyDraft;
  profileVersion: number;
  brandVersion: number;
  proposal: Proposal | null;
  brief: StrategyBrief | undefined;
  unsaved: boolean;
  recovery: boolean;
}): NextTask[] {
  const out: NextTask[] = [];
  if (input.recovery)
    out.push({
      id: 'recovery',
      title: '남은 입력 임시 보관본 확인',
      reason:
        '이전에 입력한 내용이 남아 있습니다. 복구하거나 현재 저장본을 유지할지 먼저 결정하세요.',
      target: 'recovery',
      required: true,
    });
  else if (input.unsaved)
    out.push({
      id: 'unsaved',
      title: '수정 중인 입력 저장·검토',
      reason:
        '현재 화면의 변경이 저장본과 다릅니다. 저장하기 전에는 확정된 제작 방향에 적용되지 않습니다.',
      target: 'recovery',
      required: true,
    });
  const missing = questions
    .map((q, i) => ({ q, i }))
    .filter(({ q }) => !input.draft.answers[q.key].trim());
  if (missing.length)
    out.push({
      id: 'direction',
      title: `운영 방향 ${missing.length}개 작성`,
      reason: `다음 질문: ${missing[0].q.title}`,
      target: 'concept',
      question: missing[0].i,
      required: true,
    });
  const facts = input.draft.knowledge.filter(x => x.enabled && x.text.length >= 10);
  if (!facts.length)
    out.push({
      id: 'facts',
      title: '제작에 사용할 사실 자료 선택',
      reason:
        'AI 제안과 실제 정보를 구분하기 위해 검토한 원문을 하나 이상 저장·선택하세요. URL·텍스트·PDF를 가져오거나 직접 붙여 넣을 수 있습니다.',
      target: 'knowledge',
      required: true,
    });
  const current =
    !!input.brief &&
    input.brief.profileVersion === input.profileVersion &&
    input.brief.brandVersion === input.brandVersion &&
    JSON.stringify(input.brief.proposal) === JSON.stringify(input.proposal);
  if (!missing.length && facts.length && !input.unsaved && !input.recovery) {
    if (!current)
      out.push({
        id: 'brief',
        title: input.brief ? '바뀐 방향으로 브리프 다시 확정' : '첫 운영 브리프 검토·확정',
        reason: input.brief
          ? '현재 자료·운영 방향·브랜드 규칙 또는 시리즈가 이전 확정본과 다릅니다. 이전 콘텐츠와 브리프는 그대로 보존됩니다.'
          : '운영 목표와 확인한 자료를 제작에 사용할 한 버전으로 확정하세요. AI 시리즈 제안 없이도 확정할 수 있습니다.',
        target: 'brief',
        required: true,
      });
    else
      out.push({
        id: 'prepare',
        title: '만들 콘텐츠의 기획 선택',
        reason: `브리프 v${input.brief!.version}과 현재 브랜드 규칙이 일치합니다. 독자 질문·구성·출처를 다듬고 선택한 기획 버전으로 제작하세요. 반복 제작 설정과 자동 실행은 별개입니다.`,
        target: 'campaign',
        required: false,
      });
  }
  if (facts.length && !input.proposal && !input.unsaved && !input.recovery)
    out.push({
      id: 'series',
      title: '자료를 콘텐츠 시리즈로 연결하기',
      reason:
        '선택한 원문과 운영 답변으로 시리즈 후보를 요청하고 제목·형식·이유를 수정할 수 있습니다. 생성에는 공통 호출 한도가 적용됩니다.',
      target: 'concept',
      required: false,
    });
  const snap = input.draft.snapshots[0];
  if (snap) {
    const d = diagnose(snap);
    if (d.measuredCount < 3 || d.engagementRate === null)
      out.push({
        id: 'metrics',
        title: '계정 자료의 비교 가능 범위 확인',
        reason: `참여율 계산에 쓸 수 있는 게시물은 ${d.measuredCount}개입니다. 누락 값·기간·팔로워 관측값을 확인하세요. 자료를 보완하지 않아도 신규 콘텐츠 준비는 할 수 있습니다.`,
        target: 'account',
        required: false,
      });
  }
  if (facts.some(x => x.origin?.truncated))
    out.push({
      id: 'excerpt',
      title: '가져온 자료의 발췌 범위 확인',
      reason:
        '자료 한도 때문에 일부 원문만 저장한 항목이 있습니다. 중요한 사실이 잘렸는지 원본과 대조하세요.',
      target: 'knowledge',
      required: false,
    });
  return out;
}
