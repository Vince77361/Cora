// 보고서 PDF: A4 쪽마다 SVG(번들 글꼴 윤곽선 글자 + 같은 그래프)를 그림으로 만들어 PDF로 묶는다. 한글이 깨지지 않는다.
import { deflateSync } from 'node:zlib';
import sharp from 'sharp';
import { textSvg, missingGlyphs } from '@/features/video/server';
import { lineChartSvg, barChartSvg, short, PALETTE, type TextFn } from '../utils/charts';
import { METRIC_DEFS, kstDate } from '../utils/metrics';
import { TEMPLATE_LABEL } from '../utils/report-model';
import type { BuiltReport, BuiltWidget } from './build';

const PW = 1240,
  PH = 1754,
  M = 80,
  CW = PW - M * 2;
const SOURCE: Record<string, string> = {
  owner_export: '소유자 내보내기 자료',
  public_observation: '공개 관찰 자료',
  official_api: 'Instagram 공식 연결',
};
/** 번들 글꼴에 없는 글자는 '?'로 바꿔 그린다(보고서가 통째로 실패하지 않게). */
const clean = (s: string) => {
  const miss = new Set(missingGlyphs(s, 'pretendard'));
  return miss.size
    ? Array.from(s)
        .map(c => (miss.has(c) ? '?' : c))
        .join('')
    : s;
};
const pdfText: TextFn = (s, x, y, o) =>
  textSvg(clean(s), {
    font: 'pretendard',
    weight: o.weight ?? 400,
    size: o.size,
    maxWidth: 4000,
    x,
    y,
    align: o.anchor === 'start' ? 'left' : o.anchor === 'end' ? 'right' : 'center',
    color: o.color,
  });
const inner = (svg: string) => svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
const fmt = (v: number | null, unit: string) =>
  v === null ? '자료 없음' : `${short(v)}${unit === '%' ? '%' : ''}`;

/** 위젯 하나를 (x,y)에 그린 SVG 조각과 높이. */
function widgetBlock(b: BuiltWidget, x: number, y: number): { svg: string; h: number } {
  const parts = [
    pdfText(b.widget.title, x, y, { size: 24, weight: 700, color: '#191f28', anchor: 'start' }),
  ];
  let h = 40;
  if (b.empty) {
    parts.push(
      pdfText(`${b.empty.message} · 게시물 수치를 붙여 넣거나 계정을 연결하면 채워져요`, x, y + h, {
        size: 18,
        color: '#6b7684',
        anchor: 'start',
      })
    );
    return { svg: parts.join(''), h: h + 40 };
  }
  if (b.numbers && b.widget.viz === 'number') {
    const cw = (CW - 24 * 3) / 4;
    b.numbers.forEach((n, i) => {
      const cx = x + (cw + 24) * (i % 4),
        cy = y + h + Math.floor(i / 4) * 150,
        d = METRIC_DEFS[n.metric],
        v = n.value;
      parts.push(
        `<rect x="${cx}" y="${cy}" width="${cw}" height="130" rx="16" fill="#f9fafb"/>`,
        pdfText(d.label, cx + 18, cy + 16, { size: 16, color: '#6b7684', anchor: 'start' }),
        pdfText(
          v.status === 'needs_connection' ? '공식 연결 필요' : fmt(v.value, d.unit),
          cx + 18,
          cy + 44,
          {
            size: 30,
            weight: 700,
            color: v.value === null ? '#8b95a1' : '#191f28',
            anchor: 'start',
          }
        ),
        pdfText(
          v.previous === null
            ? '이전 기간 자료 없음'
            : `이전 ${fmt(v.previous, d.unit)} · ${v.deltaPct === null ? (v.deltaNote ?? '증감 없음') : (v.deltaPct > 0 ? '+' : '') + v.deltaPct + (v.deltaUnit === 'pp' ? '%p' : '%')}`,
          cx + 18,
          cy + 94,
          { size: 14, color: '#4e5968', anchor: 'start' }
        )
      );
    });
    return { svg: parts.join(''), h: h + Math.ceil(b.numbers.length / 4) * 150 };
  }
  if (b.series) {
    parts.push(
      `<g transform="translate(${x},${y + h})">${inner(
        lineChartSvg(
          b.series.map(s => ({ label: METRIC_DEFS[s.metric].label, points: s.points })),
          CW,
          320,
          pdfText
        )
      )}</g>`
    );
    b.series.forEach((s, i) =>
      parts.push(
        `<rect x="${x + i * 180}" y="${y + h + 330}" width="14" height="14" rx="3" fill="${PALETTE[i]}"/>`,
        pdfText(METRIC_DEFS[s.metric].label, x + i * 180 + 22, y + h + 328, {
          size: 14,
          color: '#4e5968',
          anchor: 'start',
        })
      )
    );
    return { svg: parts.join(''), h: h + 370 };
  }
  if (b.bars) {
    parts.push(
      `<g transform="translate(${x},${y + h})">${inner(barChartSvg(b.bars, CW, 320, pdfText))}</g>`
    );
    b.widget.metricIds.forEach((m, i) =>
      parts.push(
        `<rect x="${x + i * 180}" y="${y + h + 330}" width="14" height="14" rx="3" fill="${PALETTE[i]}"/>`,
        pdfText(METRIC_DEFS[m].label, x + i * 180 + 22, y + h + 328, {
          size: 14,
          color: '#4e5968',
          anchor: 'start',
        })
      )
    );
    return { svg: parts.join(''), h: h + 370 };
  }
  if (b.table) {
    const cols = b.table.columns.length,
      colW = CW / cols;
    parts.push(`<rect x="${x}" y="${y + h}" width="${CW}" height="40" rx="8" fill="#f2f4f6"/>`);
    b.table.columns.forEach((c, i) =>
      parts.push(
        pdfText(c, x + i * colW + 14, y + h + 10, {
          size: 16,
          weight: 700,
          color: '#4e5968',
          anchor: 'start',
        })
      )
    );
    h += 46;
    for (const row of b.table.rows) {
      row.forEach((c, i) =>
        parts.push(
          pdfText(
            c === null ? '자료 없음' : typeof c === 'number' ? short(c) : String(c),
            x + i * colW + 14,
            y + h,
            { size: 16, color: '#191f28', anchor: 'start' }
          )
        )
      );
      h += 36;
    }
    return { svg: parts.join(''), h: h + 10 };
  }
  if (b.list) {
    for (const it of b.list) {
      parts.push(
        pdfText(it.title, x, y + h, { size: 17, weight: 700, color: '#191f28', anchor: 'start' }),
        pdfText(it.meta, x, y + h + 26, { size: 15, color: '#6b7684', anchor: 'start' })
      );
      h += 62;
    }
    return { svg: parts.join(''), h };
  }
  return { svg: parts.join(''), h };
}

