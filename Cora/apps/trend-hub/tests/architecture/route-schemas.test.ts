import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consentInput, settingsInput } from '@/features/auth/server';
import { clientAccountsInput, clientSaveInput } from '@/features/brands/server';
import { recoveryInput, revisionsInput } from '@/features/card-editor/server';
import { reviewsInput } from '@/features/library/server';
import { photoInput } from '@/features/photo-planning/server';
import { preparationInput } from '@/features/planning/server';

// zod 4에서 z.unknown() 키는 필수다. 값을 기능 코드가 검사하는 선택 필드는 없어도 통과해야 한다.
test('요청 스키마는 선택 필드를 생략한 최소 본문을 통과시킨다', () => {
  const ok: [string, { safeParse: (v: unknown) => { success: boolean } }, unknown][] = [
    ['고객사 저장(새로 만들기)', clientSaveInput, { name: '새 브랜드' }],
    [
      '계정 연결 해제',
      clientAccountsInput,
      { clientId: '0b8f6f0e-1111-4222-8333-444455556666', action: 'unbind' },
    ],
    ['초안 복구 지우기', recoveryInput, { actorId: 'u1', action: 'clear' }],
    ['버전 복원', revisionsInput, { action: 'restore' }],
    ['검토 취소', reviewsInput, { action: 'cancel' }],
    ['사진 작업', photoInput, {}],
    ['제작 준비', preparationInput, { clientId: 'c1', action: 'generate' }],
    ['알림 설정', settingsInput, { action: 'set-pref', kind: 'review_requested' }],
    ['동의', consentInput, { agree: true, version: 'v1' }],
  ];
  for (const [name, schema, body] of ok) assert.ok(schema.safeParse(body).success, name);
});

test('필수 필드가 빠지면 통과시키지 않는다', () => {
  assert.ok(!consentInput.safeParse({ agree: false, version: 'v1' }).success);
  assert.ok(!recoveryInput.safeParse({ action: 'clear' }).success);
  assert.ok(!preparationInput.safeParse({ action: 'generate' }).success);
});
