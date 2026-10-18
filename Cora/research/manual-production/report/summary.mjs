import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT_ROOT } from '../lib/paths.mjs';
const LIMIT = { card: 10, short: 15, long: 30 };
const BRANDS = ['math', 'damum', 'cafe'];

export function decide(rows) {
  const out = {};
  for (const format of ['card', 'short', 'long']) {
    const candidates = [];
    const notes = [];
    for (const route of [...new Set(rows.filter(r => r.format === format).map(r => r.route))]) {
      const main = BRANDS.map(b => rows.filter(r => r.format === format && r.route === route && r.brand === b && !r.repro).sort((a, c) => c.version - a.version)[0]);
      const repro = BRANDS.map(b => rows.find(r => r.format === format && r.route === route && r.brand === b && r.repro));
      const why = [];
      if (main.some(r => !r || !r.pass12)) why.push('1·2층 불합격 브랜드 있음');
      if (main.some(r => r && (r.uncertain || !r.l3pass))) why.push('3층 불합격·불확실');
      if (repro.some(r => !r || !r.pass12 || !r.l3pass || r.humanInterventions > 0)) why.push('재현 실패');
      if (main.some(r => r && (r.minutes > LIMIT[format] || r.costKRW > 0))) why.push('시간·비용 초과');
      const mean = main.every(Boolean) ? main.reduce((a, r) => a + r.l3mean, 0) / main.length : 0;
      if (why.length) notes.push(`${route}: ${why.join(', ')}`); else candidates.push({ route, mean });
    }
    candidates.sort((a, b) => b.mean - a.mean);
    out[format] = candidates.length ? { winner: candidates[0].route, reason: `3층 평균 ${candidates[0].mean.toFixed(2)}`, notes } : { winner: null, reason: '아직 자동화 불가', notes };
  }
  return out;
}

async function collect() {
  const rows = [];
  const base = path.join(OUT_ROOT, 'runs');
  for (const brand of await readdir(base).catch(() => [])) for (const format of await readdir(path.join(base, brand))) for (const route of await readdir(path.join(base, brand, format))) {
    for (const v of await readdir(path.join(base, brand, format, route))) {
      const dir = path.join(base, brand, format, route, v);
      const m = await readFile(path.join(dir, 'manifest.json'), 'utf8').then(JSON.parse).catch(() => null);
      const e = await readFile(path.join(dir, 'eval.json'), 'utf8').then(JSON.parse).catch(() => null);
      if (!m || !e) continue;
      rows.push({ brand, format, route, version: m.version, repro: v.startsWith('repro'), pass12: e.pass12, l3mean: e.layer3?.mean ?? 0, l3pass: !!e.layer3?.pass, uncertain: !!e.layer3?.uncertain, judged: !!e.layer3, minutes: m.minutes, humanInterventions: m.humanInterventions, costKRW: m.costKRW, fails: [...(e.layer1?.failures ?? []), ...(e.layer2?.failures ?? [])].map(f => f.check) });
    }
  }
  return rows;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await collect();
  const d = decide(rows);
  const lines = ['| 형식 | 경로 | 브랜드 | 차수 | 1·2층 | 3층 평균 | 3층 | 분 | 개입 | 실패 항목 |', '|---|---|---|---|---|---|---|---|---|---|',
    ...rows.sort((a, b) => `${a.format}${a.route}${a.brand}`.localeCompare(`${b.format}${b.route}${b.brand}`) || a.version - b.version)
      .map(r => `| ${r.format} | ${r.route} | ${r.brand} | ${r.repro ? 'repro' : `v${r.version}`} | ${r.pass12 ? '합격' : '불합격'} | ${r.judged ? r.l3mean : '-'} | ${!r.judged ? '미심사' : r.uncertain ? '불확실' : r.l3pass ? '합격' : '불합격'} | ${r.minutes} | ${r.humanInterventions} | ${[...new Set(r.fails)].join(', ')} |`),
    '', '## 판정', ...Object.entries(d).map(([f, x]) => `- ${f}: ${x.winner ?? '없음'} — ${x.reason}${x.notes.length ? ` (${x.notes.join('; ')})` : ''}`)];
  await writeFile(path.join(OUT_ROOT, '보고서-표.md'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
