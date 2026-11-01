// 잘 된 숏폼·롱폼의 특징(2026-10-27 정리) — AI 대본·AI 그림·검수(규칙·AI)가 모두 이 목록을 기준으로 쓴다.
// 근거 단계: measured(교수님 고조회 쇼츠 18건 조사·9건 계측), official(플랫폼 공식 안내), paper(저장소 문헌 L01·L02·L07·L08),
// lab(연구실 먹방·뷰티 데이터), practice(업계 정리, 수치는 참고만). 근거가 문서와 부딪히면 Cora 기능(숏폼 60초 등)을 따른다.
// 자세한 근거와 출처: docs/유비_작업/2026-10-27_성공영상_특징과_AI로직.md

export type RuleScope = 'short' | 'long' | 'both';
export type Evidence = 'measured' | 'official' | 'paper' | 'lab' | 'practice';
export interface SuccessRule {
  id: string;
  scope: RuleScope;
  name: string;
  /** AI 지시문에 그대로 넣는 한 줄(대본·검수). */ rule: string;
  /** AI 그림 지시문에 넣는 영어 한 줄(그림에 해당할 때만). */ image?: string;
  evidence: Evidence[];
  /** 이 규칙을 쓰는 곳. */ used: ('script' | 'image' | 'review' | 'render' | 'editor')[];
}

