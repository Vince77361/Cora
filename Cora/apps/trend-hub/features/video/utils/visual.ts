// 정보 전달 영상의 화면 요소(유비 10/27, 레퍼런스 메이커 에반): 장면마다 사진 대신 판 위에 요소 하나.
// 종류·개수·글자 수를 여기서 검사한다(글이 짧아야 휴대폰에서도 최소 글자 크기를 지킨다). 화면·서버 공용.
// 설계: docs/superpowers/specs/2026-10-27-info-video-components-design.md 4·5절.

export type VisualKind =
  | 'number'
  | 'bars'
  | 'flow'
  | 'compare'
  | 'list'
  | 'card'
  | 'relation'
  | 'ticker'
  | 'source'
  | 'photo'
  | 'headline'
  | 'tiles'
  | 'progress';
export type Ease = 'in' | 'out' | 'in-out' | 'linear' | 'spring';
export type Enter = 'fade' | 'slide' | 'stagger' | 'countup' | 'marquee' | 'none' | 'pop' | 'grow';
/** 요소 색(큰 글자 줄·타일·알약). accent는 브랜드 강조색. */
export const TONES = [
  'ink',
  'white',
  'accent',
  'yellow',
  'mint',
  'blue',
  'purple',
  'pink',
  'red',
] as const;
export type Tone = (typeof TONES)[number];
/** dir은 들어오는 쪽(left = 왼쪽에서 들어옴, up = 위에서 내려옴). */
export interface VisualMotion {
  enter: Enter;
  ease: Ease;
  seconds: number;
  dir?: 'up' | 'down' | 'left' | 'right';
  gap?: number;
  exit: boolean;
}
type Base = { motion?: VisualMotion };
export type SceneVisual = Base &
  (
    | {
        kind: 'number';
        value: string;
        label: string;
        max?: number;
        /** 시작값(예: '151줄' → value '0줄'로 내려감). */ from?: string;
        /** 링 없는 큰 숫자(이름표는 위 작은 글). */ big?: boolean;
      }
    | { kind: 'bars'; unit: string; items: { label: string; value: number }[] }
    | { kind: 'flow'; steps: { title: string; note?: string; pending?: boolean }[] }
    | {
        kind: 'compare';
        columns: [string, string];
        rows: { label: string; left: string; right: string }[];
      }
    | { kind: 'list'; items: string[]; numbered: boolean }
    | { kind: 'card'; title: string; note?: string; icon?: string }
    | { kind: 'relation'; left: string; right: string; link?: string; dashed: boolean }
    | { kind: 'ticker'; words: string[] }
    | { kind: 'source'; image: string; name: string }
    | { kind: 'photo' }
    | {
        kind: 'headline';
        lines: { text: string; tone: Tone }[];
        pill?: string;
        pillTone?: Tone;
        pillPos?: 'above' | 'below';
      }
    | { kind: 'tiles'; items: { small: string; big: string; tone?: Tone; mark?: 'ok' | 'fail' }[] }
    | { kind: 'progress'; items: { tag: string; label: string; value: number }[] }
  );

export const VISUAL_KINDS: { kind: VisualKind; label: string }[] = [
  { kind: 'number', label: '숫자 게이지' },
  { kind: 'bars', label: '막대' },
  { kind: 'flow', label: '흐름·타임라인' },
  { kind: 'compare', label: '비교표' },
  { kind: 'list', label: '번호·단계 목록' },
  { kind: 'card', label: '핵심어 카드' },
  { kind: 'relation', label: '관계 상자' },
  { kind: 'ticker', label: '키워드 띠' },
  { kind: 'source', label: '출처 화면(올린 이미지)' },
  { kind: 'photo', label: '사진' },
  { kind: 'headline', label: '큰 글자' },
  { kind: 'tiles', label: '타일(✓ 붙이기)' },
  { kind: 'progress', label: '진행 막대' },
];
/** 개수와 글자 수(설계 4절: 상자 제목 10자, 표 칸 8자, 카드 큰 글 16자). */
export const VISUAL_LIMITS = {
  bars: [2, 6],
  flow: [2, 5],
  compare: [2, 5],
  list: [2, 5],
  ticker: [4, 12],
  value: 12,
  label: 20,
  unit: 6,
  headline: [1, 3],
  headlineText: 12,
  pill: 16,
  tiles: [2, 6],
  tileSmall: 8,
  tileBig: 6,
  progress: [2, 4],
  progressTag: 8,
  progressLabel: 14,
  barLabel: 8,
  boxTitle: 10,
  boxNote: 16,
  cell: 8,
  item: 20,
  cardTitle: 16,
  cardNote: 30,
  relation: 10,
  link: 12,
  word: 12,
  sourceName: 30,
} as const;

