// 카드 사진 계획의 순수 규칙: 화풍 목록, AI 지시문, 장면 검사, 그림 지시문(브라우저에서도 쓴다).
import type { BrandRules } from '@/lib/brand/brand-rules';

/** Rita 화풍 목록 중 상업 콘텐츠용 8개. 그림 AI(FLUX)는 한국어를 잘 못 읽어서, 그림 지시문에는 영어 prompt 를 쓴다. 설명은 화면용. */
export const PHOTO_STYLES = [
  {
    id: 'flat-vector',
    name: '미니멀 플랫 벡터',
    description: '단순한 도형과 평면 색면의 미니멀 벡터 일러스트',
    prompt:
      'minimal flat vector illustration, simple geometric shapes, clean solid color fields, generous negative space',
  },
  {
    id: 'ink-watercolor',
    name: '잉크 선 + 수채화',
    description: '가는 잉크 선 위에 맑은 수채화 채색',
    prompt:
      'delicate fine ink line drawing with soft transparent watercolor washes on textured paper',
  },
  {
    id: 'photo-bg-drawn-people',
    name: '실사 배경 + 손그림 인물',
    description: '실사 느낌의 배경에 손그림 인물을 얹은 혼합 기법',
    prompt:
      'photorealistic background with hand-drawn illustrated people layered on top, mixed media',
  },
  {
    id: 'film-snap',
    name: '필름 스냅 실사',
    description: '자연광 필름 사진 느낌의 실사, 사람 얼굴이 드러나지 않는 장면',
    prompt:
      'candid 35mm film photograph, natural window light, soft film grain, shallow depth of field, faces not visible',
  },
  {
    id: 'paper-layers',
    name: '겹종이 입체',
    description: '종이를 여러 겹 오려 붙인 입체 페이퍼 아트',
    prompt: 'layered cut-paper art, multiple paper layers with soft shadows and depth',
  },
  {
    id: 'storybook',
    name: '동화책 손그림',
    description: '부드러운 색연필 질감의 동화책 삽화',
    prompt: 'soft colored-pencil storybook illustration, warm gentle textures',
  },
  {
    id: 'mono-watercolor',
    name: '단색 수채화 + 잉크 선',
    description: '한 가지 색 계열 수채화와 잉크 선',
    prompt: 'monochrome watercolor in a single color family with fine ink lines',
  },
  {
    id: 'paper-craft',
    name: '귀여운 종이공예',
    description: '둥근 형태의 귀여운 종이공예 미니어처',
    prompt: 'cute rounded paper-craft miniature diorama, soft studio lighting',
  },
];
export const PLAN_MIN = 3,
  PLAN_MAX = 4;
const SCENE_MAX = 200,
  CHARACTERS_MAX = 200;
export const SAFETY_RULE =
  '반드시: 한 장면만, 그림 안에 글자·숫자·간판·로고를 넣지 않는다, 실존 인물이나 실제 제품 사진처럼 만들지 않는다.';
/** 그림 AI 에 보내는 영어 안전 규칙. 글자가 생기는 것(도표·간판·포스터)을 이름으로 막는다. */
export const NO_TEXT_RULE =
  'A single scene. Absolutely no text, letters, words, numbers, captions, labels, signs, posters, menus, diagrams, charts, logos or watermarks anywhere in the image. No real people or real brand products.';
const PROMPT_MAX = 400;
/** 그림 AI 용 영어 장면: 글자·숫자·따옴표가 없어야 쓴다. */
const promptProblem = (t: string) =>
  !t || t.length > PROMPT_MAX || /[0-9"“”'‘’]/.test(t) || /[가-힣]/.test(t);

/** scene 은 사람이 읽고 고치는 한국어 장면, prompt 는 그림 AI 에 보내는 영어 장면(장면을 고치면 지운다). */
export interface PlanSlot {
  card: number;
  scene: string;
  prompt?: string;
}
export interface PhotoPlan {
  style: string;
  characters: string;
  slots: PlanSlot[];
}
export interface PlanCheck {
  plan: PhotoPlan | null;
  dropped: { card: number; reason: string }[];
  reason: string;
}

const avoidTerms = (r: BrandRules) =>
  r.avoid
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean);
const kind = (i: number, n: number) => (i === 0 ? '표지' : i === n - 1 ? '마무리' : '본문');