export const SUCCESS_RULES: SuccessRule[] = [
  // ── 숏폼: 첫 1~3초 ──
  {
    id: 'S1',
    scope: 'short',
    name: '말이 바로 시작',
    rule: '영상이 시작하자마자(0.4초 안) 말이 나온다. 인사·자기소개·배경 설명으로 시작하지 않는다.',
    evidence: ['measured', 'practice'],
    used: ['script', 'review', 'render'],
  },
  {
    id: 'S2',
    scope: 'short',
    name: '첫 문장이 훅',
    rule: '1장 첫 문장은 2.5초 안에 읽히게(사람들은 첫 3초에 넘길지 정한다), 다음 중 하나로 시작한다: 결과를 먼저 보여 주기, 놀라운 숫자, 보는 사람의 고민을 찌르는 질문, 통념 뒤집기.',
    evidence: ['measured', 'official', 'practice'],
    used: ['script', 'review'],
  },
  {
    id: 'S3',
    scope: 'short',
    name: '첫 화면에 제목과 그림',
    rule: '첫 화면부터 위 고정 제목과 그림이 함께 보인다. 소리를 꺼도 무슨 영상인지 알 수 있다.',
    evidence: ['measured', 'official'],
    used: ['script', 'review', 'editor'],
  },
  {
    id: 'S4',
    scope: 'short',
    name: '위 고정 제목 두 줄',
    rule: '제목은 영상 내내 위에 고정되고, 두 줄(한 줄 14자 이내)로 결론이나 호기심을 담는다.',
    evidence: ['measured'],
    used: ['script', 'review'],
  },
  // ── 숏폼: 흐름 ──
  {
    id: 'S5',
    scope: 'short',
    name: '2~3초마다 화면 변화',
    rule: '화면이 2~3초마다 바뀐다: 장면 하나가 한 줄(2~3초)이고 장면마다 새 사진이 나온다. 줄이 길면 같은 순간을 다른 거리에서 찍은 두 번째 사진을 쓴다.',
    image:
      'Also provide a second, closer shot of the same scene (detail, hands, texture) so the edit can cut every 2-3 seconds.',
    evidence: ['measured', 'practice'],
    used: ['script', 'image', 'review', 'render'],
  },
  {
    id: 'S6',
    scope: 'short',
    name: '한 장면 한 메시지',
    rule: '장면마다 메시지는 하나, 한 줄 10~18자. 같은 말을 되풀이하지 않는다.',
    evidence: ['measured'],
    used: ['script', 'review'],
  },
  {
    id: 'S7',
    scope: 'short',
    name: '자막은 늘 켜짐·한 구절씩',
    rule: '모든 말을 자막으로 보여 준다(소리를 끄고 보는 사람). 자막은 한 줄 13자 안 구절로, 흰 글씨에 검은 테두리.',
    evidence: ['measured', 'official'],
    used: ['review', 'render'],
  },
  {
    id: 'S8',
    scope: 'short',
    name: '핵심어 강조',
    rule: '장마다 가장 중요한 말 하나를 *별표*로 감싸 자막에서 노랗게 강조한다. 숫자는 자동으로 강조된다.',
    evidence: ['measured'],
    used: ['script', 'review'],
  },
  {
    id: 'S9',
    scope: 'short',
    name: '구체적인 말과 비교 숫자',
    rule: '추상적인 말 대신 실제 대상·행동·상황을 쓰고, 숫자는 비교 대상과 함께 쓴다(예: 예측은 54%, 실제는 60.8%).',
    evidence: ['paper', 'measured'],
    used: ['script', 'review'],
  },
  {
    id: 'S10',
    scope: 'short',
    name: '놀라움·쓸모',
    rule: '보는 사람이 몰랐던 사실 하나 또는 바로 써먹을 정보 하나를 꼭 담는다. 근거 없는 자극(분노·불안 부추기기)은 쓰지 않는다.',
    evidence: ['paper'],
    used: ['script', 'review'],
  },
  {
    id: 'S11',
    scope: 'short',
    name: '15~45초가 기본',
    rule: '전체 길이는 15~45초를 목표로 하고 1분을 넘지 않게 한다(모든 장 낭독을 합쳐 공백 포함 250자 안팎, 최대 300자).',
    evidence: ['official', 'practice'],
    used: ['script', 'review'],
  },
  {
    id: 'S12',
    scope: 'short',
    name: '끝은 행동 하나 또는 처음으로 이어짐',
    rule: '마지막 장은 보는 사람이 할 행동 하나로 끝내거나, 첫 문장의 질문에 답하며 처음으로 자연스럽게 이어지게(다시 보기) 끝낸다. 업종에 따라 행동 요청이 반응을 낮출 수 있어 억지로 넣지 않는다.',
    evidence: ['official', 'lab', 'practice'],
    used: ['script', 'review'],
  },
  {
    id: 'S13',
    scope: 'short',
    name: '목소리 위주의 소리',
    rule: '목소리가 가장 잘 들리게 하고 배경음악은 낮게(말할 때 더 낮게), 전체 음량은 고조회 쇼츠 수준(-14 LUFS)으로 맞춘다.',
    evidence: ['measured', 'official'],
    used: ['review', 'render'],
  },
  {
    id: 'S14',
    scope: 'short',
    name: '가리지 않는 자리',
    rule: '자막·행동 안내는 화면 아래 35%와 좌우 6% 밖(앱 버튼이 덮는 곳)에 두지 않는다.',
    image:
      'Keep the lower-middle band of the frame (about 55-70% of the height) calm and uncluttered so subtitles stay readable; keep the main subject in the upper two thirds.',
    evidence: ['official', 'practice'],
    used: ['image', 'review'],
  },
  {
    id: 'S15',
    scope: 'both',
    name: '그림은 장면 하나·글자 없이·같은 화풍',
    rule: '그림은 장면 하나만, 글자·로고 없이, 영상 전체가 같은 화풍. 주인공 하나가 휴대폰 화면에서도 또렷하게 보인다.',
    image:
      'One clear, high-contrast subject that reads at phone size; the same visual style and colour palette in every scene of this video.',
    evidence: ['measured', 'paper'],
    used: ['script', 'image', 'review'],
  },
  // ── 롱폼 ──
  {
    id: 'L1',
    scope: 'long',
    name: '첫 30초에 약속 지키기',
    rule: '첫 30초 안에 제목이 약속한 것(무엇을 얻는지)을 말하고 바로 본론으로 들어간다. 채널 인사·긴 소개로 시작하지 않는다.',
    evidence: ['official', 'practice'],
    used: ['script', 'review'],
  },
  {
    id: 'L2',
    scope: 'long',
    name: '가장 좋은 장면을 앞에',
    rule: '가장 흥미로운 결과나 장면을 처음에 미리 보여 주고, 뒤에서 그 이유를 푼다.',
    evidence: ['official'],
    used: ['script', 'review'],
  },
  {
    id: 'L3',
    scope: 'long',
    name: '챕터로 나누기',
    rule: '내용을 3개 이상 챕터로 나누고(챕터마다 10초 이상), 챕터마다 짧은 제목을 단다. 첫 챕터는 0:00에서 시작한다.',
    evidence: ['official'],
    used: ['script', 'editor', 'review'],
  },
  {
    id: 'L4',
    scope: 'long',
    name: '주기적인 변화',
    rule: '한 화면·한 그림이 1분 넘게 그대로 있지 않게, 30~90초마다 화면·그림·말투에 변화를 준다.',
    evidence: ['practice'],
    used: ['script', 'review'],
  },
  {
    id: 'L5',
    scope: 'long',
    name: '열린 고리',
    rule: '각 챕터 끝에서 다음 챕터에서 풀릴 질문이나 예고를 한 줄 남긴다.',
    evidence: ['practice'],
    used: ['script', 'review'],
  },
  {
    id: 'L6',
    scope: 'long',
    name: '요약과 다음 행동',
    rule: '마지막 챕터는 핵심 요약 한두 문장과 보는 사람이 할 행동 하나로 끝낸다.',
    evidence: ['practice'],
    used: ['script', 'review'],
  },
  {
    id: 'L7',
    scope: 'long',
    name: '군더더기 자르기',
    rule: '같은 말 반복, 긴 침묵, 본론과 관계없는 부분은 자른다. 길이는 내용이 정하고 제한은 두지 않는다.',
    evidence: ['official', 'practice'],
    used: ['script', 'review', 'editor'],
  },
];

export const rulesFor = (format: 'short' | 'long') =>
  SUCCESS_RULES.filter(r => r.scope === 'both' || r.scope === format);
/** AI 지시문용: "S1 말이 바로 시작: ..." 줄 목록. */
export const ruleLines = (format: 'short' | 'long', use: SuccessRule['used'][number]) =>
  rulesFor(format)
    .filter(r => r.used.includes(use))
    .map(r => `- ${r.id} ${r.name}: ${r.rule}`);
export const ruleName = (id: string) => SUCCESS_RULES.find(r => r.id === id)?.name;
/** AI 그림 지시문용 영어 줄(숏폼 영상 장면). */
export const imageRuleLines = (format: 'short' | 'long') =>
  rulesFor(format).flatMap(r => (r.image ? [r.image] : []));