const EASES: Ease[] = ['in', 'out', 'in-out', 'linear', 'spring'],
  ENTERS: Enter[] = ['fade', 'slide', 'stagger', 'countup', 'marquee', 'none', 'pop', 'grow'],
  DIRS = ['up', 'down', 'left', 'right'] as const;
/** 종류마다 기본 움직임(사람이 바꾸지 않으면 이것). */
export const MOTION_DEFAULTS: Record<VisualKind, VisualMotion> = {
  number: { enter: 'countup', ease: 'out', seconds: 0.8, exit: true },
  bars: { enter: 'stagger', ease: 'out', seconds: 0.4, exit: true },
  flow: { enter: 'stagger', ease: 'out', seconds: 0.4, dir: 'left', exit: true },
  compare: { enter: 'stagger', ease: 'out', seconds: 0.4, exit: true },
  list: { enter: 'stagger', ease: 'out', seconds: 0.4, dir: 'left', exit: true },
  card: { enter: 'fade', ease: 'out', seconds: 0.4, exit: true },
  relation: { enter: 'slide', ease: 'out', seconds: 0.4, dir: 'left', exit: true },
  ticker: { enter: 'marquee', ease: 'linear', seconds: 0.4, exit: true },
  source: { enter: 'slide', ease: 'out', seconds: 0.4, dir: 'down', exit: true },
  photo: { enter: 'none', ease: 'linear', seconds: 0.4, exit: false },
  headline: { enter: 'pop', ease: 'spring', seconds: 0.5, exit: true },
  tiles: { enter: 'pop', ease: 'spring', seconds: 0.5, exit: true },
  progress: { enter: 'grow', ease: 'out', seconds: 0.6, exit: true },
};
export const motionOf = (v: SceneVisual) => v.motion ?? MOTION_DEFAULTS[v.kind];

const len = (s: string) => Array.from(s).length;
const CTRL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
function txt(v: unknown, max: number, where: string, what: string, required = true) {
  if (typeof v !== 'string' || CTRL.test(v))
    throw new Error(`${where} 화면 요소: ${what}을 확인해 주세요.`);
  const t = v.trim();
  if (required && !t) throw new Error(`${where} 화면 요소: ${what}이 비었어요.`);
  if (len(t) > max) throw new Error(`${where} 화면 요소: ${what}은 ${max}자 안으로 적어 주세요.`);
  return t;
}
function count(list: unknown, [min, max]: readonly [number, number], where: string, what: string) {
  if (!Array.isArray(list) || list.length < min || list.length > max)
    throw new Error(`${where} 화면 요소: ${what}은 ${min}~${max}개예요.`);
  return list as unknown[];
}
const obj = (v: unknown) =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

const tone = (v: unknown, where: string): Tone => {
  if (!(TONES as readonly unknown[]).includes(v))
    throw new Error(`${where} 화면 요소: 색을 확인해 주세요.`);
  return v as Tone;
};
export function validateMotion(v: unknown, where: string): VisualMotion {
  const m = obj(v),
    bad = () => new Error(`${where} 화면 요소 움직임을 확인해 주세요.`);
  if (
    !ENTERS.includes(m.enter as Enter) ||
    !EASES.includes(m.ease as Ease) ||
    typeof m.seconds !== 'number' ||
    !(m.seconds >= 0.1 && m.seconds <= 3) ||
    typeof m.exit !== 'boolean'
  )
    throw bad();
  const out: VisualMotion = {
    enter: m.enter as Enter,
    ease: m.ease as Ease,
    seconds: Math.round(m.seconds * 100) / 100,
    exit: m.exit,
  };
  if (m.dir !== undefined) {
    if (!DIRS.includes(m.dir as 'up')) throw bad();
    out.dir = m.dir as VisualMotion['dir'];
  }
  if (m.gap !== undefined) {
    if (typeof m.gap !== 'number' || !(m.gap >= 0 && m.gap <= 1)) throw bad();
    out.gap = Math.round(m.gap * 100) / 100;
  }
  return out;
}

