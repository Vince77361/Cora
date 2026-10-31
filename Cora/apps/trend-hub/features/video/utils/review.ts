// 영상 검수(회의 10/20 "AI 검수·자동 수정"): 숏폼은 첫 1~2초 훅, 롱폼은 완성도, 둘 다 어색한 이음·자막 시간·소리를 본다.
// 규칙으로 찾고, 기계적으로 고칠 수 있는 것은 한 번에 고친다(실행 취소 가능). 글을 다시 써야 하는 것은 'AI로 수정'에 요청을 넘긴다.
// AI·비용이 없고 브라우저와 서버가 같이 쓴다. 사진 밝기는 화면에서 재서 넘겨준다(없으면 이음 밝기 검사는 건너뛴다).
import { estimateNarrationSeconds } from '@/lib/cora/video/narration';
import { boundary } from './playback';
import {
  SHORT_MAX_SECONDS,
  splitSentences,
  type Caption,
  type VideoDoc,
  type VideoScene,
} from './scene-doc';
import { visualLength } from './phrases';
import { chapters, chapterProblem } from './chapters';
import { leadScene } from './timeline';

export type ReviewArea = 'hook' | 'join' | 'caption' | 'sound' | 'visual' | 'length';
export type ReviewFix =
  | { kind: 'hook-narrate'; scene: number }
  | { kind: 'hook-motion'; scene: number }
  | { kind: 'join-crossfade'; scene: number }
  | { kind: 'join-cut'; scene: number }
  | { kind: 'caption-retime'; scene: number }
  | { kind: 'bgm-duck' }
  | { kind: 'to-long' }
  | { kind: 'hook-lead' }
  | { kind: 'captions-on' }
  | { kind: 'caption-pos' };
export interface ReviewFinding {
  id: string;
  area: ReviewArea;
  scene: number | null;
  level: 'must' | 'should';
  message: string;
  /** 잘 된 영상의 특징 중 어느 것(success-rules.ts의 id). */ rule?: string;
  /** 누르면 바로 고치는 수정(문서만 바꾼다). */ fix?: ReviewFix;
  fixLabel?: string;
  /** 글을 다시 써야 할 때 'AI로 수정'에 넘길 요청. */ ai?: {
    scene: number | 'all';
    instruction: string;
  };
}

export const REVIEW_AREAS: Record<ReviewArea, string> = {
  hook: '첫 1~2초',
  join: '장면 이음',
  caption: '자막',
  sound: '소리',
  visual: '그림',
  length: '길이',
};
/** 첫 문장이 이보다 길면 훅이 늦다(초). */
export const HOOK_SECONDS = 2.5;
/** 숏폼 장면 하나가 이보다 길면 지루하다(초). */
export const SHORT_SCENE_SECONDS = 10;
/** 바로 넘어가는(cut) 이음에서 밝기 차이가 이 이상이면 번쩍인다(0..1). */
export const HARSH_JUMP = 0.35;
/** 한국어 자막을 편하게 읽는 속도 상한(초당 글자). */
export const CAPTION_CPS = 9;
const MIN_CAPTION = 0.7;
/** 렌더 전 점검(교수님 check_project): 장당 낭독 권장 110자·최대 160자, 숏폼 15초 미만 경고, 위 고정 제목 한 줄 16자, 사진 가로 600px. */
export const NARRATION_SOFT = 110,
  NARRATION_HARD = 160,
  SHORT_MIN_SECONDS = 15,
  TITLE_LINE_MAX = 16,
  PHOTO_MIN_WIDTH = 600;
/** 잘 된 영상의 특징(success-rules.ts): 숏폼 말 시작 0.4초(S1), 목표 길이 45초(S11), 같은 그림 6초(S5), 자막 아래 한계 0.65(S14),
 * 롱폼 한 그림 60초(L4), 챕터 검사는 2분 넘는 롱폼부터(L3). */
/** 정보 전달 영상에서 사진 장면 비율 상한(설계 9절). */
export const INFO_PHOTO_MAX = 0.3;
export const SHORT_LEAD_MAX = 0.4,
  SHORT_TARGET_SECONDS = 45,
  SHORT_STILL_SECONDS = 6,
  CAPTION_LOW_Y = 0.65,
  LONG_STILL_SECONDS = 60,
  CHAPTER_FROM_SECONDS = 120;
