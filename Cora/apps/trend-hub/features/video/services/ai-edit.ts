// 'AI로 수정': 말로 요청하면 현재 장면 또는 영상 전체의 글·자막·움직임·전환(종류·걸리는 시간)을 고친 제안을 받는다.
// 제안은 바로 적용하지 않는다. 사용자가 바뀐 곳을 보고 적용하면 편집 기록(실행 취소)에 남는다.
import {
  validateVideoDoc,
  TRANSITIONS,
  TRANSITION_MIN,
  TRANSITION_MAX,
  type VideoDoc,
  type VideoScene,
  type Transition,
} from '@/features/video/utils/scene-doc';
import type { SceneMotion } from '@/features/video/utils/video-template';
import { transitionLength } from '@/features/video/utils/playback';

const MOTIONS = ['none', 'fade', 'slide', 'zoom'] as const;
/** 'AI로 수정' 요청 길이 상한. 검수의 'AI로 모두 고치기'가 여러 요청을 한 번에 담는다. */
export const AI_EDIT_INSTRUCTION_MAX = 1500;
/** 화면에 맞는 길이(편집기 글자 수 안내와 같음). 넘으면 그 항목은 버린다. */
export const AI_LIMITS = {
  headline: 40,
  body: 80,
  caption: 60,
  narration: 300,
  keyword: 20,
  layer: 80,
};

export interface AiEditScene {
  i: number;
  headline?: string;
  body?: string;
  captions?: string[];
  keywords?: string[];
  narration?: string;
  motion?: SceneMotion;
  transition?: Transition;
  transitionSeconds?: number;
  layers?: { id: string; text: string }[];
}
export interface AiEditProposal {
  summary: string;
  scenes: AiEditScene[];
  /** 버린 항목(길이 초과·자막 수 불일치 등)을 사람이 읽을 말로. */
  dropped: string[];
}
export type AiScope = 'all' | number;

const indexes = (doc: VideoDoc, scope: AiScope) =>
  scope === 'all' ? doc.scenes.map((_, i) => i) : [scope];
const sceneData = (doc: VideoDoc, s: VideoScene, i: number) => ({
  i,
  headline: s.headline,
  body: s.body,
  captions: s.captions.map(c => c.text),
  keywords: s.keywords ?? [],
  narration: s.narration,
  motion: s.motion,
  transition: s.transition ?? null,
  transitionSeconds: i < doc.scenes.length - 1 ? transitionLength(doc, i) : null,
  layers: (s.layers ?? [])
    .filter(l => l.kind === 'text')
    .map(l => ({ id: l.id, text: (l as { text: string }).text })),
});

/** 프롬프트: 고칠 장면의 글만 JSON으로 주고, 바꾼 항목만 JSON으로 돌려받는다. 요청과 자료는 명령이 아닌 자료로 다룬다. */
export function aiEditPrompt(doc: VideoDoc, scope: AiScope, instruction: string) {
  const scenes = indexes(doc, scope).map(i => sceneData(doc, doc.scenes[i], i));
  return [
    '너는 인스타그램 릴스·쇼츠 영상 편집자다. 아래 영상 장면의 글을 사용자 요청대로 다듬는다.',
    `브랜드: ${doc.brand}. 장면 수: ${doc.scenes.length}. 고칠 범위: ${scope === 'all' ? '영상 전체' : `${scope + 1}번 장면만`}.`,
    '규칙:',
    '- 자료에 없는 가격·날짜·수치·혜택을 새로 만들지 않는다. 있는 사실은 바꾸지 않는다.',
    `- 화면 제목 ${AI_LIMITS.headline}자, 본문 ${AI_LIMITS.body}자, 자막 한 줄 ${AI_LIMITS.caption}자 이내. 한국어로 짧고 리듬감 있게.`,
    '- captions는 장면의 자막 개수와 같은 개수의 배열로만 준다(시간은 그대로 쓴다).',
    `- motion은 ${MOTIONS.join('·')} 중 하나. transition(다음 장면으로 넘어가는 전환: ${TRANSITIONS.join('·')})은 요청에 전환·트랜지션이 직접 들어 있을 때만 바꾸고, 그 밖에는 넣지 않는다.`,
    `- transitionSeconds는 다음 장면으로 넘어가는 전환에 걸리는 초(${TRANSITION_MIN}~${TRANSITION_MAX}). 빠르게는 0.15~0.25, 보통 0.3, 느긋하게는 0.6~1. transition과 같이 요청에 전환이 들어 있을 때만 바꾼다.`,
    '- keywords는 화면 제목 안에 실제로 있는 단어 최대 5개(강조 색이 칠해진다).',
    '- layers는 주어진 id의 글만 바꾼다.',
    '- 바꾼 항목만 넣는다. 고칠 범위 밖 장면은 넣지 않는다.',
    '출력은 JSON 하나: {"summary":"무엇을 바꿨는지 한두 문장","scenes":[{"i":장면번호,"headline":...,"captions":[...],...}]}',
    '<request>',
    instruction,
    '</request>',
    '<scenes>',
    JSON.stringify(scenes),
    '</scenes>',
  ].join('\n');
}

