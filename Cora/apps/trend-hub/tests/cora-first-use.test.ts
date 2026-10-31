// 작업 16 첫 사용 안내: 다섯 단계, 저장된 자료로 완료 판단, 다음 할 일.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstUseSteps, nextFirstUseStep } from '../lib/cora/first-use';
test('처음에는 브랜드 등록이 다음 할 일, 단계가 끝날수록 다음으로 넘어간다', () => {
  const none = firstUseSteps({
    hasBrand: false,
    hasBrief: false,
    projectCount: 0,
    editedProject: false,
    downloaded: false,
  });
  assert.deepEqual(
    none.map(s => s.title),
    [
      '브랜드 등록',
      '독자와 목표 정하기',
      '첫 카드 초안 만들기',
      '문구 고치고 저장',
      'PNG로 내려받기',
    ]
  );
  assert.equal(nextFirstUseStep(none)!.id, 'brand');
  assert.equal(
    nextFirstUseStep(
      firstUseSteps({
        hasBrand: true,
        hasBrief: true,
        projectCount: 1,
        editedProject: false,
        downloaded: false,
      })
    )!.id,
    'edit'
  );
  assert.equal(
    nextFirstUseStep(
      firstUseSteps({
        hasBrand: true,
        hasBrief: true,
        projectCount: 1,
        editedProject: true,
        downloaded: true,
      })
    ),
    null
  );
});
