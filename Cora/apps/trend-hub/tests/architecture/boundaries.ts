// 구조 경계 검사 도구(새 뼈대 11/1). 규칙:
//  ① features/A → features/B 는 B의 index.ts·server.ts 로만
//  ② app → features 는 공개 입구로만
//  ③ lib → features·app 금지(단 lib/db → features/*/server.ts 는 조립 자리라 허용)
//  ④ components/ui → features·app 금지
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';

export type FileImports = { path: string; imports: string[] };

const PUBLIC_ENTRY = /^features\/[^/]+\/(index|server)\.tsx?$/;
const featureOf = (p: string) => /^features\/([^/]+)\//.exec(p)?.[1];

export function checkBoundaries(files: FileImports[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const from = file.path,
      fromFeature = featureOf(from);
    for (const to of file.imports) {
      const toFeature = featureOf(to);
      if (toFeature && toFeature !== fromFeature && !PUBLIC_ENTRY.test(to))
        out.push(`${from} → ${to}: 다른 기능은 공개 입구(index.ts·server.ts)로만 부를 수 있어요`);
      // lib/db는 테이블을 가진 기능 모듈을 조립하는 자리라 기능의 server.ts는 부를 수 있다(Task 11에서 마이그레이션으로 뒤집는다).
      const assembly = from.startsWith('lib/db/') && /^features\/[^/]+\/server\.ts$/.test(to);
      if (
        from.startsWith('lib/') &&
        !assembly &&
        (to.startsWith('features/') || to.startsWith('app/'))
      )
        out.push(`${from} → ${to}: lib은 기능·app을 부르면 안 돼요`);
      if (
        from.startsWith('components/ui/') &&
        (to.startsWith('features/') || to.startsWith('app/'))
      )
        out.push(`${from} → ${to}: components/ui는 기능·app을 부르면 안 돼요`);
    }
  }
  return out;
}

const ROOTS = ['app', 'components', 'features', 'hooks', 'lib'];
const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = path.posix.join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
}

/** 저장소의 코드 파일(시험 제외)과 그 파일이 부르는 저장소 안 파일 목록. */
export function readRepoImports(root: string): FileImports[] {
  const files: string[] = [];
  for (const r of ROOTS) if (existsSync(path.join(root, r))) walk(r, files);
  const known = new Set(files);
  const resolve = (from: string, spec: string) => {
    const base = spec.startsWith('@/')
      ? spec.slice(2)
      : spec.startsWith('.')
        ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec))
        : null;
    if (!base) return null;
    return (
      [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`, base].find(c =>
        known.has(c)
      ) ?? null
    );
  };
  return files.map(f => ({
    path: f,
    imports: [...readFileSync(path.join(root, f), 'utf8').matchAll(IMPORT)]
      .map(m => resolve(f, m[1]))
      .filter((x): x is string => !!x),
  }));
}