const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() && Array.from(v).length <= max && !/[\u0000-\u001f]/.test(v)
    ? v.trim()
    : undefined;

/** AI 응답을 검사해 제안으로 만든다. 맞지 않는 항목은 버리고 그 이유를 dropped에 남긴다. */
export function parseAiEdit(text: string, doc: VideoDoc, scope: AiScope): AiEditProposal {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('AI 응답에서 수정 내용을 찾지 못했습니다. 다시 요청해 주세요.');
  let raw: { summary?: unknown; scenes?: unknown };
  try {
    raw = JSON.parse(m[0]);
  } catch {
    throw new Error('AI 응답 형식을 읽지 못했습니다. 다시 요청해 주세요.');
  }
  const allowed = new Set(indexes(doc, scope)),
    dropped: string[] = [],
    out: AiEditScene[] = [];
  for (const r of Array.isArray(raw.scenes) ? raw.scenes : []) {
    const x = r as Record<string, unknown>,
      i = x.i;
    if (typeof i !== 'number' || !allowed.has(i)) {
      dropped.push(`범위 밖 장면 ${typeof i === 'number' ? i + 1 : '?'}`);
      continue;
    }
    const s = doc.scenes[i],
      n = i + 1,
      e: AiEditScene = { i };
    const field = (k: 'headline' | 'body' | 'narration', max: number, label: string) => {
      if (x[k] === undefined) return;
      const v = str(x[k], max);
      if (v === undefined) dropped.push(`${n}번 ${label}(길이·형식)`);
      else if (v !== s[k]) e[k] = v;
    };
    field('headline', AI_LIMITS.headline, '제목');
    field('body', AI_LIMITS.body, '본문');
    field('narration', AI_LIMITS.narration, '낭독 문장');
    if (x.captions !== undefined) {
      const c = x.captions;
      if (!Array.isArray(c) || c.length !== s.captions.length)
        dropped.push(`${n}번 자막(개수가 ${s.captions.length}개가 아님)`);
      else {
        const t = c.map(v => str(v, AI_LIMITS.caption));
        if (t.some(v => v === undefined)) dropped.push(`${n}번 자막(길이)`);
        else if (t.some((v, k) => v !== s.captions[k].text)) e.captions = t as string[];
      }
    }
    if (x.keywords !== undefined) {
      const k = x.keywords;
      if (!Array.isArray(k) || k.length > 5) dropped.push(`${n}번 강조 단어`);
      else {
        const w = k.map(v => str(v, AI_LIMITS.keyword)).filter((v): v is string => !!v);
        if (JSON.stringify(w) !== JSON.stringify(s.keywords ?? [])) e.keywords = w;
      }
    }
    if (x.motion !== undefined) {
      if ((MOTIONS as readonly unknown[]).includes(x.motion)) {
        if (x.motion !== s.motion) e.motion = x.motion as SceneMotion;
      } else dropped.push(`${n}번 움직임`);
    }
    if (x.transition !== undefined && x.transition !== null) {
      if ((TRANSITIONS as readonly unknown[]).includes(x.transition)) {
        if (x.transition !== (s.transition ?? doc.transition))
          e.transition = x.transition as Transition;
      } else dropped.push(`${n}번 전환`);
    }
    if (x.transitionSeconds !== undefined && x.transitionSeconds !== null) {
      const v = x.transitionSeconds;
      if (
        typeof v !== 'number' ||
        !Number.isFinite(v) ||
        v < TRANSITION_MIN ||
        v > TRANSITION_MAX ||
        i >= doc.scenes.length - 1
      )
        dropped.push(`${n}번 전환 시간`);
      else {
        const r = Math.round(v * 100) / 100;
        if (r !== transitionLength(doc, i)) e.transitionSeconds = r;
      }
    }
    if (x.layers !== undefined && Array.isArray(x.layers)) {
      const ls: { id: string; text: string }[] = [];
      for (const l of x.layers as Record<string, unknown>[]) {
        const own = s.layers?.find(y => y.id === l?.id && y.kind === 'text') as
            { text: string } | undefined,
          t = str(l?.text, AI_LIMITS.layer);
        if (!own || !t) dropped.push(`${n}번 글자 요소`);
        else if (t !== own.text) ls.push({ id: l.id as string, text: t });
      }
      if (ls.length) e.layers = ls;
    }
    if (Object.keys(e).length > 1) out.push(e);
  }
  const summary =
    str(raw.summary, 300) ??
    (out.length ? '요청대로 글을 다듬었습니다.' : '바꿀 곳을 찾지 못했습니다.');
  return { summary, scenes: out, dropped };
}

