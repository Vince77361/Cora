// AI로 숏폼·롱폼 대본 만들기(회의 10/20, 10/27 재구성): 교수님 Rita-agent `Cardnews-shorts`의 대본 규칙에서 출발해 잘 된 영상의 특징(success-rules.ts)으로 다시 묶었다.
// 주제·보는 사람·참고 자료 → 위 고정 제목 + 장마다 내레이션(핵심어 *별표*) + 장면 그림 설명 + 사실 확인 표시.
// 브라우저와 서버가 같이 쓰는 순수 함수만 둔다.
import { ruleLines } from './success-rules';
import { estimateNarrationSeconds } from './narration';
import {
  SHORT_MAX_SECONDS,
  splitSentences,
  TRANSITION_MIN,
  TRANSITION_MAX,
  type Transition,
} from './scene-doc';
import {
  validateVisual,
  cardFallback,
  VISUAL_LIMITS,
  type SceneVisual,
  type VisualKind,
} from './visual';
import { validateReference, referencePromptLines, type VideoReference } from './reference';

export interface ShortsScene {
  narration: string;
  imagePrompt: string;
  imagePrompt2: string;
  /** 롱폼 챕터 제목(챕터가 시작하는 장면에만). */ chapter?: string;
  /** 정보 전달 영상: 판 위에 그릴 화면 요소. */ visual?: SceneVisual;
}
export interface ShortsFact {
  claim: string;
  inMaterial: boolean;
  note: string;
}
export interface ShortsScript {
  title: string;
  visualStyle: string;
  scenes: ShortsScene[];
  facts: ShortsFact[];
  /** 롱폼 대본(없으면 숏폼). */ kind?: 'long';
  /** AI 없이 자료 문장으로 만든 예시 대본(시험·오프라인). */ sample?: boolean;
  /** 영상 유형(없으면 예전 사진 영상). reel은 사진 릴스(유비 10/30). */ type?: 'info' | 'reel';
  shape?: InfoShape;
  /** 사진 릴스 표지 제목 위 작은 말머리(18자). */ kicker?: string;
  /** 사진 릴스 썸네일 전용 사진 설명(영어, 영상 장면과 별개). */ coverImagePrompt?: string;
  /** 규칙에 맞지 않아 핵심어 카드로 바꾼 장면 수. */ replaced?: number;
  /** 정보 전달 영상: AI가 고른 장면 사이 전환과 걸리는 초(유비 10/29). 없으면 바로 넘어간다. */ transition?: Transition;
  transitionSeconds?: number;
  /** 내용에 맞게 고친 화면 요소 수(숫자 둘 이상 → 막대, '미확인' 글 → 핵심어 카드). */ improved?: number;
}
export interface ShortsRequest {
  kind: 'short' | 'long';
  topic: string;
  audience?: string;
  material?: string;
  count: number;
  previous?: ShortsScript;
  instruction?: string;
  /** 영상 유형. 만들기 화면은 늘 보낸다. 없으면 예전 사진 영상. */ type?: 'info' | 'reel';
  shape?: InfoShape;
  /** 따라 하고 싶은 영상(링크·따라 할 점·잰 값). */ reference?: VideoReference;
}

/** 영상 유형(유비 10/27: 템플릿 대신 유형). 사진 릴스(10/30, 기본)와 정보 전달을 만든다. */
export const VIDEO_TYPES = [
  {
    id: 'reel',
    label: '사진 릴스',
    hint: '장면마다 사진을 꽉 채우고 짧은 자막으로 이야기하는 릴스',
    ready: true,
  },
  { id: 'info', label: '정보 전달', hint: '보는 사람이 몰랐던 것을 알게 하는 영상', ready: true },
  { id: 'ad', label: '광고·홍보', hint: '가게·상품을 알리고 방문·구매로 잇는 영상', ready: false },
  { id: 'review', label: '후기·사용기', hint: '써 보고 느낀 점을 보여 주는 영상', ready: false },
  { id: 'daily', label: '일상', hint: '가게·사람의 하루를 보여 주는 영상', ready: false },
] as const;
export type InfoShape = 'why' | 'compare' | 'numbers' | 'howto' | 'list' | 'news';
/** 정보 전달의 세부 모양: 대본 구성과 자주 쓰는 요소(설계 3절). */
export const INFO_SHAPES: Record<InfoShape, { label: string; flow: string; prefer: VisualKind[] }> =
  {
    why: {
      label: '왜?·이유 풀기',
      flow: '질문 → 배경 → 이유 2~3개 → 정리',
      prefer: ['flow', 'relation', 'card'],
    },
    compare: {
      label: '비교',
      flow: 'A·B 소개 → 항목별 비교 → 무엇을 고를지',
      prefer: ['compare', 'card'],
    },
    numbers: {
      label: '숫자로 보기',
      flow: '핵심 수치 → 의미 → 다른 수치와 비교',
      prefer: ['number', 'bars'],
    },
    howto: { label: '방법·순서', flow: '무엇을 할지 → 1·2·3단계 → 확인', prefer: ['list', 'flow'] },
    list: { label: '목록 N가지', flow: '예고 → 하나씩 → 정리', prefer: ['list', 'card'] },
    news: { label: '소식 정리', flow: '무슨 일 → 언제·누가 → 의미', prefer: ['flow', 'card'] },
  };

