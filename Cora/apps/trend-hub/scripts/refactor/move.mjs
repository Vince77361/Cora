// 파일 이동 도구(새 뼈대 11/1): move-map.json 대로 git mv 하고 모든 import 경로와 코드 안의 옛 파일 경로 문자열을 고친다.
// 사용: node scripts/refactor/move.mjs [--only <도착 경로 정규식>] [--dry-run] [--map scripts/refactor/move-map.json]
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const only = opt('--only') ? new RegExp(opt('--only')) : null;
const dry = args.includes('--dry-run');
const mapFile = opt('--map', 'scripts/refactor/move-map.json');
const allMoves = JSON.parse(readFileSync(mapFile, 'utf8')).moves;
const moves = new Map(Object.entries(allMoves).filter(([, to]) => !only || only.test(to)));

const ROOTS = ['app', 'lib', 'components', 'features', 'hooks', 'tests', 'scripts'];
const TOP = ['middleware.ts', 'instrumentation.ts', 'next.config.mjs', 'tailwind.config.ts'];
const TEXT = /\.(ts|tsx|mjs|js|css|json|md)$/;
const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next') continue;
    const p = path.posix.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (TEXT.test(name)) files.push(p);
  }
}
for (const r of ROOTS) if (existsSync(r)) walk(r);
for (const t of TOP) if (existsSync(t)) files.push(t);
const known = new Set(files);

const IMPORT = /((?:from|import)\s*\(?\s*)(['"])([^'"\n]+)\2/g;
const CODE = /\.(ts|tsx|mjs)$/;

function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.'))
    base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`])
    if (known.has(c)) return c;
  return null;
}
function specFor(newFrom, newTo) {
  let t = newTo.replace(/\.(ts|tsx)$/, '');
  if (/\/index$/.test(t)) t = t.slice(0, -'/index'.length);
  if (path.posix.dirname(newFrom) === path.posix.dirname(newTo)) {
    const b = path.posix.basename(t);
    return /\.(css|json)$/.test(newTo) ? `./${path.posix.basename(newTo)}` : `./${b}`;
  }
  return `@/${t}`;
}

const out = new Map(); // 새 경로 → 새 내용
let rewrites = 0;
const oldPaths = [...moves.keys()].sort((a, b) => b.length - a.length);
for (const f of files) {
  const nf = moves.get(f) ?? f;
  let text = readFileSync(f, 'utf8');
  const before = text;
  if (CODE.test(f)) {
    text = text.replace(IMPORT, (m, pre, q, spec) => {
      const t = resolve(f, spec);
      if (!t) return m;
      const nt = moves.get(t) ?? t;
      if (nt === t && nf === f) return m;
      const ns = specFor(nf, nt);
      if (ns === spec) return m;
      rewrites++;
      return `${pre}${q}${ns}${q}`;
    });
  }
  // 코드·시험 안에 글자로 적힌 옛 파일 경로('features/card-editor/components/studio.tsx' 같은 것)
  if (/^(tests|scripts|features|lib|components)\//.test(f) || f.endsWith('.md')) {
    for (const op of oldPaths) {
      if (text.includes(op)) text = text.split(op).join(moves.get(op));
      // 확장자 없이 적은 경로('lib/cora/store')도 따옴표 앞에서만 바꾼다
      if (/\.(ts|tsx)$/.test(op)) {
        const o = op.replace(/\.(ts|tsx)$/, ''),
          n = moves.get(op).replace(/\.(ts|tsx)$/, '');
        text = text.replace(
          new RegExp(`${o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=['"\`])`, 'g'),
          n
        );
      }
    }
  }
  if (nf !== f || text !== before) out.set(nf, { old: f, text, changed: text !== before });
}
console.log(`옮길 파일 ${moves.size}개, import 고침 ${rewrites}곳`);
if (dry) process.exit(0);
for (const [nf, v] of out) {
  if (nf !== v.old) {
    mkdirSync(path.dirname(nf), { recursive: true });
    execFileSync('git', ['mv', v.old, nf]);
  }
  if (v.changed) writeFileSync(nf, v.text);
}
console.log('끝');