/** 검수 항목 → 잘 된 영상의 특징 id. */
const RULE_OF: [RegExp, string, string][] = [
  [/^hook-(silent|long|lead)/, 'S1', 'L1'],
  [/^hook-still|^visual-same|^scene-still/, 'S5', 'L4'],
  [/^hook-title/, 'S3', 'S3'],
  [/^title-long/, 'S4', 'S4'],
  [/^length-short|^length-target/, 'S11', 'S11'],
  [/^scene-long|^narration-/, 'S6', 'L7'],
  [/^photo-small|^visual-/, 'S15', 'S15'],
  [/^silent-|^bgm-/, 'S13', 'S13'],
  [/^caption-(off|low)/, 'S7', 'S7'],
  [/^caption-/, 'S7', 'S7'],
  [/^chapters/, 'L3', 'L3'],
  [/^still-long/, 'L4', 'L4'],
  [/^info-photos/, 'S15', 'S15'],
];
export function ruleOf(id: string, short: boolean) {
  const r = RULE_OF.find(([re]) => re.test(id));
  return r ? (short ? r[1] : r[2]) : undefined;
}

const spoken = (s: VideoScene) => !!(s.voiceTake || s.narration.trim());
// 정보 전달 판의 화면 요소(사진 요소 빼고)도 그림으로 친다.
const hasVisual = (s: VideoScene) =>
  !!(
    s.image ||
    s.video ||
    s.chart ||
    s.card ||
    s.background ||
    (s.visual && s.visual.kind !== 'photo') ||
    (s.layers ?? []).some(l => l.kind === 'image')
  );
const r2 = (n: number) => Math.round(n * 100) / 100;

/** 자막 시간이 장면을 넘거나 겹치거나 너무 짧거나 읽기에 빠르면 그 이유. 낭독 장면은 렌더할 때 다시 맞추니 보지 않는다. */
export function captionProblem(s: VideoScene): string | null {
  if (spoken(s) || !s.captions.length) return null;
  for (const [k, c] of s.captions.entries()) {
    if (c.end > s.seconds + 0.01) return `${k + 1}번째 자막이 장면(${s.seconds}초)보다 늦게 끝나요`;
    if (k > 0 && c.start < s.captions[k - 1].end - 0.01)
      return `${k}·${k + 1}번째 자막 시간이 겹쳐요`;
    const len = c.end - c.start,
      chars = Array.from(c.text.replace(/\s/g, '')).length;
    if (len < MIN_CAPTION) return `${k + 1}번째 자막이 ${r2(len)}초만 보여요`;
    if (chars / len > CAPTION_CPS)
      return `${k + 1}번째 자막이 읽기에 빨라요(초당 ${Math.round(chars / len)}자)`;
  }
  return null;
}

/**
 * 검수. brightness는 장면마다 사진 밝기(0..1, 모르면 null). 반환 순서: 꼭 고칠 것 → 고치면 좋은 것.
 */
