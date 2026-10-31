// 선·막대 그래프 SVG. 글자 그리는 법만 바꿔 끼워 브라우저(<text>)와 PDF(번들 글꼴 윤곽선)가 같은 그림을 쓴다.
// 추정 구간은 점선, 자료 없는 점은 선을 끊는다(D109). 반원 계기판·원그래프는 두지 않는다(D137).
import type { SeriesPoint } from '../services/build';

export type TextFn = (
  s: string,
  x: number,
  y: number,
  o: { size: number; weight?: 400 | 700; color: string; anchor: 'start' | 'middle' | 'end' }
) => string;
export const PALETTE = ['#205b4a', '#3182f6', '#f59f00', '#d6336c'];
export const browserText: TextFn = (s, x, y, o) =>
  `<text x="${x}" y="${y + o.size * 0.8}" font-size="${o.size}" font-weight="${o.weight ?? 400}" fill="${o.color}" text-anchor="${o.anchor}" font-family="Pretendard,'Apple SD Gothic Neo',sans-serif">${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`;
const nice = (max: number) => {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max)),
    n = max / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
};
export const short = (n: number) =>
  Math.abs(n) >= 10000
    ? (Math.round(n / 1000) / 10).toLocaleString('ko-KR') + '만'
    : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 });

/** 선 그래프: 점 사이 둘 중 하나라도 추정이면 그 구간만 점선. 값이 없는 점에서 끊는다. */
export function lineChartSvg(
  series: { label: string; points: SeriesPoint[] }[],
  W: number,
  H: number,
  text: TextFn
) {
  const pad = { l: 56, r: 16, t: 16, b: 36 },
    iw = W - pad.l - pad.r,
    ih = H - pad.t - pad.b,
    n = Math.max(1, ...series.map(s => s.points.length));
  const max = nice(Math.max(0, ...series.flatMap(s => s.points.map(p => p.value ?? 0)))),
    x = (i: number) => pad.l + (n <= 1 ? iw / 2 : (iw * i) / (n - 1)),
    y = (v: number) => pad.t + ih - (ih * v) / max;
  const out: string[] = [];
  for (let k = 0; k <= 4; k++) {
    const v = (max * k) / 4,
      yy = y(v);
    out.push(
      `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" stroke="#e5e8eb" stroke-width="1"/>`,
      text(short(v), pad.l - 8, yy - 7, { size: 12, color: '#8b95a1', anchor: 'end' })
    );
  }
  series[0]?.points.forEach((p, i) => {
    if (n <= 8 || i % Math.ceil(n / 8) === 0)
      out.push(
        text(p.label, x(i), H - pad.b + 10, { size: 12, color: '#8b95a1', anchor: 'middle' })
      );
  });
  series.forEach((s, si) => {
    const c = PALETTE[si % PALETTE.length];
    for (let i = 1; i < s.points.length; i++) {
      const a = s.points[i - 1],
        b = s.points[i];
      if (a.value === null || b.value === null) continue;
      const dashed = a.status === 'estimated' || b.status === 'estimated';
      out.push(
        `<line data-seg="${dashed ? 'estimated' : 'observed'}" x1="${x(i - 1)}" y1="${y(a.value)}" x2="${x(i)}" y2="${y(b.value)}" stroke="${c}" stroke-width="3"${dashed ? ' stroke-dasharray="7 6"' : ''}/>`
      );
    }
    s.points.forEach((p, i) => {
      if (p.value !== null)
        out.push(
          `<circle cx="${x(i)}" cy="${y(p.value)}" r="4" fill="${p.status === 'estimated' ? '#fff' : c}" stroke="${c}" stroke-width="2"/>`
        );
    });
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

/** 묶음 막대: 항목마다 지표 막대를 나란히. 값이 없으면 막대 대신 '자료 없음'. */
export function barChartSvg(
  groups: { label: string; values: { value: number | null }[] }[],
  W: number,
  H: number,
  text: TextFn
) {
  const pad = { l: 56, r: 16, t: 20, b: 40 },
    iw = W - pad.l - pad.r,
    ih = H - pad.t - pad.b,
    max = nice(Math.max(0, ...groups.flatMap(g => g.values.map(v => v.value ?? 0))));
  const gw = iw / Math.max(1, groups.length),
    k = Math.max(1, ...groups.map(g => g.values.length)),
    bw = Math.min(48, (gw * 0.7) / k),
    out: string[] = [];
  for (let t = 0; t <= 4; t++) {
    const v = (max * t) / 4,
      yy = pad.t + ih - (ih * v) / max;
    out.push(
      `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" stroke="#e5e8eb" stroke-width="1"/>`,
      text(short(v), pad.l - 8, yy - 7, { size: 12, color: '#8b95a1', anchor: 'end' })
    );
  }
  groups.forEach((g, gi) => {
    const cx = pad.l + gw * gi + gw / 2;
    g.values.forEach((v, vi) => {
      const x0 = cx - (bw * k) / 2 + bw * vi;
      if (v.value === null) {
        out.push(
          text('자료 없음', x0 + bw / 2, pad.t + ih - 18, {
            size: 11,
            color: '#b0b8c1',
            anchor: 'middle',
          })
        );
        return;
      }
      const h = (ih * v.value) / max;
      out.push(
        `<rect x="${x0 + 2}" y="${pad.t + ih - h}" width="${bw - 4}" height="${h}" rx="4" fill="${PALETTE[vi % PALETTE.length]}"/>`,
        text(short(v.value), x0 + bw / 2, pad.t + ih - h - 18, {
          size: 12,
          weight: 700,
          color: '#191f28',
          anchor: 'middle',
        })
      );
    });
    out.push(
      text(g.label.length > 10 ? g.label.slice(0, 9) + '…' : g.label, cx, H - pad.b + 10, {
        size: 12,
        color: '#4e5968',
        anchor: 'middle',
      })
    );
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}