/** 한 문장 글자 상한(자막 한 항목 200자 안). */
export const SENTENCE_MAX = 180;
/** AI가 정보 전달 영상에 고를 수 있는 전환과 시간 범위(대본 단계). 확대·옆으로 밀기는 판 글자가 흔들려 뺀다. */
export const SCRIPT_TRANSITIONS = [
  'cut',
  'fade',
  'crossfade',
  'slideup',
  'wipeup',
] as const satisfies readonly Transition[];
export const SCRIPT_TRANSITION_MAX = 0.8;
/** 레퍼런스가 빠른 영상(평균 장면 2.5초 미만)인가. */
const fastReference = (r: Pick<ShortsRequest, 'reference'>) =>
  !!r.reference?.style && r.reference.style.avgShot < 2.5;
/** 숏폼은 한 장면 2~3초(설명이 많으면 4초까지), 전체 30초 이내(11/1). 15장까지(11/2 사용자), 기본 10장. 장이 많으면 줄을 더 짧게(MANY_SCENES). */
export const SHORTS_MIN_SCENES = 3,
  SHORTS_MAX_SCENES = 15,
  SHORTS_DEFAULT_SCENES = 10,
  SHORTS_TARGET_SECONDS = 30,
  LONG_MIN_SCENES = 4,
  LONG_MAX_SCENES = 20;
const range = (kind: 'short' | 'long') =>
  kind === 'long' ? [LONG_MIN_SCENES, LONG_MAX_SCENES] : [SHORTS_MIN_SCENES, SHORTS_MAX_SCENES];

/**
 * 대본 규칙: 잘 된 숏폼·롱폼의 특징(success-rules.ts)에서 대본에 쓰는 것을 그대로 옮긴다.
 * 숏폼 규칙의 바탕은 교수님 Rita-agent Cardnews-shorts(고조회 쇼츠 조사)이고, 길이 등은 Cora 기능(숏폼 1분)을 따른다.
 */