export function reviewVideo(
  doc: VideoDoc,
  brightness: (number | null)[] = [],
  sizes: ({ w: number; h: number } | null)[] = []
): ReviewFinding[] {
  const out: ReviewFinding[] = [],
    short = doc.format === 'short',
    scenes = doc.scenes,
    first = scenes[0];
  const total = r2(scenes.reduce((n, s) => n + s.seconds, 0));
  if (!first) return out;
  // 첫 1~2초 훅: 숏폼은 꼭, 롱폼도 첫 장면은 같은 원칙(덜 엄하게).
  if (!spoken(first)) {
    const text = [first.headline, first.body]
      .map(x => x.trim())
      .filter(Boolean)
      .join(' ');
    out.push({
      id: 'hook-silent',
      area: 'hook',
      scene: 0,
      level: short ? 'must' : 'should',
      message:
        '첫 장면에 목소리가 없어요. 사람들은 첫 3초에 넘길지 정해서, 시작하자마자 말이 나와야 해요.',
      ...(text
        ? { fix: { kind: 'hook-narrate', scene: 0 }, fixLabel: '화면 제목을 첫 낭독으로 쓰기' }
        : {
            ai: {
              scene: 0,
              instruction:
                '이 장면의 낭독(narration)을 놀라운 숫자나 질문으로 시작하는 한 문장(2초 안에 읽히게)으로 써 줘.',
            },
          }),
    });
  } else if (first.narration.trim() && !first.voiceTake) {
    const lead = splitSentences(first.narration)[0] ?? first.narration,
      sec = estimateNarrationSeconds(lead);
    if (sec > HOOK_SECONDS)
      out.push({
        id: 'hook-long',
        rule: short ? 'S2' : 'L1',
        area: 'hook',
        scene: 0,
        level: short ? 'must' : 'should',
        message: `첫 문장이 약 ${sec}초예요. ${HOOK_SECONDS}초 안에 끝나는 질문이나 숫자로 시작하면 덜 넘겨요.`,
        ai: {
          scene: 0,
          instruction: `첫 낭독 문장을 ${HOOK_SECONDS}초 안에 읽히는 짧은 질문이나 놀라운 숫자로 바꿔 줘. 뒤 문장과 사실은 그대로 둬.`,
        },
      });
  }
  if (short && first.motion === 'none' && !first.video)
    out.push({
      id: 'hook-still',
      area: 'hook',
      scene: 0,
      level: 'should',
      message: '첫 장면 화면이 멈춰 있어요. 살짝 다가가는 움직임이 있으면 시선이 머물러요.',
      fix: { kind: 'hook-motion', scene: 0 },
      fixLabel: '다가가는 움직임 넣기',
    });
  if (
    short &&
    !first.headline.trim() &&
    !(first.layers ?? []).some(l => l.kind === 'text' && l.text.trim())
  )
    out.push({
      id: 'hook-title',
      area: 'hook',
      scene: 0,
      level: 'should',
      message:
        '첫 장면에 제목 글자가 없어요. 소리를 끄고 보는 사람도 무슨 영상인지 알 수 있게 위에 제목을 두세요.',
      ai: {
        scene: 0,
        instruction: '이 장면 화면 제목(headline)을 14자 이내로, 영상 주제가 바로 보이게 써 줘.',
      },
    });
  // 길이
  if (short && total > 0 && total < SHORT_MIN_SECONDS)
    out.push({
      id: 'length-short-min',
      area: 'length',
      scene: null,
      level: 'should',
      message: `숏폼이 ${Math.round(total)}초예요. 15초보다 짧으면 내용이 전달되기 어려워요.`,
    });
  // 위 고정 제목: 한 줄이 16자를 넘으면 글자가 작아진다(숏폼 첫 장면의 글자 요소).
  if (short)
    for (const l of first.layers ?? [])
      if (l.kind === 'text' && visualLength(l.text) > TITLE_LINE_MAX) {
        out.push({
          id: 'title-long',
          area: 'hook',
          scene: 0,
          level: 'should',
          message: `위 고정 제목 "${l.text}"이 한 줄 16자를 넘어 글자가 작아져요.`,
          ai: {
            scene: 'all',
            instruction: `위 고정 제목 글자 요소를 한 줄 ${TITLE_LINE_MAX}자 안으로 줄여 줘. 모든 장면에서 같게.`,
          },
        });
        break;
      }
  if (short && total > SHORT_MAX_SECONDS + 0.5)
    out.push({
      id: 'length-short',
      area: 'length',
      scene: null,
      level: 'must',
      message: `숏폼은 ${SHORT_MAX_SECONDS}초까지인데 지금 ${Math.round(total)}초예요. 장면을 줄이거나 일반 영상(롱폼)으로 바꾸세요.`,
      fix: { kind: 'to-long' },
      fixLabel: '일반 영상(롱폼)으로 바꾸기',
    });
  scenes.forEach((s, i) => {
    const n = i + 1;
    if (short && s.seconds > SHORT_SCENE_SECONDS)
      out.push({
        id: `scene-long-${i}`,
        area: 'length',
        scene: i,
        level: 'should',
        message: `${n}번 장면이 ${s.seconds}초예요. 숏폼은 장면이 ${SHORT_SCENE_SECONDS}초를 넘으면 지루해져요. 나누거나 낭독을 줄이세요.`,
        ai: { scene: i, instruction: '이 장면 낭독을 뜻은 그대로 두고 절반 길이로 줄여 줘.' },
      });
    // 낭독 길이(공백 포함 글자 수): 110자 넘으면 한 장이 길어지고, 160자 넘으면 꼭 줄인다.
    const narLen = Array.from(s.narration.trim()).length;
    if (!s.voiceTake && narLen > NARRATION_HARD)
      out.push({
        id: `narration-${i}`,
        area: 'length',
        scene: i,
        level: 'must',
        message: `${n}번 장면 낭독이 ${narLen}자예요. 한 장에 ${NARRATION_HARD}자 이하로 줄여야 해요(권장 40~${NARRATION_SOFT}자).`,
        ai: {
          scene: i,
          instruction: `이 장면 낭독을 뜻은 그대로 두고 ${NARRATION_SOFT}자 안으로 줄여 줘.`,
        },
      });
    else if (!s.voiceTake && narLen > NARRATION_SOFT)
      out.push({
        id: `narration-${i}`,
        area: 'length',
        scene: i,
        level: 'should',
        message: `${n}번 장면 낭독이 ${narLen}자예요. ${NARRATION_SOFT}자를 넘으면 한 장이 너무 길어져요.`,
        ai: {
          scene: i,
          instruction: `이 장면 낭독을 뜻은 그대로 두고 ${NARRATION_SOFT}자 안으로 줄여 줘.`,
        },
      });
    // 사진 해상도: 가로 600px보다 작으면 화면 전체로 키울 때 흐려진다.
    const sz = sizes[i];
    if (s.image && sz && sz.w < PHOTO_MIN_WIDTH)
      out.push({
        id: `photo-small-${i}`,
        area: 'visual',
        scene: i,
        level: 'should',
        message: `${n}번 장면 사진 가로가 ${sz.w}px예요. 화면 전체로 키우면 흐려져요. 1080px 이상 사진을 권해요.`,
      });
    // 그림·목소리 빈 곳
    if (!hasVisual(s))
      out.push({
        id: `visual-${i}`,
        area: 'visual',
        scene: i,
        level: 'should',
        message: `${n}번 장면에 사진·영상이 없어요. 오른쪽 장면 설정의 'AI로 그림 만들기'로 채울 수 있어요.`,
      });
    else if (i > 0 && s.image && s.image === scenes[i - 1].image)
      out.push({
        id: `visual-same-${i}`,
        area: 'visual',
        scene: i,
        level: 'should',
        message: `${i}·${n}번 장면이 같은 사진이에요. 화면이 멈춘 것처럼 보일 수 있어요.`,
      });
    if (i > 0 && !spoken(s) && scenes.some(spoken))
      out.push({
        id: `silent-${i}`,
        area: 'sound',
        scene: i,
        level: 'should',
        message: `${n}번 장면만 목소리가 없어 갑자기 조용해져요.`,
        ai: {
          scene: i,
          instruction: '이 장면 화면 글에 맞는 짧은 낭독(narration) 한 문장을 써 줘.',
        },
      });
    const cap = captionProblem(s);
    if (cap)
      out.push({
        id: `caption-${i}`,
        area: 'caption',
        scene: i,
        level: 'must',
        message: `${n}번 장면: ${cap}.`,
        fix: { kind: 'caption-retime', scene: i },
        fixLabel: '자막 시간 다시 나누기',
      });
    // 이음: 바로 넘어가는데 밝기가 크게 바뀌면 번쩍인다. 숏폼에서 검은 화면을 거치면 그만큼 비어 보인다.
    if (i < scenes.length - 1) {
      const t = boundary(doc, i),
        a = brightness[i],
        b = brightness[i + 1];
      if (
        t === 'cut' &&
        a != null &&
        b != null &&
        Math.abs(a - b) >= HARSH_JUMP &&
        !s.video &&
        !scenes[i + 1].video
      )
        out.push({
          id: `join-${i}`,
          area: 'join',
          scene: i,
          level: 'should',
          message: `${n}→${n + 1}번 장면이 바로 넘어가는데 밝기가 크게 달라 번쩍여 보여요.`,
          fix: { kind: 'join-crossfade', scene: i },
          fixLabel: '겹쳐서 넘어가기로(직접 고르기)',
        });
      else if (short && t === 'fade')
        out.push({
          id: `join-${i}`,
          area: 'join',
          scene: i,
          level: 'should',
          message: `${n}→${n + 1}번 장면이 검은 화면을 거쳐 넘어가요. 숏폼에서는 끊겨 보여요.`,
          fix: { kind: 'join-cut', scene: i },
          fixLabel: '바로 넘어가기로',
        });
    }
  });
  if (doc.bgm && scenes.some(spoken) && (!doc.bgm.duck || doc.bgm.volume > 0.4))
    out.push({
      id: 'bgm-loud',
      area: 'sound',
      scene: null,
      level: 'should',
      message: '배경음악이 목소리를 가릴 수 있어요. 목소리가 나올 때 음악을 낮추세요.',
      fix: { kind: 'bgm-duck' },
      fixLabel: '음악 줄이고 목소리 때 낮추기',
    });
  // 잘 된 영상의 특징으로 더 본다(success-rules.ts).
  if (short && (first.lead ?? 0) > SHORT_LEAD_MAX)
    out.push({
      id: 'hook-lead',
      area: 'hook',
      scene: 0,
      level: 'should',
      message: `첫 장면이 ${first.lead}초 뒤에야 말을 시작해요. 잘 된 숏폼은 0.4초 안에 말이 나와요.`,
      fix: { kind: 'hook-lead' },
      fixLabel: '바로 말 시작하기',
    });
  if (short && total > SHORT_TARGET_SECONDS && total <= SHORT_MAX_SECONDS + 0.5)
    out.push({
      id: 'length-target',
      area: 'length',
      scene: null,
      level: 'should',
      message: `숏폼이 ${Math.round(total)}초예요. 끝까지 보는 사람이 많은 길이는 15~${SHORT_TARGET_SECONDS}초예요.`,
      ai: {
        scene: 'all',
        instruction: `사실은 그대로 두고 모든 장면 낭독을 조금씩 줄여 전체를 ${SHORT_TARGET_SECONDS}초 안으로 맞춰 줘. 같은 말 반복부터 빼 줘.`,
      },
    });
  if (short && doc.burnCaptions === false && scenes.some(spoken))
    out.push({
      id: 'caption-off',
      area: 'caption',
      scene: null,
      level: 'should',
      message:
        '자막을 입히지 않게 되어 있어요. 소리를 끄고 보는 사람이 많아 숏폼은 자막을 늘 켜 두는 게 좋아요.',
      fix: { kind: 'captions-on' },
      fixLabel: '자막 입히기',
    });
  if (short && doc.captionPos && doc.captionPos.y > CAPTION_LOW_Y)
    out.push({
      id: 'caption-low',
      area: 'caption',
      scene: null,
      level: 'should',
      message: '자막이 화면 아래쪽에 있어 앱의 글·버튼에 가려질 수 있어요(아래 35%는 비워 두기).',
      fix: { kind: 'caption-pos' },
      fixLabel: '자막을 기본 자리로',
    });
  scenes.forEach((s, i) => {
    const n = i + 1;
    if (short && s.seconds > SHORT_STILL_SECONDS && s.image && !s.image2 && !s.video && !s.chart)
      out.push({
        id: `scene-still-${i}`,
        area: 'visual',
        scene: i,
        level: 'should',
        message: `${n}번 장면이 ${s.seconds}초 동안 같은 그림이에요. 가까이 본 두 번째 그림을 넣으면 2~3초마다 화면이 바뀌어요(장면 설정의 두 번째 사진).`,
      });
    if (!short && s.seconds > LONG_STILL_SECONDS && !s.video)
      out.push({
        id: `still-long-${i}`,
        area: 'visual',
        scene: i,
        level: 'should',
        message: `${n}번 장면이 ${Math.round(s.seconds)}초 동안 같은 그림이에요. 1분이 넘기 전에 그림이나 장면을 바꾸면 덜 지루해요.`,
      });
  });
  if (doc.look === 'board' && scenes.length) {
    const photos = scenes.filter(
      s => (s.visual ?? (s.image ? { kind: 'photo' } : undefined))?.kind === 'photo'
    ).length;
    if (photos / scenes.length > INFO_PHOTO_MAX)
      out.push({
        id: 'info-photos',
        area: 'visual',
        scene: null,
        level: 'should',
        message: `사진 장면이 ${photos}장(${Math.round((photos / scenes.length) * 100)}%)이에요. 정보 전달 영상은 사진을 30% 이하로 두고, 나머지는 숫자 게이지·흐름·비교표 같은 화면 요소로 보여 주면 더 잘 읽혀요.`,
      });
  }
  if (!short && total >= CHAPTER_FROM_SECONDS) {
    const c = chapters(doc),
      p = chapterProblem(c.list, c.total);
    if (p)
      out.push({
        id: 'chapters',
        area: 'length',
        scene: null,
        level: 'should',
        message: `${p} 장면 설정에서 챕터 제목을 달면 유튜브에 챕터 목록을 붙여 넣을 수 있어요.`,
      });
  }
  return out
    .map(f => (f.rule ? f : { ...f, rule: ruleOf(f.id, short) }))
    .sort((a, b) => (a.level === 'must' ? 0 : 1) - (b.level === 'must' ? 0 : 1));
}

