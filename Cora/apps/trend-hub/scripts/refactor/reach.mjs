// 남길 진입점(entries.json)에서 import를 따라가 닿는 파일과 안 닿는 파일을 센다(새 뼈대 작업 11/1).
// 사용: node scripts/refactor/reach.mjs [--entries scripts/refactor/entries.json] [--list]
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const entriesFile = opt('--entries', 'scripts/refactor/entries.json');
const ROOTS = ['app', 'lib', 'components', 'features', 'hooks'];
const TOP = ['middleware.ts', 'instrumentation.ts'];
const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

function walk(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
}

const files = TOP.filter(existsSync);
for (const r of ROOTS) if (existsSync(r)) walk(r, files);
const known = new Set(files);

function resolve(from, spec) {
  let base;
  if (spec.startsWith('@/')) base = spec.slice(2);
  else if (spec.startsWith('.')) base = path.normalize(path.join(path.dirname(from), spec));
  else return null;
  for (const c of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base])
    if (known.has(c)) return c;
  return null;
}

const graph = new Map();
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  const deps = new Set();
  for (const m of text.matchAll(IMPORT)) {
    const r = resolve(f, m[1]);
    if (r) deps.add(r);
  }
  graph.set(f, deps);
}

export function reach(entries) {
  const seen = new Set();
  const stack = [...entries];
  while (stack.length) {
    const x = stack.pop();
    if (seen.has(x) || !graph.has(x)) continue;
    seen.add(x);
    stack.push(...graph.get(x));
  }
  return seen;
}

const entries = JSON.parse(readFileSync(entriesFile, 'utf8')).entries.filter(e => known.has(e));
const reached = reach(entries);
const code = files.filter(f => /^(lib|components|features)\//.test(f));
const dead = code.filter(f => !reached.has(f));
console.log(
  `진입점 ${entries.length}개, 닿는 파일 ${reached.size}개, 안 닿는 파일 ${dead.length}개 (lib·components·features ${code.length}개 중)`
);
if (args.includes('--list')) console.log(dead.sort().join('\n'));