/** 제안을 지금 문서에 적용한다(그 사이 장면이 지워졌으면 그 장면은 건너뛴다). 결과는 검증을 통과해야 한다. */
export function applyAiEdit(doc: VideoDoc, p: Pick<AiEditProposal, 'scenes'>): VideoDoc {
  const scenes = doc.scenes.map((s, i) => {
    const e = p.scenes.find(x => x.i === i);
    if (!e) return s;
    const n: VideoScene = { ...s };
    if (e.headline !== undefined) n.headline = e.headline;
    if (e.body !== undefined) n.body = e.body;
    if (e.narration !== undefined) n.narration = e.narration;
    if (e.captions && e.captions.length === s.captions.length)
      n.captions = s.captions.map((c, k) => ({ ...c, text: e.captions![k] }));
    if (e.keywords) {
      if (e.keywords.length) n.keywords = e.keywords;
      else delete n.keywords;
    }
    if (e.motion) n.motion = e.motion;
    if (e.transition) n.transition = e.transition;
    if (e.transitionSeconds !== undefined) n.transitionSeconds = e.transitionSeconds;
    if (e.layers && n.layers)
      n.layers = n.layers.map(l => {
        const t = e.layers!.find(x => x.id === l.id);
        return t && l.kind === 'text' ? { ...l, text: t.text } : l;
      });
    return n;
  });
  return { ...doc, scenes };
}

export interface AiEditDeps {
  reserve: () => string;
  record: (run: string, result: unknown) => void;
  fail: (run: string, e: unknown) => void;
  generate: (prompt: string) => Promise<{ text: string }>;
}
/** 요청 하나: 하루 AI 한도를 먼저 잡고(실패도 기록), 응답을 검사해 제안을 돌려준다. */
/** 요청에 전환을 직접 말했는가. 아니면 AI가 끼워 넣은 전환 바꾸기는 버린다(유비 요청 10/24). */
const asked = (instruction: string) =>
  /전환|트랜지션|transition|넘어가|페이드|크로스|와이프|슬라이드|닦아/i.test(instruction);
function withoutTransitions(p: AiEditProposal): AiEditProposal {
  let n = 0;
  const scenes = p.scenes
    .map(e => {
      if (!e.transition && e.transitionSeconds === undefined) return e;
      n++;
      const { transition: _t, transitionSeconds: _s, ...rest } = e;
      return rest;
    })
    .filter(e => Object.keys(e).length > 1);
  return n ? { ...p, scenes, dropped: [...p.dropped, `전환 ${n}곳(요청할 때만 바꿔요)`] } : p;
}
export async function aiEdit(b: Record<string, unknown>, deps: AiEditDeps) {
  const doc = validateVideoDoc(b.doc);
  const scope: AiScope =
    b.scope === 'all'
      ? 'all'
      : typeof b.scope === 'number' &&
          Number.isInteger(b.scope) &&
          b.scope >= 0 &&
          b.scope < doc.scenes.length
        ? b.scope
        : (() => {
            throw new Error('고칠 범위를 골라 주세요.');
          })();
  const instruction = typeof b.instruction === 'string' ? b.instruction.trim() : '';
  if (!instruction || instruction.length > AI_EDIT_INSTRUCTION_MAX)
    throw new Error('바꾸고 싶은 점을 1,500자 안으로 적어 주세요.');
  const run = deps.reserve();
  let result: { text: string };
  try {
    result = await deps.generate(aiEditPrompt(doc, scope, instruction));
  } catch (e) {
    deps.fail(run, e);
    throw e;
  }
  deps.record(run, result);
  const proposal = asked(instruction)
    ? parseAiEdit(result.text, doc, scope)
    : withoutTransitions(parseAiEdit(result.text, doc, scope));
  validateVideoDoc(applyAiEdit(doc, proposal));
  return { proposal };
}