/** 자막 글은 그대로 두고, 장면 길이 안에서 읽는 데 걸리는 시간에 비례해 이어 붙인다. */
export function retime(captions: Caption[], seconds: number): Caption[] {
  const w = captions.map(c => Math.max(0.5, estimateNarrationSeconds(c.text))),
    sum = w.reduce((a, b) => a + b, 0);
  let t = 0;
  return captions.map((c, k) => {
    const start = r2(t);
    t += (seconds * w[k]) / sum;
    return { start, end: k === captions.length - 1 ? r2(seconds) : r2(t), text: c.text };
  });
}

/** 수정 하나를 적용한 새 문서(원본은 그대로). */
export function applyReviewFix(doc: VideoDoc, fix: ReviewFix): VideoDoc {
  const scenes = doc.scenes.map(s => ({ ...s }));
  switch (fix.kind) {
    case 'hook-narrate': {
      const s = scenes[fix.scene];
      if (s && !s.narration.trim())
        s.narration = [s.headline, s.body]
          .map(x => x.trim())
          .filter(Boolean)
          .join(' ');
      break;
    }
    case 'hook-motion': {
      const s = scenes[fix.scene];
      if (s) s.motion = 'zoom';
      break;
    }
    case 'join-crossfade': {
      const s = scenes[fix.scene];
      if (s) s.transition = 'crossfade';
      break;
    }
    case 'join-cut': {
      const s = scenes[fix.scene];
      if (s) s.transition = 'cut';
      break;
    }
    case 'caption-retime': {
      const s = scenes[fix.scene];
      if (s) s.captions = retime(s.captions, s.seconds);
      break;
    }
    case 'bgm-duck':
      return doc.bgm
        ? {
            ...doc,
            scenes,
            bgm: { ...doc.bgm, duck: true, volume: Math.min(doc.bgm.volume, 0.25) },
          }
        : doc;
    case 'to-long':
      return { ...doc, scenes, format: undefined };
    case 'hook-lead':
      return leadScene(doc, 0, 0);
    case 'captions-on': {
      const next = { ...doc, scenes };
      delete next.burnCaptions;
      return next;
    }
    case 'caption-pos': {
      const next = { ...doc, scenes };
      delete next.captionPos;
      return next;
    }
  }
  return { ...doc, scenes };
}

