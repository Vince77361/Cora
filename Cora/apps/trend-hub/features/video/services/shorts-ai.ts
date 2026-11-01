// AI로 숏폼·롱폼 만들기(서버): 대본 만들기(AI 1회 · 오프라인이면 예시 대본) → 고친 대본으로 영상 문서 만들기.
// 숏폼은 9:16·위 고정 제목·60초까지, 롱폼은 16:9·챕터(장면 chapter와 화면 제목)·길이 제한 없음.
import { STARTER_TEMPLATES } from '../utils/starter-templates';
import { docFromTemplate } from './editor-store';
import {
  validateVideoDoc,
  captionsFromText,
  SHORT_MAX_SECONDS,
  type VideoDoc,
  type TextLayer,
} from '../utils/scene-doc';
import {
  validateShortsRequest,
  validateShortsScript,
  shortsPrompt,
  sampleShortsScript,
  starKeywords,
  shortsSeconds,
  titleLines,
  coverLines,
  DEFAULT_BOARD_BGS,
  type ShortsScript,
} from '../utils/shorts-script';
import { estimateNarrationSeconds } from '@/features/video/utils/narration';

export interface ShortsAiDeps {
  offline: boolean;
  reserve: () => string;
  record: (run: string, out: { text: string; provider?: string; model?: string }) => void;
  fail: (run: string, e: unknown) => void;
  generate: (prompt: string) => Promise<{ text: string; provider?: string; model?: string }>;
}
/** 대본 만들기. 오프라인(AI 꺼짐)이면 비용 없이 자료 문장으로 예시 대본을 돌려준다. */
export async function shortsScript(
  input: Record<string, unknown>,
  d: ShortsAiDeps
): Promise<{ script: ShortsScript; seconds: number; tooLong: boolean; sample: boolean }> {
  const r = validateShortsRequest(input);
  let script: ShortsScript;
  if (d.offline) script = sampleShortsScript(r);
  else {
    const run = d.reserve();
    let out;
    try {
      out = await d.generate(shortsPrompt(r));
    } catch (e) {
      d.fail(run, e);
      throw e;
    }
    d.record(run, out);
    script = validateShortsScript(out.text, { count: r.count, kind: r.kind, type: r.type });
  }
  const seconds = shortsSeconds(script);
  return {
    script,
    seconds,
    tooLong: r.kind === 'short' && seconds > SHORT_MAX_SECONDS,
    sample: !!script.sample,
  };
}

export const SHORTS_VOICE_SPEED = 1.15;
/** 위 고정 제목 두 줄(노랑·흰색)을 장면마다 같은 자리에 둔다. */
function titleLayers(title: string, seconds: number): TextLayer[] {
  return titleLines(title).map((line, i) => ({
    id: `shorts-title-${i}`,
    kind: 'text',
    text: line,
    size: 64,
    weight: 700,
    color: i === 0 ? '#ffd84d' : '#ffffff',
    align: 'center',
    lineHeight: 1.15,
    letterSpacing: 0,
    start: 0,
    end: seconds,
    x: 0.06,
    y: Number((0.055 + i * 0.048).toFixed(3)),
    w: 0.88,
    anim: 'none',
  }));
}
/** 대본 → 숏폼(9:16) 영상 문서. 장면 글 대신 위 고정 제목 + 자막(핵심어 노랑) + 사진 칸. */
export function shortsDoc(
  script: ShortsScript,
  o: { brand: string; accent: string; palette?: string[] }
): VideoDoc {
  if (script.kind === 'long') return longDoc(script, o);
  const t = STARTER_TEMPLATES.find(x => x.id === 'narrated-scenes')!;
  const parts = script.scenes.map(s => starKeywords(s.narration));
  const doc = docFromTemplate(
    t,
    { brand: o.brand || '브랜드', accent: o.accent },
    { beats: parts.map(p => ({ narration: p.text, headline: '' })) }
  );
  doc.scenes.forEach((sc, i) => {
    if (parts[i].keywords.length) sc.keywords = parts[i].keywords;
    delete sc.tag;
    // 한 장면 2~3초(11/1): 장면 길이는 낭독 길이에 맞추고 최소 2초. 렌더 때는 실제 음성 길이로 다시 맞춘다.
    sc.seconds = Math.max(
      2,
      Math.round((estimateNarrationSeconds(parts[i].text) / SHORTS_VOICE_SPEED + 0.3) * 10) / 10
    );
    sc.captions = captionsFromText(parts[i].text, sc.seconds);
    sc.layers = titleLayers(script.title, sc.seconds);
  });
  // 교수님 숏츠처럼 장면 사이는 전환 없이 바로 넘어간다(화면 변화는 장면 안의 2~3초 컷이 맡는다).
  doc.format = 'short';
  // 템포는 아주 빠르게(11/1): 기본 목소리를 1.15배로. 편집기에서 바꿀 수 있다.
  doc.voice = { name: 'alloy', speed: SHORTS_VOICE_SPEED };
  doc.captionStyle = 'basic';
  doc.transition = 'cut';
  doc.scenes.forEach(sc => {
    delete sc.transition;
  });
  asBoard(doc, script, o.palette);
  asReel(doc, script);
  const v = validateVideoDoc(doc),
    total = v.scenes.reduce((n, x) => n + x.seconds, 0);
  if (total > SHORT_MAX_SECONDS)
    throw new Error(
      `숏폼은 ${SHORT_MAX_SECONDS}초까지예요(지금 약 ${Math.round(total)}초). 장이나 내레이션을 줄이거나 일반 영상(롱폼)으로 만들어 주세요.`
    );
  return v;
}

