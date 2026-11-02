// 사람이 누른 새 제작은 fresh(새로 묻기), 확인·자동 작업은 기본(같은 입력에 같은 답). 호출 자리를 고정한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(p, 'utf8');
const FRESH = /fresh: true/;

test('새 제작 호출은 fresh로 새로 묻는다', () => {
  const g = src('features/card-editor/services/generate-api.ts');
  assert.equal((g.match(/fresh: true/g) ?? []).length, 2, '카드 생성·문장 다시 쓰기');
  const e = src('features/video/services/editor-service.ts');
  assert.match(e.slice(e.indexOf("case 'ai-edit'"), e.indexOf("case 'ai-review'")), FRESH);
  assert.match(
    e.slice(e.indexOf("case 'shorts-script'"), e.indexOf("case 'shorts-create'")),
    FRESH
  );
  for (const r of [
    'app/api/cora/platform-design/route.ts',
    'app/api/cora/platform-reference/route.ts',
  ])
    assert.match(src(r), FRESH, r);
  assert.match(src('app/api/cora/preparation/route.ts'), FRESH);
});

test('확인·자동 작업은 같은 입력에 같은 답(fresh 아님)', () => {
  const e = src('features/video/services/editor-service.ts');
  assert.doesNotMatch(
    e.slice(e.indexOf("case 'ai-review'"), e.indexOf("case 'shorts-script'")),
    FRESH
  );
  for (const r of [
    'features/publishing/services/scheduler-runner.ts',
    'features/photo-planning/services/quick-image.ts',
    'features/video/services/shorts-api.ts',
    'app/api/cora/preparation-images/route.ts',
  ])
    assert.doesNotMatch(src(r), FRESH, r);
});
