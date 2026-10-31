// 구조 경계 검사(새 뼈대 11/1): 기능은 서로의 공개 입구(index.ts·server.ts)로만 부르고,
// app은 얇게, lib은 기능을 거꾸로 부르지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBoundaries, readRepoImports } from './boundaries';

const f = (path: string, ...imports: string[]) => ({ path, imports });

test('기능은 다른 기능의 공개 입구로만 부른다', () => {
  const ok = checkBoundaries([
    f(
      'features/a/services/x.ts',
      'features/b/index.ts',
      'features/b/server.ts',
      'lib/ai/gateway.ts'
    ),
  ]);
  assert.deepEqual(ok, []);
  const bad = checkBoundaries([f('features/a/services/x.ts', 'features/b/services/y.ts')]);
  assert.equal(bad.length, 1);
  assert.match(bad[0], /features\/a\/services\/x\.ts.*features\/b\/services\/y\.ts/);
  assert.deepEqual(checkBoundaries([f('features/a/x.ts', 'features/a/utils/y.ts')]), []);
});

test('app은 기능 내부 파일을 직접 부르지 않는다', () => {
  assert.deepEqual(
    checkBoundaries([
      f(
        'app/studio/page.tsx',
        'features/card-editor/index.ts',
        'components/ui/button.tsx',
        'lib/http/route.ts'
      ),
    ]),
    []
  );
  const bad = checkBoundaries([f('app/api/x/route.ts', 'features/video/services/render.ts')]);
  assert.equal(bad.length, 1);
});

test('lib과 components/ui는 기능·app을 거꾸로 부르지 않는다', () => {
  assert.equal(checkBoundaries([f('lib/ai/gateway.ts', 'features/video/index.ts')]).length, 1);
  assert.equal(
    checkBoundaries([f('components/ui/button.tsx', 'features/video/index.ts')]).length,
    1
  );
  assert.equal(checkBoundaries([f('components/ui/button.tsx', 'app/layout.tsx')]).length, 1);
  assert.deepEqual(checkBoundaries([f('lib/ai/gateway.ts', 'lib/db/open.ts')]), []);
});

test('lib/db는 기능의 서버 입구를 부를 수 있지만 그 밖의 lib은 안 된다', () => {
  assert.deepEqual(checkBoundaries([f('lib/db/store.ts', 'features/brands/server.ts')]), []);
  assert.equal(checkBoundaries([f('lib/db/store.ts', 'features/brands/index.ts')]).length, 1);
  assert.equal(checkBoundaries([f('lib/ai/gateway.ts', 'features/brands/server.ts')]).length, 1);
});

test('실제 저장소는 위반이 0이다', () => {
  assert.deepEqual(checkBoundaries(readRepoImports('.')), []);
});