export function validateVisual(value: unknown, where: string): SceneVisual {
  const v = obj(value),
    L = VISUAL_LIMITS;
  let out: SceneVisual;
  switch (v.kind) {
    case 'number': {
      out = {
        kind: 'number',
        value: txt(v.value, L.value, where, '숫자'),
        label: txt(v.label ?? '', L.label, where, '이름표', false),
      };
      if (v.from !== undefined && v.from !== '') {
        out.from = txt(v.from, L.value, where, '시작 숫자');
      }
      if (v.big === true) out.big = true;
      if (v.max !== undefined) {
        if (typeof v.max !== 'number' || !(v.max > 0))
          throw new Error(`${where} 화면 요소: 게이지 최대값을 확인해 주세요.`);
        out.max = v.max;
      }
      break;
    }
    case 'bars':
      out = {
        kind: 'bars',
        unit: txt(v.unit ?? '', L.unit, where, '단위', false),
        items: count(v.items, L.bars, where, '막대').map(x => {
          const it = obj(x);
          if (typeof it.value !== 'number' || !Number.isFinite(it.value) || it.value < 0)
            throw new Error(`${where} 화면 요소: 막대 값은 0 이상 숫자예요.`);
          return { label: txt(it.label, L.barLabel, where, '막대 이름'), value: it.value };
        }),
      };
      break;
    case 'flow':
      out = {
        kind: 'flow',
        steps: count(v.steps, L.flow, where, '흐름').map(x => {
          const s = obj(x),
            note = txt(s.note ?? '', L.boxNote, where, '상자 작은 글', false);
          return {
            title: txt(s.title, L.boxTitle, where, '상자 제목'),
            ...(note ? { note } : {}),
            ...(s.pending === true ? { pending: true } : {}),
          };
        }),
      };
      break;
    case 'compare': {
      const c = Array.isArray(v.columns) ? v.columns : [];
      if (c.length !== 2) throw new Error(`${where} 화면 요소: 비교표는 열 이름이 2개예요.`);
      out = {
        kind: 'compare',
        columns: [txt(c[0], L.cell, where, '표 칸'), txt(c[1], L.cell, where, '표 칸')],
        rows: count(v.rows, L.compare, where, '비교 행').map(x => {
          const r = obj(x);
          return {
            label: txt(r.label, L.cell, where, '표 칸'),
            left: txt(r.left, L.cell, where, '표 칸'),
            right: txt(r.right, L.cell, where, '표 칸'),
          };
        }),
      };
      break;
    }
    case 'list':
      out = {
        kind: 'list',
        numbered: v.numbered !== false,
        items: count(v.items, L.list, where, '목록').map(x => txt(x, L.item, where, '목록 항목')),
      };
      break;
    case 'card': {
      const note = txt(v.note ?? '', L.cardNote, where, '카드 작은 글', false);
      out = {
        kind: 'card',
        title: txt(v.title, L.cardTitle, where, '카드 큰 글'),
        ...(note ? { note } : {}),
      };
      if (v.icon !== undefined) {
        if (typeof v.icon !== 'string' || v.icon.length > 2_000_000 || !IMAGE.test(v.icon))
          throw new Error(`${where} 화면 요소: 카드 아이콘 이미지를 확인해 주세요.`);
        out.icon = v.icon;
      }
      break;
    }
    case 'relation': {
      const link = txt(v.link ?? '', L.link, where, '사이 말', false);
      out = {
        kind: 'relation',
        left: txt(v.left, L.relation, where, '왼쪽 상자'),
        right: txt(v.right, L.relation, where, '오른쪽 상자'),
        ...(link ? { link } : {}),
        dashed: v.dashed !== false,
      };
      break;
    }
    case 'ticker':
      out = {
        kind: 'ticker',
        words: count(v.words, L.ticker, where, '키워드').map(x => txt(x, L.word, where, '키워드')),
      };
      break;
    case 'source':
      if (typeof v.image !== 'string' || v.image.length > 8_000_000 || !IMAGE.test(v.image))
        throw new Error(`${where} 화면 요소: 출처 화면 이미지를 확인해 주세요.`);
      out = { kind: 'source', image: v.image, name: txt(v.name, L.sourceName, where, '출처 이름') };
      break;
    case 'photo':
      out = { kind: 'photo' };
      break;
    case 'headline': {
      if (
        !Array.isArray(v.lines) ||
        v.lines.length < L.headline[0] ||
        v.lines.length > L.headline[1]
      )
        throw new Error(`${where} 화면 요소: 큰 글자는 ${L.headline[0]}~${L.headline[1]}줄이에요.`);
      out = {
        kind: 'headline',
        lines: (v.lines as unknown[]).map(x => {
          const l = obj(x);
          return {
            text: txt(l.text, L.headlineText, where, '큰 글자'),
            tone: tone(l.tone ?? 'ink', where),
          };
        }),
      };
      const pill = txt(v.pill ?? '', L.pill, where, '알약 글', false);
      if (pill) {
        out.pill = pill;
        if (v.pillTone !== undefined) out.pillTone = tone(v.pillTone, where);
        out.pillPos = v.pillPos === 'above' ? 'above' : 'below';
      }
      break;
    }
    case 'tiles':
      out = {
        kind: 'tiles',
        items: count(v.items, L.tiles, where, '타일').map(x => {
          const it = obj(x);
          return {
            small: txt(it.small ?? '', L.tileSmall, where, '타일 작은 글', false),
            big: txt(it.big, L.tileBig, where, '타일 큰 글'),
            ...(it.tone !== undefined ? { tone: tone(it.tone, where) } : {}),
            ...(it.mark === 'ok' || it.mark === 'fail' ? { mark: it.mark } : {}),
          };
        }),
      };
      break;
    case 'progress':
      out = {
        kind: 'progress',
        items: count(v.items, L.progress, where, '진행 막대').map(x => {
          const it = obj(x);
          if (typeof it.value !== 'number' || !(it.value >= 0 && it.value <= 1))
            throw new Error(`${where} 화면 요소: 진행 막대 값은 0~1이에요.`);
          return {
            tag: txt(it.tag ?? '', L.progressTag, where, '꼬리표', false),
            label: txt(it.label, L.progressLabel, where, '막대 이름'),
            value: Math.round(it.value * 100) / 100,
          };
        }),
      };
      break;
    default:
      throw new Error(`${where} 화면 요소 종류를 확인해 주세요.`);
  }
  if (v.motion !== undefined) out.motion = validateMotion(v.motion, where);
  return out;
}
/** 맞지 않는 요소 대신 쓰는 핵심어 카드. */
export const cardFallback = (text: string): SceneVisual => ({
  kind: 'card',
  title: Array.from(text.trim()).slice(0, VISUAL_LIMITS.cardTitle).join('') || '핵심',
});

