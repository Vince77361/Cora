// 화면 요소 움직임 계산식(유비 10/27: 페이드인·마키·카운트업·스태거·슬라이드인·이징). 뷰어(CSS)와 렌더(FFmpeg 식)가 이 한 곳의 값을 쓴다.
// 들어올 때 ease-out, 나갈 때 ease-in. 등장 0.4초, 사라짐 0.3초, 카운트업 0.8초, 스태거 간격 0.15초, 장면 시작 0.1초 뒤.
import type { Ease, VisualMotion } from './visual';

export const IN = 0.4,
  OUT = 0.3,
  COUNT = 0.8,
  GAP = 0.15,
  DELAY = 0.1,
  SLIDE = 0.06,
  MARQUEE = 0.12;
const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));

/** 통통(spring): 넘쳤다가 돌아온다(최대 약 12%). p=1에서 정확히 1이 되게 나눈다. */
const SPRING_END = 1 - Math.exp(-6) * Math.cos(9);
/** in·out은 3제곱(cubic), in-out은 부드러운 S자(3p²−2p³), spring은 통통 튀는 곡선. */
export function ease(e: Ease, p: number) {
  const x = clamp(p);
  return e === 'in'
    ? x * x * x
    : e === 'out'
      ? 1 - Math.pow(1 - x, 3)
      : e === 'in-out'
        ? 3 * x * x - 2 * x * x * x
        : e === 'spring'
          ? x >= 1
            ? 1
            : (1 - Math.exp(-6 * x) * Math.cos(9 * x)) / SPRING_END
          : x;
}
/** 같은 이징을 FFmpeg 식으로. p는 0..1로 잘린 식이어야 한다. */
export function ffmpegEase(e: Ease, p: string) {
  return e === 'in'
    ? `pow(${p},3)`
    : e === 'out'
      ? `1-pow(1-(${p}),3)`
      : e === 'in-out'
        ? `3*pow(${p},2)-2*pow(${p},3)`
        : e === 'spring'
          ? `(1-exp(-6*(${p}))*cos(9*(${p})))/${SPRING_END}`
          : `(${p})`;
}

/** 부분 i가 나타나기 시작하는 시각(장면 안 초). 짧은 장면이면 스태거 간격을 줄여 끝 0.3초 전까지 모두 나오게 한다. */
export function partStart(o: {
  index: number;
  count: number;
  motion: VisualMotion;
  seconds: number;
}) {
  const m = o.motion,
    dur = m.seconds;
  if (m.enter !== 'stagger' || o.count < 2) return DELAY;
  const room = (o.seconds - OUT - DELAY - dur) / (o.count - 1),
    gap = Math.max(0, Math.min(m.gap ?? GAP, room));
  return DELAY + o.index * gap;
}
/** 부분 하나의 상태. dx·dy는 화면 비율, progress는 카운트업 진행(0..1). 아직 나오기 전이면 null.
 * fromSame: 앞 장면이 같은 종류 요소였으면 사라지지 않고 바로 바뀌므로 처음부터 보인다(카운트업 값만 올라간다). */
