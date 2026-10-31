// 다른 비율로 다시 만들기: 같은 영상을 새 비율 복사본으로. 장면·자막·음악·전환은 그대로 두고,
// 올린 글자·사진 요소는 화면 픽셀 크기와 중심 위치를 지키며, 새 화면에 안 들어가면 그만큼만 줄인다.
// 템플릿 글자 자리와 사진 맞춤은 렌더러가 새 비율로 다시 계산한다.
import type { VideoDoc, SceneLayer } from './scene-doc';
/** 비율별 화면 크기(px). 서버 렌더(scene-frame)도 이 표를 쓴다. 브라우저에서 불러도 된다. */
export const FRAME_SIZES = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '1:1': { width: 1080, height: 1080 },
  '3:4': { width: 1080, height: 1440 },
} as const;
const frameSize = (ratio: VideoDoc['ratio']) => FRAME_SIZES[ratio];

export const RATIO_LABELS: Record<VideoDoc['ratio'], string> = {
  '9:16': '세로 9:16 · 쇼츠·릴스',
  '4:5': '세로 4:5 · 피드',
  '1:1': '정사각 1:1',
  '3:4': '세로 3:4',
  '16:9': '가로 16:9 · 유튜브',
};
const MARGIN = 0.96,
  r4 = (n: number) => Math.round(n * 10000) / 10000;
/** 글자 요소의 대략 높이(px): 렌더 전이라 줄 수와 글자 크기로 어림한다. */
const textHeight = (l: Extract<SceneLayer, { kind: 'text' }>) =>
  l.size * l.lineHeight * 1.2 * Math.max(1, l.text.split('\n').length);

export function reframeLayer(
  l: SceneLayer,
  from: VideoDoc['ratio'],
  to: VideoDoc['ratio']
): SceneLayer {
  const a = frameSize(from),
    b = frameSize(to);
  const w0 = l.w * a.width,
    h0 = l.kind === 'image' ? l.h * a.height : textHeight(l);
  const cx = (l.x * a.width + w0 / 2) / a.width,
    cy = (l.y * a.height + h0 / 2) / a.height;
  const f = Math.min(1, (b.width * MARGIN) / w0, (b.height * MARGIN) / h0),
    w1 = w0 * f,
    h1 = h0 * f;
  const x = Math.min(Math.max(cx * b.width - w1 / 2, 0), b.width - w1),
    y = Math.min(Math.max(cy * b.height - h1 / 2, 0), b.height - h1);
  const base = {
    ...l,
    x: r4(x / b.width),
    y: r4(y / b.height),
    w: r4(Math.max(0.02, w1 / b.width)),
  };
  return l.kind === 'image'
    ? ({ ...base, kind: 'image', h: r4(Math.max(0.02, h1 / b.height)) } as SceneLayer)
    : ({ ...base, kind: 'text', size: Math.max(16, Math.round(l.size * f)) } as SceneLayer);
}
export function reframeDoc(doc: VideoDoc, to: VideoDoc['ratio']): VideoDoc {
  if (doc.ratio === to) throw new Error('지금과 같은 비율입니다. 다른 비율을 골라 주세요.');
  return {
    ...doc,
    ratio: to,
    scenes: doc.scenes.map(s =>
      s.layers?.length ? { ...s, layers: s.layers.map(l => reframeLayer(l, doc.ratio, to)) } : s
    ),
  };
}