export function planPrompt(slides: { headline: string; body: string }[], rules: BrandRules) {
  return [
    '너는 카드뉴스에 들어갈 사진을 기획한다. 아래 카드 중 사진이 가장 필요한 카드 3~4장을 고르고(1번 표지는 반드시 포함), 카드마다 그림 AI 가 그릴 장면을 한 줄로 정해라.',
    '그림 AI 는 카드 글을 못 본다. 한 줄만 읽어도 무엇을 그릴지 알게 써라.',
    '지킬 것: 한 장에 한 장면. 장면에 숫자·가격·날짜·시각·따옴표 글귀를 쓰지 않는다(그림 속 글자가 생긴다). 간판·포스터·화면 속 글자처럼 글자가 보이는 사물을 고르지 않는다. 상표 로고·실존 인물 금지.',
    '사람보다 음료·음식·사물·공간·손을 주인공으로 잡는다. 사람이 꼭 필요하면 뒷모습이나 어깨 아래만 보이게 한다.',
    '등장인물이 있으면 생김새(옷·색·소품)를 한 줄로 정한다. 모든 장면에서 같은 모습으로 그리기 위해서다. 없으면 빈 문자열.',
    `브랜드: ${rules.name} / 대상: ${rules.audience} / 말투: ${rules.voice}`,
    `시각 규칙: ${rules.visualRules}`,
    `피할 표현: ${avoidTerms(rules).join(', ') || '없음'}`,
    '화풍(하나를 id 로 고른다):',
    ...PHOTO_STYLES.map(s => `- ${s.id}: ${s.name} — ${s.description}`),
    '카드:',
    ...slides.map((s, i) => `${i + 1}. [${kind(i, slides.length)}] ${s.headline} — ${s.body}`),
    'prompt 는 같은 장면을 그림 AI 가 읽을 영어 한 문장(400자 이내)으로 쓴다. 피사체·장소·빛·구도·색감을 구체적으로, 잡지 화보처럼. 영어만, 숫자·따옴표 없이.',
    '출력은 JSON 하나만: {"style":"<화풍 id>","characters":"<인물 생김새 또는 빈 문자열>","slots":[{"card":1,"scene":"<장면 한 줄>","prompt":"<English scene sentence>"}]}',
  ].join('\n');
}