/** 판에 그릴 요소. 요소 없이 사진만 있는 장면은 판 안에 사진을 넣는다(뷰어·렌더 같은 규칙). */
export const boardVisual = (scene: {
  visual?: SceneVisual;
  image?: string;
}): SceneVisual | undefined => scene.visual ?? (scene.image ? { kind: 'photo' } : undefined);
/** 다음 장면이 같은 종류 요소면 이 장면 요소는 사라지지 않고 바로 바뀐다(다음 장면 요소는 처음부터 보인다: exitsIntoSame(doc,i-1)). */
export const exitsIntoSame = (
  doc: { scenes: { visual?: SceneVisual; image?: string }[] },
  i: number
) => {
  const a = boardVisual(doc.scenes[i]),
    b = doc.scenes[i + 1] && boardVisual(doc.scenes[i + 1]);
  return !!(a && b && a.kind === b.kind);
};

/** 부분마다 등장을 덮어쓸 때의 움직임(✓는 통통 튀어나옴 0.5초, 진행 막대 이름은 서서히). 뷰어·렌더 공용. */
export function partMotion(base: VisualMotion, enter?: Enter): VisualMotion {
  if (!enter || enter === base.enter) return base;
  return enter === 'pop'
    ? { ...base, enter: 'pop', ease: 'spring', seconds: 0.5 }
    : { ...base, enter, ease: enter === 'grow' ? base.ease : 'out', seconds: 0.4 };
}