/** 대본 → 롱폼(16:9) 영상 문서. 장면 길이는 낭독 길이대로(30초에 막히지 않음), 챕터가 시작하는 장면은 화면 제목에 챕터 이름. */
export function longDoc(
  script: ShortsScript,
  o: { brand: string; accent: string; palette?: string[] }
): VideoDoc {
  const t = STARTER_TEMPLATES.find(x => x.id === 'narrated-scenes')!;
  const parts = script.scenes.map(s => starKeywords(s.narration));
  const doc = docFromTemplate(
    t,
    { brand: o.brand || '브랜드', accent: o.accent },
    {
      beats: parts.map((p, i) => ({ narration: p.text, headline: script.scenes[i].chapter ?? '' })),
    }
  );
  doc.ratio = '16:9';
  doc.captionStyle = 'basic';
  doc.transition = 'cut';
  doc.scenes.forEach((sc, i) => {
    if (parts[i].keywords.length) sc.keywords = parts[i].keywords;
    delete sc.tag;
    delete sc.transition;
    const ch = script.scenes[i].chapter;
    if (ch) sc.chapter = ch;
    sc.seconds = Math.max(sc.seconds, Math.ceil(estimateNarrationSeconds(parts[i].text) + 1));
  });
  asBoard(doc, script, o.palette);
  return validateVideoDoc(doc);
}
/** 상대 밝기가 0.5를 넘는 색(그 위 흰·노랑 글자는 안 읽힌다). */
function isLight(hex: string) {
  const c = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] > 0.5;
}
/** 정보 전달 대본이면 판 모양으로: 장면마다 화면 요소를 넣는다(사진 요소는 사진을 넣은 뒤 판 안에 보인다). */
/** palette(레퍼런스 대표 색)가 있으면 장면 바탕색에 돌아가며 쓴다. */
function asBoard(doc: VideoDoc, script: ShortsScript, palette?: string[]) {
  if (script.type !== 'info') return;
  doc.look = 'board';
  // AI가 고른 전환(없으면 바로 넘어감). 0.3초는 기본값이라 적지 않는다.
  if (script.transition) {
    doc.transition = script.transition;
    if (script.transitionSeconds !== undefined && script.transitionSeconds !== 0.3)
      doc.transitionSeconds = script.transitionSeconds;
  }
  doc.scenes.forEach((sc, i) => {
    const v = script.scenes[i]?.visual;
    if (v) sc.visual = v;
    delete sc.background;
    const bgs = palette?.length ? palette : DEFAULT_BOARD_BGS;
    sc.boardBg = bgs[i % bgs.length];
    // 밝은 바탕(노랑 등)에서는 위 고정 제목(노랑·흰 글자)이 안 보이니 어두운 글자로.
    if (isLight(sc.boardBg))
      sc.layers = sc.layers?.map(l =>
        l.kind === 'text' && l.id.startsWith('shorts-title-') ? { ...l, color: '#121228' } : l
      );
  });
}
/** 사진 릴스 표지 글자(썸네일, 예전 문서는 첫 장면): 말머리(작게) + 제목 2~3줄(크게), 왼쪽 정렬, 마지막 줄 위쪽이 화면 60% 높이. */
export function coverLayers(
  kicker: string | undefined,
  title: string,
  seconds: number
): TextLayer[] {
  const lines = coverLines(title),
    step = 0.058,
    last = 0.6,
    firstY = last - (lines.length - 1) * step;
  const base = {
    start: 0,
    end: seconds,
    x: 0.07,
    w: 0.86,
    align: 'left' as const,
    letterSpacing: -1,
    anim: 'fade' as const,
    color: '#ffffff',
    weight: 700 as const,
  };
  return [
    ...(kicker
      ? [
          {
            ...base,
            id: 'reel-kicker',
            kind: 'text' as const,
            text: kicker,
            size: 40,
            lineHeight: 1.2,
            y: Number((firstY - 0.04).toFixed(3)),
          },
        ]
      : []),
    ...lines.map((text, i) => ({
      ...base,
      id: `reel-title-${i}`,
      kind: 'text' as const,
      text,
      size: 92,
      lineHeight: 1.15,
      y: Number((firstY + i * step).toFixed(3)),
    })),
  ];
}
/** 사진 릴스면: 판·위 고정 제목 없이 사진 꽉 채움(look 'reel'), 테두리 자막, 장면 사이는 컷. 표지 글자는 영상이 아니라 썸네일에(11/2). */
function asReel(doc: VideoDoc, script: ShortsScript) {
  if (script.type !== 'reel') return;
  doc.look = 'reel';
  doc.captionStyle = 'outline';
  doc.transition = 'cut';
  doc.scenes.forEach((sc, i) => {
    delete sc.visual;
    delete sc.boardBg;
    delete sc.background;
    sc.layers = [];
  });
  doc.thumbnail = {
    ...(script.kicker ? { kicker: script.kicker } : {}),
    title: script.title,
    ...(script.coverImagePrompt ? { prompt: script.coverImagePrompt } : {}),
  };
}
export { validateShortsScript };
