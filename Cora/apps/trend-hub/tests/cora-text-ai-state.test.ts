// AI 글쓰기가 꺼진 서버: 버튼을 누르기 전에 같은 이유를 보여 주고(세션 응답), 눌러도 같은 말로 막는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TEXT_AI_OFF, textAiState } from '@/lib/cora/gateway';

test('꺼진 서버는 이유를, 켜진 서버는 켜짐을 알린다', () => {
  assert.deepEqual(textAiState({ CORA_GATEWAY: 'offline' }), {
    enabled: false,
    reason: TEXT_AI_OFF,
  });
  assert.deepEqual(textAiState({ CORA_GATEWAY: 'portable' }), { enabled: true, reason: '' });
  assert.deepEqual(textAiState({}), { enabled: true, reason: '' });
  assert.match(TEXT_AI_OFF, /데모 서버/);
});
test('AI 버튼 화면이 미리 이유를 쓴다', () => {
  for (const f of [
    'components/cora/studio.tsx',
    'components/cora/strategy-workspace.tsx',
    'components/cora/loop.tsx',
    'components/cora/preparation-workspace.tsx',
    'features/video/components/nle/inspector.tsx',
    'features/video/components/shorts-maker.tsx',
  ])
    assert.match(readFileSync(f, 'utf8'), /textAiOff\(useTextAi\(\)\)/, f);
  assert.match(readFileSync('app/api/cora/session/route.ts', 'utf8'), /textAi: textAiState\(\)/);
});