export function sceneProblem(scene: string, rules: BrandRules): string | null {
  if (!scene.trim()) return '빈 장면';
  if (Array.from(scene).length > SCENE_MAX) return `장면이 ${SCENE_MAX}자를 넘음`;
  if (/[0-9]/.test(scene)) return '숫자 포함(그림 속 글자 위험)';
  if (
    /[일이삼사오육칠팔구십백천만]+\s*(원|월|일|시)(?![가-힣])|[일이삼사오육칠팔구십백천만]+(월|시)\s/.test(
      scene
    )
  )
    return '날짜·가격·시각 표현';
  if (/["“”'‘’「」『』]/.test(scene)) return '따옴표 글귀(그림 속 글자 위험)';
  const hit = avoidTerms(rules).find(t => scene.includes(t));
  if (hit) return `피할 표현 포함: ${hit}`;
  return null;
}

const none = (reason: string): PlanCheck => ({ plan: null, dropped: [], reason });

/** min: AI 계획은 3~4장. 소유자가 카드를 뺀 계획을 서버가 다시 확인할 때는 2장(표지 포함)까지 허용한다. */
export function validatePlan(
  value: unknown,
  slideCount: number,
  rules: BrandRules,
  { min = PLAN_MIN }: { min?: number } = {}
): PlanCheck {
  const v = value as Partial<PhotoPlan> | null;
  if (!v || typeof v !== 'object') return none('계획 형식 오류');
  if (!PHOTO_STYLES.some(s => s.id === v.style)) return none('화풍이 목록에 없음');
  if (typeof v.characters !== 'string' || Array.from(v.characters).length > CHARACTERS_MAX)
    return none(`인물 생김새 형식 오류(${CHARACTERS_MAX}자 이하)`);
  if (!Array.isArray(v.slots) || v.slots.length < min || v.slots.length > PLAN_MAX)
    return none(`사진 카드는 ${min}~${PLAN_MAX}장이어야 함`);
  const cards = v.slots.map(s => s?.card);
  if (cards.some(c => !Number.isInteger(c) || c < 1 || c > slideCount))
    return none('카드 번호가 범위를 벗어남');
  if (new Set(cards).size !== cards.length) return none('카드 번호 중복');
  if (!cards.includes(1)) return none('표지(1번 카드)가 빠짐');
  const dropped: PlanCheck['dropped'] = [],
    slots: PlanSlot[] = [];
  for (const s of v.slots) {
    const scene = typeof s.scene === 'string' ? s.scene.trim() : '';
    const why = sceneProblem(scene, rules);
    if (why) dropped.push({ card: s.card, reason: why });
    else {
      const en = typeof s.prompt === 'string' ? s.prompt.trim() : '';
      slots.push(
        en && !promptProblem(en) ? { card: s.card, scene, prompt: en } : { card: s.card, scene }
      );
    }
  }
  if (!slots.some(s => s.card === 1))
    return { plan: null, dropped, reason: '표지 장면이 규칙에 걸려 계획을 쓰지 않음' };
  if (slots.length < 2) return { plan: null, dropped, reason: '쓸 수 있는 장면이 2개 미만' };
  return {
    plan: {
      style: v.style!,
      characters: v.characters.trim(),
      slots: slots.sort((a, b) => a.card - b.card),
    },
    dropped,
    reason: '',
  };
}

export function parsePlan(text: string, slideCount: number, rules: BrandRules): PlanCheck {
  const start = text.indexOf('{'),
    end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return none('계획 JSON 을 찾지 못함');
  try {
    return validatePlan(JSON.parse(text.slice(start, end + 1)), slideCount, rules);
  } catch {
    return none('계획 JSON 형식 오류');
  }
}

export const accentWord = (hex: string) =>
  /^#[\da-f]{6}$/i.test(hex) ? ` Subtle color accents close to ${hex}.` : '';

/** 그림 AI 에 보내는 지시문(영어). 영어 장면이 없으면 한국어 장면을 주제로 넘긴다. */
export function imagePrompt(plan: PhotoPlan, slot: PlanSlot, rules: BrandRules) {
  const style = PHOTO_STYLES.find(s => s.id === plan.style)!;
  const subject = slot.prompt ?? `Scene (described in Korean, depict it visually): ${slot.scene}`;
  return [
    `${subject.replace(/[.\s]+$/, '')}.`,
    `Style: ${style.prompt}. Editorial magazine-quality image for an Instagram card, strong focal subject, considered composition, rich natural light, high detail.`,
    ...(plan.characters ? [`Characters (keep identical across images): ${plan.characters}.`] : []),
    ...(rules.visualRules.trim()
      ? [`Brand mood notes (Korean): ${Array.from(rules.visualRules).slice(0, 200).join('')}.`]
      : []),
    accentWord(rules.accent).trim(),
    NO_TEXT_RULE,
  ]
    .filter(Boolean)
    .join(' ');
}

export const OBJECT_FIRST =
  'Make objects, food, drinks, interiors or hands the hero of the frame. If a person appears, show them from behind or cropped below the shoulders; never show a face.';

/** 계획 없이 카드에 사진을 요청할 때의 지시문. scene(영어 장면)이 있으면 그것을, 없으면 카드 문구를 주제로만 넘긴다. */
export function cardImagePrompt(
  slide: { headline: string; body: string },
  card: number,
  total: number,
  rules: BrandRules,
  scene?: string
) {
  const role =
    card === 1 ? 'the cover image' : card === total ? 'the closing image' : 'a supporting image';
  return [
    `Candid editorial lifestyle photograph, ${role} of an Instagram card-news post for ${rules.name || 'a small local brand'}.`,
    scene
      ? `Subject: ${scene.replace(/[.\s]+$/, '')}.`
      : `Topic (Korean, depict the situation visually and never write it): ${slide.headline} — ${Array.from(slide.body).slice(0, 160).join('')}.`,
    'Shot on 35mm film, natural window light, shallow depth of field, warm realistic tones, one clear subject, uncluttered background.',
    OBJECT_FIRST,
    ...(rules.visualRules.trim()
      ? [`Brand mood notes (Korean): ${Array.from(rules.visualRules).slice(0, 200).join('')}.`]
      : []),
    accentWord(rules.accent).trim(),
    NO_TEXT_RULE,
  ]
    .filter(Boolean)
    .join(' ');
}

/** 사진 없는 카드 묶음용: 카드마다 그림 AI 가 읽을 영어 장면 한 문장을 받는 AI 지시문. */
export function scenePrompt(
  slides: { headline: string; body: string }[],
  cards: number[],
  rules: BrandRules
) {
  return [
    '너는 인스타그램 카드뉴스의 사진 디렉터다. 아래 카드마다 들어갈 사진 한 장을 그림 AI 가 읽을 영어 한 문장(400자 이내)으로 정해라.',
    '카드 내용을 눈에 보이는 구체적인 피사체로 바꿔라. 예: 라떼와 크루아상 세트 → overhead shot of a latte with rosetta art beside a flaky croissant on a light marble cafe table.',
    '사람보다 음료·음식·사물·공간·손을 주인공으로. 사람이 꼭 필요하면 뒷모습이나 어깨 아래만.',
    '모든 카드가 한 게시물처럼 같은 빛과 색감을 갖게 하되, 구도(위에서·가까이·넓게)는 카드마다 다르게.',
    '금지: 글자·숫자·간판·메뉴판·포스터·화면·상표 로고·실존 인물. 영어만, 숫자·따옴표 없이.',
    `브랜드: ${rules.name} / 대상: ${rules.audience} / 시각 규칙: ${rules.visualRules || '없음'}`,
    `피할 표현: ${avoidTerms(rules).join(', ') || '없음'}`,
    '카드:',
    ...slides.map(
      (s, i) =>
        `${i + 1}. [${kind(i, slides.length)}]${cards.includes(i + 1) ? ' (사진 필요)' : ''} ${s.headline} — ${s.body}`
    ),
    `사진이 필요한 카드: ${cards.join(', ')}`,
    '출력은 JSON 하나만: {"slots":[{"card":2,"prompt":"<English scene sentence>"}]}',
  ].join('\n');
}

/** AI 답에서 카드별 영어 장면을 꺼낸다. 규칙에 걸리거나 요청하지 않은 카드는 버린다. */
export function parseScenes(
  text: string,
  cards: number[],
  rules: BrandRules
): Record<number, string> {
  const start = text.indexOf('{'),
    end = text.lastIndexOf('}'),
    out: Record<number, string> = {};
  if (start < 0 || end <= start) return out;
  let v: unknown;
  try {
    v = JSON.parse(text.slice(start, end + 1));
  } catch {
    return out;
  }
  const slots = (v as { slots?: unknown })?.slots;
  if (!Array.isArray(slots)) return out;
  for (const x of slots as { card?: unknown; prompt?: unknown }[]) {
    const card = Number(x?.card),
      en = typeof x?.prompt === 'string' ? x.prompt.trim() : '';
    if (
      !cards.includes(card) ||
      out[card] ||
      !en ||
      promptProblem(en) ||
      avoidTerms(rules).some(t => en.includes(t))
    )
      continue;
    out[card] = en;
  }
  return out;
}

/** 카드 자리에 맞는 사진 비율: 표지는 세로, 본문 사진 칸은 가로. */
export function imageSizeFor(
  card: number,
  ratio: string | undefined
): 'portrait_4_3' | 'portrait_16_9' | 'landscape_4_3' | 'landscape_16_9' {
  if (card === 1) return ratio === '9:16' ? 'portrait_16_9' : 'portrait_4_3';
  return ratio === '9:16' ? 'landscape_4_3' : 'landscape_16_9';
}