/** 부분 상태. scale은 튀어나옴(0.5→1, 넘침 있음), sx는 차오름(가로 0→1, 왼쪽 기준). delay는 부분 고유의 늦춤(✓는 카드 뒤). */
export type PartState = {
  opacity: number;
  dx: number;
  dy: number;
  progress: number;
  scale: number;
  sx: number;
};
export function partState(o: {
  index: number;
  count: number;
  motion: VisualMotion;
  local: number;
  seconds: number;
  exitNext: boolean;
  fromSame?: boolean;
  delay?: number;
}): PartState | null {
  const m = o.motion,
    start = partStart(o) + (o.delay ?? 0);
  if (m.enter === 'none') return { opacity: 1, dx: 0, dy: 0, progress: 1, scale: 1, sx: 1 };
  if (o.fromSame) {
    let opacity = 1;
    if (m.exit && !o.exitNext && o.local > o.seconds - OUT)
      opacity = 1 - ease('in', (o.local - (o.seconds - OUT)) / OUT);
    return {
      opacity,
      dx: 0,
      dy: 0,
      progress:
        m.enter === 'countup'
          ? o.local < start
            ? 0
            : ease(m.ease, (o.local - start) / m.seconds)
          : 1,
      scale: 1,
      sx: 1,
    };
  }
  if (o.local < start) return null;
  if (m.enter === 'pop' || m.enter === 'grow') {
    const e = ease(m.ease, (o.local - start) / m.seconds);
    let opacity = m.enter === 'pop' ? ease('out', (o.local - start) / (m.seconds * 0.4)) : 1;
    if (m.exit && !o.exitNext && o.local > o.seconds - OUT)
      opacity *= 1 - ease('in', (o.local - (o.seconds - OUT)) / OUT);
    return {
      opacity: clamp(opacity),
      dx: 0,
      dy: 0,
      progress: 1,
      scale: m.enter === 'pop' ? Math.round((0.5 + 0.5 * e) * 10000) / 10000 : 1,
      sx: m.enter === 'grow' ? Math.max(0, Math.round(e * 10000) / 10000) : 1,
    };
  }
  const e = ease(m.ease, (o.local - start) / m.seconds),
    fadeIn =
      m.enter === 'countup' || m.enter === 'marquee' ? ease('out', (o.local - start) / IN) : e;
  let opacity = fadeIn;
  if (m.exit && !o.exitNext && o.local > o.seconds - OUT)
    opacity *= 1 - ease('in', (o.local - (o.seconds - OUT)) / OUT);
  const slides = m.enter === 'slide' || (m.enter === 'stagger' && !!m.dir),
    off = slides ? SLIDE * (1 - e) : 0;
  const dx = m.dir === 'left' ? -off : m.dir === 'right' ? off : 0,
    dy = m.dir === 'up' ? -off : m.dir === 'down' ? off : 0;
  return {
    opacity: clamp(opacity),
    dx: dx || 0,
    dy: dy || 0,
    progress: m.enter === 'countup' ? e : 1,
    scale: 1,
    sx: 1,
  };
}

/** '27.6%' → 앞 글·숫자·소수 자리·뒤 글. 숫자가 없으면 null. */
export function parseCount(value: string) {
  const m = /^(.*?)(-?\d[\d,]*(?:\.\d+)?)(.*)$/s.exec(value);
  if (!m) return null;
  const n = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  return { prefix: m[1], number: n, decimals: (m[2].split('.')[1] ?? '').length, suffix: m[3] };
}
const COUNT_STEPS = 14;
/** 카운트업 단계(장면 안 시각은 부분 시작 기준). 마지막은 원래 글 그대로. 숫자가 없으면 한 장. */
export function countFrames(
  value: string,
  seconds = COUNT,
  from?: string
): { t: number; text: string }[] {
  const p = parseCount(value);
  if (!p) return [{ t: 0, text: value }];
  const f0 = from ? (parseCount(from)?.number ?? 0) : 0;
  const grouped = /\d,\d/.test(value);
  const fmt = (n: number) => {
    const s = n.toFixed(p.decimals);
    if (!grouped) return s;
    const [i, d] = s.split('.');
    return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d !== undefined ? '.' + d : '');
  };
  return Array.from({ length: COUNT_STEPS }, (_, k) => {
    const q = k / (COUNT_STEPS - 1);
    return {
      t: Math.round(seconds * q * 1000) / 1000,
      text:
        k === COUNT_STEPS - 1
          ? value
          : `${p.prefix}${fmt(f0 + (p.number - f0) * ease('out', q))}${p.suffix}`,
    };
  });
}
/** 마키: 띠(같은 내용 두 번)가 왼쪽으로 흐른 거리(px). 반 폭마다 같은 그림. */
export function marqueeOffset(local: number, stripWidth: number, frameWidth: number) {
  const half = stripWidth / 2,
    v = MARQUEE * frameWidth;
  return half > 0 ? (Math.max(0, local) * v) % half : 0;
}