/** '모두 고치기'에 넣는 수정인가. 롱폼 바꾸기와 전환 넣기(겹쳐서 넘어가기)는 사람이 고를 일이라 넣지 않는다(유비 요청 10/24: 자동 수정은 전환을 넣지 않는다).
 * 자막 끄기·자막 자리는 사람이 일부러 정했을 수 있어 직접 누를 때만 고친다. */
const MANUAL_FIXES: ReviewFix['kind'][] = [
  'to-long',
  'join-crossfade',
  'captions-on',
  'caption-pos',
];
export const autoFixable = (f: ReviewFinding) => !!f.fix && !MANUAL_FIXES.includes(f.fix.kind);
/** 고칠 수 있는 것을 모두 고친다. */
export function applyAllReviewFixes(doc: VideoDoc, findings: ReviewFinding[]) {
  let next = doc,
    count = 0;
  for (const f of findings)
    if (autoFixable(f)) {
      next = applyReviewFix(next, f.fix!);
      count++;
    }
  return { doc: next, count };
}

/** 'AI로 모두 고치기': 검수에서 나온 고칠 요청(규칙·AI 의견)을 'AI로 수정' 요청 하나로 묶는다. 길이 상한 안에서 앞쪽(중요한 것)부터 담는다. */
export function fixAllInstruction(
  items: { scene: number | 'all' | null; instruction: string }[],
  max = 1500
) {
  const head =
    '검수에서 나온 점을 한 번에 고쳐 줘. 있는 사실·가격·날짜와 장면 전환은 바꾸지 말고, 아래에 없는 곳은 그대로 둬.';
  const lines: string[] = [];
  let used = Array.from(head).length,
    skipped = 0;
  for (const it of items) {
    const text = it.instruction.trim();
    if (!text) continue;
    const line = `${lines.length + 1}) ${typeof it.scene === 'number' ? `${it.scene + 1}번 장면: ` : ''}${text}`;
    if (used + 1 + Array.from(line).length > max) {
      skipped++;
      continue;
    }
    lines.push(line);
    used += 1 + Array.from(line).length;
  }
  return {
    instruction: lines.length ? [head, ...lines].join('\n') : '',
    count: lines.length,
    skipped,
  };
}