export function reportPagesSvg(r: BuiltReport, author: string, now = new Date()): string[] {
  const pages: string[][] = [[]];
  let y = M;
  const head = [
    pdfText('Cora 성과 보고서', M, y, { size: 18, weight: 700, color: '#205b4a', anchor: 'start' }),
    pdfText(`${r.report.name} · ${TEMPLATE_LABEL[r.report.template]}`, M, y + 34, {
      size: 34,
      weight: 700,
      color: '#191f28',
      anchor: 'start',
    }),
    pdfText(
      r.account
        ? `${r.account.handle} · ${SOURCE[r.account.source] ?? r.account.source} · 관측 ${kstDate(r.account.observedAt)} · ${r.account.timezone}`
        : '계정 자료 없음',
      M,
      y + 92,
      { size: 17, color: '#4e5968', anchor: 'start' }
    ),
    pdfText(
      `기간 ${kstDate(r.period.current.start)} ~ ${kstDate(r.period.current.end)} (이전 기간 ${kstDate(r.period.previous.start)} ~ ${kstDate(r.period.previous.end)})`,
      M,
      y + 122,
      { size: 17, color: '#4e5968', anchor: 'start' }
    ),
  ];
  if (r.filterText)
    head.push(
      pdfText(r.filterText, M, y + 152, {
        size: 17,
        weight: 700,
        color: '#191f28',
        anchor: 'start',
      })
    );
  pages[0].push(...head);
  y += r.filterText ? 200 : 170;
  for (const b of r.widgets) {
    const blk = widgetBlock(b, M, 0);
    if (y + blk.h > PH - M - 40) {
      pages.push([]);
      y = M;
    }
    pages.at(-1)!.push(`<g transform="translate(0,${y})">${blk.svg}</g>`);
    y += blk.h + 36;
  }
  return pages.map(
    (p, i) =>
      `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}"><rect width="${PW}" height="${PH}" fill="#ffffff"/>${p.join('')}${pdfText(`${author} · ${kstDate(now.toISOString())} 만듦 · ${i + 1}/${pages.length} · 저장한 자료의 기술통계이며 성과 예측이 아닙니다`, M, PH - M + 20, { size: 13, color: '#8b95a1', anchor: 'start' })}</svg>`
  );
}

/** 그림 쪽들을 A4 PDF로 묶는다(글자는 그림이라 고칠 수 없다). */
export function imagesPdf(pages: { rgb: Buffer; width: number; height: number }[]) {
  const objects: Buffer[] = [],
    object = (t: string) => objects.push(Buffer.from(t, 'ascii'));
  const stream = (dict: string, bytes: Buffer) =>
    objects.push(
      Buffer.concat([
        Buffer.from(`<< ${dict} /Length ${bytes.byteLength} >>\nstream\n`, 'ascii'),
        bytes,
        Buffer.from('\nendstream', 'ascii'),
      ])
    );
  object('<< /Type /Catalog /Pages 2 0 R >>');
  object(
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`
  );
  for (const [i, p] of pages.entries()) {
    const n = 3 + i * 3;
    object(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /P ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`
    );
    stream('', Buffer.from('q\n595 0 0 842 0 0 cm\n/P Do\nQ\n', 'ascii'));
    stream(
      `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode`,
      deflateSync(p.rgb)
    );
  }
  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')],
    offsets: number[] = [];
  let offset = parts[0].length;
  for (const [i, body] of objects.entries()) {
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    offsets.push(offset);
    parts.push(part);
    offset += part.length;
  }
  parts.push(
    Buffer.from(
      `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
      'ascii'
    )
  );
  return Buffer.concat(parts);
}

export async function renderReportPdf(r: BuiltReport, author: string, now = new Date()) {
  const pages = [];
  for (const svg of reportPagesSvg(r, author, now)) {
    const { data, info } = await sharp(Buffer.from(svg), { limitInputPixels: PW * PH * 2 })
      .flatten({ background: '#ffffff' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    pages.push({ rgb: data, width: info.width, height: info.height });
  }
  return { bytes: imagesPdf(pages), pageCount: pages.length };
}
