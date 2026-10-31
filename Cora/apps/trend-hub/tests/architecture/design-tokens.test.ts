import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    if (['node_modules', '.next', '__tests__', '.git', 'tests'].includes(name)) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const files = ['app', 'components', 'features', 'hooks', 'lib'].flatMap(d =>
  walk(path.join(root, d))
);
const rel = (f: string) => path.relative(root, f);

// 화면 코드(tsx)의 색은 토큰 이름으로만 쓴다. 카드·영상 안의 색은 utils의 상수 모듈(.ts)에 둔다.
test('기능 코드에 16진수 색 값이 없다', () => {
  const hex = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3,4}\b/;
  const offenders = files
    .filter(f => f.endsWith('.tsx'))
    .filter(f =>
      readFileSync(f, 'utf8')
        .split('\n')
        .some(l => hex.test(l.replace(/&#\d+;|href="#[\w-]*"|id="#[\w-]*"/g, '')))
    )
    .map(rel);
  assert.deepEqual(offenders, []);
});

test('CSS 모듈과 !important가 없다', () => {
  assert.deepEqual(files.filter(f => f.endsWith('.module.css')).map(rel), []);
  const importing = files
    .filter(f => /\.(ts|tsx)$/.test(f))
    .filter(f => /\.module\.css/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(importing, []);
  const important = files
    .filter(f => /\.(css|ts|tsx)$/.test(f))
    .filter(f => /!important/.test(readFileSync(f, 'utf8')))
    .map(rel);
  assert.deepEqual(important, []);
});