/** 정보 전달 영상의 대본·화면 요소 규칙. shape가 없으면 AI가 고른다. */
function infoRules(kind: 'short' | 'long', shape?: InfoShape) {
  const shapes = Object.entries(INFO_SHAPES).map(
    ([id, s]) => `  · ${id}(${s.label}): ${s.flow}. 자주 쓰는 요소 ${s.prefer.join('·')}`
  );
  return [
    '',
    '[영상 유형: 정보 전달]',
    shape
      ? `- 세부 모양은 ${shape}(${INFO_SHAPES[shape].label}). 대본 구성: ${INFO_SHAPES[shape].flow}.`
      : '- 아래 세부 모양 중 주제에 맞는 하나를 골라 그 구성을 따르고, 고른 것을 shape에 적는다.',
    ...(shape ? [] : shapes),
    '',
    '[화면 요소 — 장면마다 visual 하나. 사진 대신 판 위에 그린다]',
    '- 숫자가 핵심인 문장 → number(value는 자료의 숫자와 단위 그대로, 예: "27.6%", label 20자 이내).',
    '- 여러 항목의 크기 비교 → bars(items 2~6개, label 8자, value 숫자, unit 6자).',
    '- 순서·시간 흐름 → flow(steps 2~5개, title 10자, note 16자, 아직 안 일어난 일은 pending:true).',
    '- 두 대상 비교 → compare(columns 2개, rows 2~5개, 칸마다 8자).',
    '- 셋 이상 나열·단계 → list(items 2~5개, 20자).',
    '- 한 단어·이름·결론 → card(title 16자, note 30자).',
    '- 원인·결과·대비 → relation(left·right 10자, link 12자).',
    '- 여러 이름을 훑어볼 때 → ticker(words 4~12개, 12자).',
    '- 시선을 붙잡는 한마디·장면 제목 → headline(lines 1~3줄, 줄마다 text 12자와 tone: ink·white·yellow·mint·blue·purple·pink·red, 작은 pill 16자는 선택).',
    '- 단계·항목을 카드로 나열하고 확인 표시 → tiles(items 2~6개: small 8자·big 6자·tone, 다 됐으면 mark:"ok", 문제면 "fail").',
    '- 시간·비율을 막대로 → progress(items 2~4개: tag 8자·label 14자·value 0~1).',
    '- 숫자가 바뀌는 것 자체가 핵심이면 number에 from(시작값, 예: "151줄")과 big:true(링 없이 크게).',
    `- 실제 물건·장소를 꼭 보여 줘야 할 때만 photo(그때 image_prompt·image_prompt_2를 쓴다). 사진 장면은 전체의 30%를 넘지 않는다.`,
    '- 요소 글은 짧게. 숫자는 참고 자료에 있는 것만 쓴다.',
    '- 첫 장면은 headline(큰 글자)으로 시선을 잡는다.',
    '- 같은 종류를 연달아 쓰지 않는다. card는 영상 전체에서 1번까지(한 단어가 결론일 때만).',
    '- 한 문장에 숫자가 둘 이상이면 bars(같은 단위) 또는 compare로 나란히 보여 준다.',
    '- 영상 길이·장 수 같은 영상 자체 정보는 화면 요소로 만들지 않는다.',
    "- 화면 요소 글에 '미확인'·'확인 중' 같은 말을 쓰지 않는다. 확인이 필요한 것은 facts에만 적는다.",
    `- 장면 사이 전환을 고른다: transition은 ${SCRIPT_TRANSITIONS.join('·')} 중 하나, transition_seconds는 ${TRANSITION_MIN}~${SCRIPT_TRANSITION_MAX}초. 글자가 큰 판이 이어지면 wipeup(앞 장면 글자가 밀려 올라가지 않고 새 장면이 아래부터 드러남). 빠른 영상은 0.15~0.25초, 차분한 설명은 0.3~0.5초.`,
    kind === 'long'
      ? '- 가로 화면(16:9) 판이다.'
      : '- 세로 화면(9:16) 판이다. 위 고정 제목 두 줄은 그대로 쓴다.',
  ];
}
/** 사진 릴스 규칙(유비 10/30): 유빈이tmi 쇼츠의 1인칭 짧은 줄 + fashion_platform·the_edit 릴스 표지(말머리 + 2~3줄 제목). */
/** 숏폼 장면 줄(11/1 사용자 요청): 화면이 2~3초마다 바뀌도록 장면 하나에 짧은 한 줄만. 말투는 레퍼런스처럼. */
const SHORT_LINE_RULES = [
  '- 템포가 아주 빨라야 한다. 한 장면은 보통 2~3초: narration은 한 줄, 공백 빼고 10~18자. 설명할 게 많을 때만 4초까지(25자 이내). 장면마다 새 사진(정보 영상은 새 화면 요소)이 나오고, 이야기는 여러 장면에 걸쳐 이어진다.',
  '- 전체 30초 이내. 인사·소개·같은 말 반복 없이 바로 본론.',
  '- 마지막 장면은 꼭 저장·팔로우·방문 권유 한 줄(예: "저장해 두고 하나씩 꺼내 입어", "다음 편은 팔로우하고 봐"). 목록·순위는 그 앞 장면에서 끝낸다(5가지를 소개하면 5장 뒤에 마무리 1장).',
  '- 말투: 레퍼런스(유빈이tmi·ekke·the_edit)처럼 친구에게 말하듯 짧은 반말이나 소설처럼 짧은 과거형("내 나이 고3", "그렇게 동거가 시작됐다", "이거 사러 일본까지 감"). 설명조·광고 문구("~를 경험해 보세요", "주목하세요")는 쓰지 않는다.',
];
/** 소리 내어 4초가 넘게 걸리는 줄: 사진 한 장은 4초까지라, 그 장면은 두 번째 사진(image_prompt_2)으로 컷을 바꾼다. */
export const needsSecondShot = (narration: string) =>
  estimateNarrationSeconds(narration.replace(/\*/g, '')) > 4;
const ENDING_CALL = /저장|팔로우|구독|댓글|공유|프로필|링크|방문|들러|알림/;
/** 숏폼 마지막 장면이 저장·팔로우·방문 권유인지(아니면 화면에서 알려 준다). */
export const hasEndingCall = (s: { scenes: { narration: string }[] }) =>
  ENDING_CALL.test(s.scenes.at(-1)?.narration ?? '');
function reelRules() {
  return [
    '',
    '[영상 유형: 사진 릴스 — 판·도표 없이 장면마다 사진 한 장이 화면을 꽉 채운다]',
    '- 첫 장면 narration은 정체·상황을 한 줄로 던지는 훅(예: "내 나이 고3", "무지 롱슬리브, 아직도 입어?", "이거 사러 일본까지 감").',
    '- 이어서 상황 → 반전·핵심 → 마무리(저장·팔로우·방문 권유) 흐름. 장면마다 한 가지 이야기.',
    '- 장면마다 사진이 바뀌므로 한 장면에는 한 동작·한 순간만 담는다.',
    '- title은 표지 제목: 2~3줄을 \' / \'로 나누고 줄마다 12자 이내. 패턴은 ① 숫자·목록("흔하지 않은 / 롱슬리브 11개") ② 질문("시계 12개 중 / 하나는 맘에 들걸?") ③ 반전("남들 다 아는 / 경량패딩 말고") 중 하나.',
    '- kicker는 제목 위 작은 말머리 18자 이내(예: "저장하고 봐야 하는", "현직 MD 피셜)"). 필요 없으면 빈 문자열.',
    '- 모든 장면에 image_prompt·image_prompt_2를 쓴다: 실제로 찍은 사진(제품·착용·현장·손), 글자·로고 없음, 세로 화면에서 주인공은 위쪽 2/3.',
    '- title·kicker는 영상이 아니라 썸네일(표지)에만 들어간다. 영상 첫 장면도 다른 장면처럼 사진 + 자막이다.',
    '- cover_image_prompt는 썸네일 전용 사진 한 장(영어): 영상 장면과 다른 컷으로 주제를 한눈에 보여 준다(인물 전신·제품 모음 등). 실제로 찍은 사진, 글자·로고 없음, 주인공은 위쪽 2/3, 아래 3분의 1은 제목이 놓이게 단순하게.',
  ];
}
function rules(kind: 'short' | 'long', info?: { shape?: InfoShape }, reel = false) {
  const head =
    kind === 'long'
      ? '너는 한국어 정보형 롱폼 영상(유튜브 가로 영상) 대본 작가다. 아래 규칙을 모두 지켜 JSON으로만 답한다.'
      : '너는 한국어 정보형 숏츠(15~45초, 최대 60초) 대본 작가다. 아래 규칙을 모두 지켜 JSON으로만 답한다.';
  return [
    head,
    '',
    `[잘 된 ${kind === 'long' ? '롱폼' : '숏폼'}의 특징 — 대본에 반영]`,
    ...ruleLines(kind, 'script'),
    '',
    '[구성]',
    kind === 'long'
      ? '- 장 수는 요청한 수를 지킨다. 각 장 narration은 소리 내어 읽기 쉬운 구어체 존댓말.'
      : '- 장 수는 요청한 수를 지킨다.',
    ...(kind === 'long'
      ? [
          '- 각 장 narration은 2~5문장, 공백 포함 300자 이내. 챕터가 시작하는 장에는 chapter(12자 이내 챕터 제목)를 단다. 챕터는 3개 이상.',
        ]
      : SHORT_LINE_RULES),
    '- 장마다 가장 중요한 말 한 개를 *별표*로 감싼다(예: *누구에게*). 숫자는 별표를 치지 않는다.',
    "- title은 영상 제목이다. 두 줄을 ' / '로 나누고 한 줄 14자 이내.",
    '',
    '[사실]',
    '- 참고 자료가 있으면 그 안의 사실·숫자만 쓴다. 자료에 없는 숫자를 지어내지 않는다. 자료에 적힌 한계를 어기는 권고·제목을 쓰지 않는다.',
    "- 대본에 쓴 모든 숫자와 사실 주장을 facts에 하나씩 적는다. 근거가 자료에 있으면 in_material=true, 없으면 false와 note에 '확인 필요: 무엇을 어디서 확인할지'.",
    '',
    '[그림]',
    `- image_prompt는 실제로 찍은 사진처럼 쓴다: 누가·무엇을·어디서·빛·거리(가까이/중간/멀리)를 영어로 구체적으로. 일러스트·3D·그래픽·아이콘·도표·콜라주는 쓰지 않는다. 바로 앞 장면과 거리나 각도를 바꿔 컷이 바뀐 느낌을 준다. image_prompt_2는 같은 순간을 다른 거리에서 찍은 사진. visual_style은 촬영 방식 한 줄(예: "candid iPhone photo, natural window light, warm film tones"). 장면 하나만, 분할 화면 금지. 실존 인물 얼굴·실제 브랜드 로고는 찍히지 않게. ${kind === 'long' ? '가로 화면(16:9)' : '세로 화면(9:16)에서 주인공을 위쪽 3분의 2에 두고 아래 가운데는 자막 자리로 비운다'}.`,
    '',
    ...(info ? infoRules(kind, info.shape) : []),
    ...(reel ? reelRules() : []),
    '',
    reel
      ? 'JSON 모양: {"type":"reel","kicker":"말머리","title":"줄1 / 줄2 / 줄3","cover_image_prompt":"...","visual_style":"...","scenes":[{"narration":"...","image_prompt":"...","image_prompt_2":"..."}],"facts":[{"claim":"...","in_material":true,"note":""}]}'
      : info
        ? `JSON 모양: {"type":"info","shape":"why","title":"줄1 / 줄2","visual_style":"...","transition":"wipeup","transition_seconds":0.2,"scenes":[{${kind === 'long' ? '"chapter":"챕터 제목(시작 장만)",' : ''}"narration":"...","visual":{"kind":"number","value":"27.6%","label":"..."},"image_prompt":"(photo일 때만)","image_prompt_2":"(photo일 때만)"}],"facts":[{"claim":"...","in_material":true,"note":""}]}`
        : `JSON 모양: {"title":"줄1 / 줄2","visual_style":"...","scenes":[{${kind === 'long' ? '"chapter":"챕터 제목(시작 장만)",' : ''}"narration":"...","image_prompt":"...","image_prompt_2":"..."}],"facts":[{"claim":"...","in_material":true,"note":""}]}`,
  ].join('\n');
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export function validateShortsRequest(b: Record<string, unknown>): ShortsRequest {
  const kind = b.kind === 'long' ? 'long' : 'short',
    [min, max] = range(kind);
  const topic = clean(b.topic, 200);
  if (Array.from(topic).length < 4) throw new Error('주제를 네 글자 이상 적어 주세요.');
  const count = Number(b.count ?? (kind === 'long' ? 8 : SHORTS_DEFAULT_SCENES));
  if (!Number.isInteger(count) || count < min || count > max)
    throw new Error(`장 수는 ${min}~${max}장입니다.`);
  const r: ShortsRequest = {
    kind,
    topic,
    count,
    audience: clean(b.audience, 200),
    material: clean(b.material, 20000),
    instruction: clean(b.instruction, 2000),
  };
  if (b.type !== undefined && b.type !== null && b.type !== '') {
    const ty = VIDEO_TYPES.find(x => x.id === b.type);
    if (!ty) throw new Error('영상 유형을 확인해 주세요.');
    if (!ty.ready)
      throw new Error(
        `${ty.label} 영상은 준비 중이에요. 지금은 사진 릴스와 정보 전달 영상을 만들 수 있어요.`
      );
    r.type = ty.id as 'info' | 'reel';
  }
  if (b.shape !== undefined && b.shape !== null && b.shape !== '') {
    if (!(String(b.shape) in INFO_SHAPES)) throw new Error('세부 모양을 확인해 주세요.');
    r.shape = b.shape as InfoShape;
  }
  const ref = validateReference(b.reference);
  if (ref) r.reference = ref;
  if (b.previous !== undefined && b.previous !== null)
    r.previous = validateShortsScript(b.previous, { min, kind, type: r.type });
  return r;
}
/** 실제 렌더는 한 장면 2.8초 남짓(10장 28초)이라, 이 장 수부터는 줄을 더 짧게 쓰게 한다. */
const MANY_SCENES = 12;
export function shortsPrompt(r: ShortsRequest) {
  return [
    rules(r.kind, r.type === 'info' ? { shape: r.shape } : undefined, r.type === 'reel'),
    `\n[요청]\n주제: ${r.topic}\n장 수: ${r.count}`,
    r.kind === 'short' && r.count >= MANY_SCENES
      ? `- 장이 많으니 narration은 공백 빼고 8~12자로 아주 짧게(장면당 2초 남짓) 써서 전체를 30초 근처에 맞춘다.`
      : '',
    r.audience ? `보는 사람: ${r.audience}` : '',
    r.material
      ? `\n[참고 자료 — 이 안의 사실만 쓴다]\n${r.material}`
      : '\n[참고 자료 없음 — 일반 상식으로 쓰되, 모든 숫자·사실을 facts에 in_material=false로 적는다]',
    ...(r.reference ? referencePromptLines(r.reference) : []),
    r.previous ? `\n[이전 대본]\n${JSON.stringify(r.previous).slice(0, 8000)}` : '',
    r.instruction ? `\n[고칠 점]\n${r.instruction}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** AI 답(JSON)이나 화면에서 고친 대본을 검사해 정리한다. */
export function validateShortsScript(
  value: unknown,
  o: { min?: number; count?: number; kind?: 'short' | 'long'; type?: 'info' | 'reel' } = {}
): ShortsScript {
  let v = value;
  if (typeof v === 'string') {
    try {
      v = JSON.parse(
        v
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/, '')
          .trim()
      );
    } catch {
      throw new Error('AI 대본 형식을 읽지 못했어요. 다시 만들어 주세요.');
    }
  }
  if (!v || typeof v !== 'object') throw new Error('대본 형식을 확인해 주세요.');
  const o2 = v as Record<string, unknown>,
    kind = o.kind ?? (o2.kind === 'long' ? 'long' : 'short'),
    [minK, maxK] = range(kind),
    raw = Array.isArray(o2.scenes) ? o2.scenes : [];
  const reel = o.type === 'reel' || (o.type === undefined && o2.type === 'reel'),
    info = !reel && (o.type === 'info' || o2.type === 'info');
  let replaced = 0,
    improved = 0;
  const scenes = raw.slice(0, maxK).map((x, i) => {
    const s = (x ?? {}) as Record<string, unknown>;
    const narration = clean(s.narration, kind === 'long' ? 400 : 200);
    if (!narration) throw new Error(`${i + 1}장 내레이션이 비었어요.`);
    // 자막 한 줄 상한(200자) 안에 들게: 한 문장이 너무 길면 나눠 달라고 한다(롱폼 장면은 여러 문장).
    if (splitSentences(narration).some(x => Array.from(x).length > SENTENCE_MAX))
      throw new Error(`${i + 1}장에 ${SENTENCE_MAX}자가 넘는 문장이 있어요. 문장을 나눠 주세요.`);
    const chapter = kind === 'long' ? clean(s.chapter, 30) : '';
    // 정보 전달: 요소가 규칙에 맞지 않으면 그 장면 핵심어 카드로 바꾼다(몇 장인지 화면에 알린다).
    let visual: SceneVisual | undefined = reel ? { kind: 'photo' } : undefined;
    if (info) {
      try {
        visual = validateVisual(s.visual, `${i + 1}장`);
        const better = improveVisual(narration, visual);
        if (better !== visual) {
          visual = better;
          improved++;
        }
      } catch {
        const k = starKeywords(narration);
        visual = cardFallback(k.keywords[0] ?? k.text.split(/\s+/).slice(0, 2).join(' '));
        replaced++;
      }
    }
    return {
      narration,
      imagePrompt: clean(s.imagePrompt ?? s.image_prompt, 400),
      imagePrompt2: clean(s.imagePrompt2 ?? s.image_prompt_2, 400),
      ...(chapter ? { chapter } : {}),
      ...(visual ? { visual } : {}),
    };
  });
  const min = o.min ?? minK;
  if (scenes.length < min) throw new Error(`장면이 ${min}장보다 적어요.`);
  if (o.count && scenes.length !== o.count)
    throw new Error(
      `요청한 ${o.count}장이 아니라 ${scenes.length}장이 왔어요. 다시 만들어 주세요.`
    );
  if (kind === 'long' && !scenes[0].chapter) scenes[0].chapter = '들어가며';
  const facts = (Array.isArray(o2.facts) ? o2.facts : [])
    .slice(0, 40)
    .map(x => {
      const f = (x ?? {}) as Record<string, unknown>;
      return {
        claim: clean(f.claim, 300),
        inMaterial: f.inMaterial === true || f.in_material === true,
        note: clean(f.note, 300),
      };
    })
    .filter(f => f.claim);
  const title = clean(o2.title, 60) || '제목 없음';
  const shape =
    info && typeof o2.shape === 'string' && o2.shape in INFO_SHAPES
      ? (o2.shape as InfoShape)
      : undefined;
  // 전환: 고를 수 있는 것 밖이면 버린다(그러면 예전처럼 바로 넘어간다). 시간은 전환이 있을 때만.
  const transition =
    info && (SCRIPT_TRANSITIONS as readonly unknown[]).includes(o2.transition)
      ? (o2.transition as Transition)
      : undefined;
  const sec = o2.transitionSeconds ?? o2.transition_seconds;
  const transitionSeconds =
    transition &&
    transition !== 'cut' &&
    typeof sec === 'number' &&
    Number.isFinite(sec) &&
    sec >= TRANSITION_MIN &&
    sec <= SCRIPT_TRANSITION_MAX
      ? Math.round(sec * 100) / 100
      : undefined;
  return {
    title,
    visualStyle: clean(o2.visualStyle ?? o2.visual_style, 300),
    scenes,
    facts,
    ...(kind === 'long' ? { kind: 'long' as const } : {}),
    ...(o2.sample === true ? { sample: true } : {}),
    ...(reel
      ? {
          type: 'reel' as const,
          ...(clean(o2.kicker, 200)
            ? { kicker: Array.from(clean(o2.kicker, 200)).slice(0, 18).join('') }
            : {}),
          ...(clean(o2.coverImagePrompt ?? o2.cover_image_prompt, 400)
            ? { coverImagePrompt: clean(o2.coverImagePrompt ?? o2.cover_image_prompt, 400) }
            : {}),
        }
      : {}),
    ...(info
      ? {
          type: 'info' as const,
          ...(shape ? { shape } : {}),
          ...(replaced ? { replaced } : {}),
          ...(improved ? { improved } : {}),
          ...(transition ? { transition } : {}),
          ...(transitionSeconds !== undefined ? { transitionSeconds } : {}),
        }
      : {}),
  };
}

/** *별표* 핵심어를 빼고 강조 단어로 돌려준다(최대 5개, 글 안에 실제로 있는 것만). */
export function starKeywords(narration: string) {
  const words: string[] = [];
  const text = narration
    .replace(/\*([^*]{1,30})\*/g, (_, w: string) => {
      const t = w.trim();
      if (t && !words.includes(t)) words.push(t);
      return t;
    })
    .replace(/\*/g, '');
  return { text, keywords: words.filter(w => text.includes(w)).slice(0, 5) };
}
/** 내레이션으로 어림한 전체 길이(초). 장면마다 앞뒤 여유 1초. */
export function shortsSeconds(s: Pick<ShortsScript, 'scenes'>) {
  return Math.round(
    s.scenes.reduce((n, x) => n + estimateNarrationSeconds(starKeywords(x.narration).text) + 1, 0)
  );
}
export const shortsTooLong = (s: Pick<ShortsScript, 'scenes'>) =>
  shortsSeconds(s) > SHORT_MAX_SECONDS;
/** 사진 릴스 표지 제목(3줄까지). */
export const coverLines = (t: string) =>
  t
    .split(/\s*\/\s*/)
    .map(x => x.trim())
    .filter(Boolean)
    .slice(0, 3);
/** 위 고정 제목 두 줄. */
export const titleLines = (t: string) =>
  t
    .split(/\s*\/\s*/)
    .map(x => x.trim())
    .filter(Boolean)
    .slice(0, 2);

/** AI 없이(오프라인·시험) 자료 문장으로 예시 대본을 만든다. 사실 확인은 모두 '확인 필요'. */
export function sampleShortsScript(r: ShortsRequest): ShortsScript {
  const s = r.kind === 'long' ? sampleLongScript(r) : samplePhotoScript(r);
  if (r.type === 'reel')
    return {
      ...s,
      type: 'reel',
      kicker: Array.from(`${r.topic} 정리`).slice(0, 18).join(''),
      scenes: s.scenes.map(x => ({ ...x, visual: { kind: 'photo' } })),
    };
  return r.type === 'info'
    ? {
        ...s,
        type: 'info',
        shape: r.shape ?? 'why',
        transition: 'wipeup',
        transitionSeconds: fastReference(r) ? 0.2 : 0.3,
        scenes: s.scenes.map(x => ({
          ...x,
          visual: improveVisual(x.narration, sampleVisual(x.narration)),
        })),
      }
    : s;
}
/** 예시 대본의 화면 요소: 숫자가 있는 문장은 숫자 게이지, 없으면 핵심어 카드. */
// 단위가 붙은 숫자만 게이지로 쓴다(날짜 '2월'·시각은 빼고).
const NUMBER_TOKEN = /-?\d[\d,]*(?:\.\d+)?\s?(?:%|퍼센트|만원|원|명|배|개|위|억|천|잔|점)/;
/** 레퍼런스 색이 없을 때 정보 전달 판 장면 바탕색(장면마다 돌아가며). 유비 10/29: 흰 판만 이어지면 단조롭다. */
export const DEFAULT_BOARD_BGS = ['#FFE14D', '#121228', '#6C4CF5'];
/** 화면 요소 글에 들어가면 안 되는 말(확인할 것은 facts에만). */
const HEDGE = /미확인|확인\s*중|확인\s*필요|확인되지/;
/** 숫자 앞 이름표: 마지막 구절에서 조사를 떼고, 8자가 넘으면 앞 낱말부터 뺀다(뒤 낱말이 모델·상품 이름인 경우가 많다). */
function barLabel(before: string) {
  let seg = (before.split(/[,，;]|[.!?](?!\d)/).pop() ?? '')
    .replace(/\s*(은|는|이|가|의|도|와|과|로|으로|이며|이고|에서)?\s*$/, '')
    .trim();
  const words = seg.split(/\s+/).filter(Boolean);
  while (words.length > 1 && Array.from(words.join(' ')).length > VISUAL_LIMITS.barLabel)
    words.shift();
  seg = Array.from(words.join(' ')).slice(-VISUAL_LIMITS.barLabel).join('').trim();
  return seg;
}
/** 문장 속 같은 단위 숫자 둘 이상 → 막대(아니면 null). */
function barsFrom(text: string): SceneVisual | null {
  const re = new RegExp(NUMBER_TOKEN.source, 'g'),
    found: { label: string; value: number; unit: string }[] = [];
  let prev = 0,
    m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[0].replace(/\s/g, ''),
      unit = (raw.match(/[^\d.,-]+$/)?.[0] ?? '').replace('퍼센트', '%'),
      value = Number(raw.slice(0, raw.length - unit.length).replace(/,/g, ''));
    const label = barLabel(text.slice(prev, m.index));
    prev = m.index + m[0].length;
    if (label && Number.isFinite(value) && value >= 0) found.push({ label, value, unit });
  }
  // 순위(1위)는 크기가 아니라서 막대로 그리지 않는다. 같은 이름이 두 번 나오면 하나만.
  const units = [...new Set(found.map(f => f.unit))]
    .filter(u => u !== '위')
    .map(u => ({
      u,
      items: found.filter(
        (f, i, all) => f.unit === u && all.findIndex(g => g.unit === u && g.label === f.label) === i
      ),
    }))
    .sort((a, b) => b.items.length - a.items.length);
  const best = units[0];
  if (!best || best.items.length < 2) return null;
  try {
    return validateVisual(
      {
        kind: 'bars',
        unit: best.u,
        items: best.items
          .slice(0, VISUAL_LIMITS.bars[1])
          .map(({ label, value }) => ({ label, value })),
      },
      '막대'
    );
  } catch {
    return null;
  }
}
/** AI가 고른 화면 요소를 내용에 맞게 다듬는다. 바꿀 것이 없으면 받은 것을 그대로 돌려준다.
 *  - 요소 글에 '미확인'·'확인 중'이 있으면 그 장면 핵심어 카드로(확인할 것은 facts에만).
 *  - 카드·목록·숫자 하나인데 문장에 같은 단위 숫자가 둘 이상이면 막대로. */
export function improveVisual(narration: string, v: SceneVisual): SceneVisual {
  const k = starKeywords(narration);
  if (HEDGE.test(JSON.stringify(v)))
    return cardFallback(
      k.keywords.find(w => !HEDGE.test(w)) ?? k.text.split(/\s+/).slice(0, 2).join(' ')
    );
  if (v.kind === 'card' || v.kind === 'list' || v.kind === 'number') {
    const b = barsFrom(k.text);
    if (b) return b;
  }
  return v;
}
function sampleVisual(narration: string): SceneVisual {
  const k = starKeywords(narration),
    m = NUMBER_TOKEN.exec(k.text);
  if (m) {
    const value = m[0].replace(/\s/g, '').slice(0, 12),
      label = k.text
        .replace(
          new RegExp(
            m[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:가|이|은|는|을|를|의|에|도|로|으로)?'
          ),
          ''
        )
        .replace(/[.!?。](?!\d)/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    try {
      return validateVisual(
        { kind: 'number', value, label: Array.from(label).slice(0, 20).join('').trim() },
        '예시'
      );
    } catch {
      /* 아래 카드 */
    }
  }
  return cardFallback(k.keywords[0] ?? k.text.split(/\s+/).slice(0, 2).join(' '));
}
function samplePhotoScript(r: ShortsRequest): ShortsScript {
  const sentences = (r.material ?? '')
    .split(/(?<=[.!?。])\s+|\n+/)
    .map(x => x.trim())
    .filter(x => Array.from(x).length >= 6);
  const pick = (i: number) => sentences[i] ?? `${r.topic}, ${i + 1}번째로 알아 둘 점이에요.`;
  const scenes = Array.from({ length: r.count }, (_, i) => {
    const base =
      i === 0
        ? `${r.topic}, 알고 계셨나요? ${pick(0)}`
        : i === r.count - 1
          ? `지금 *${r.topic}* 확인해 보세요.`
          : pick(i);
    const first = base.match(/[가-힣A-Za-z0-9]{2,}/)?.[0];
    const narration =
      i === r.count - 1 || !first || base.includes('*') ? base : base.replace(first, `*${first}*`);
    return {
      narration: Array.from(narration).slice(0, 120).join(''),
      imagePrompt: `A scene about ${r.topic}, part ${i + 1}`,
      imagePrompt2: `Close-up detail about ${r.topic}, part ${i + 1}`,
    };
  });
  const t = Array.from(r.topic);
  return {
    title:
      t.length > 14
        ? `${t.slice(0, 14).join('')} / ${t.slice(14, 28).join('')}`
        : `${r.topic} / 알아 두세요`,
    visualStyle: 'warm natural editorial photography',
    scenes,
    facts: [],
    sample: true,
  };
}

/** 롱폼 예시 대본(오프라인): 들어가며 → 본론 챕터들 → 정리. */
function sampleLongScript(r: ShortsRequest): ShortsScript {
  const sentences = (r.material ?? '')
    .split(/(?<=[.!?。])\s+|\n+/)
    .map(x => x.trim())
    .filter(x => Array.from(x).length >= 6);
  const scenes = Array.from({ length: r.count }, (_, i) => {
    const last = i === r.count - 1,
      first = i === 0;
    const narration = first
      ? `오늘은 *${r.topic}*에 대해 끝까지 보시면 바로 써먹을 수 있게 정리했어요. ${sentences[0] ?? ''}`.trim()
      : last
        ? `정리하면, ${r.topic}은 오늘 본 순서대로 해 보시면 돼요. 지금 *하나만* 골라 시작해 보세요.`
        : (sentences[i] ?? `${r.topic}, ${i}번째로 알아 둘 점이에요.`);
    const chapter = first
      ? '들어가며'
      : last
        ? '정리'
        : i % 3 === 1
          ? `핵심 ${Math.ceil(i / 3)}`
          : undefined;
    return {
      narration: Array.from(narration).slice(0, 300).join(''),
      imagePrompt: `A scene about ${r.topic}, part ${i + 1}`,
      imagePrompt2: `Close-up detail about ${r.topic}, part ${i + 1}`,
      ...(chapter ? { chapter } : {}),
    };
  });
  const t = Array.from(r.topic);
  return {
    title:
      t.length > 14
        ? `${t.slice(0, 14).join('')} / ${t.slice(14, 28).join('')}`
        : `${r.topic} / 끝까지 정리`,
    visualStyle: 'clean natural documentary photography',
    scenes,
    facts: [],
    kind: 'long',
    sample: true,
  };
}
