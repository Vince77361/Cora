import { test } from 'node:test';
import assert from 'node:assert/strict';
import { integrationStatus, requireIntegration, INTEGRATIONS } from '../lib/cora/integrations';
test('Integrations: status reports configured/missing names without exposing values', () => {
  const env = {
    CORA_META_APP_ID: 'val-Q7Z1',
    CORA_META_APP_SECRET: 'val-Q7Z2',
    CORA_META_REDIRECT_URI: ' ',
  };
  const s = integrationStatus(env);
  const meta = s.find(x => x.id === 'meta')!;
  assert.equal(meta.configured, false);
  assert.deepEqual(meta.missing, ['CORA_META_REDIRECT_URI']);
  assert.ok(!JSON.stringify(s).includes('val-Q7Z'));
  assert.throws(() => requireIntegration('meta', env), /연결 정보가 없습니다/);
  env.CORA_META_REDIRECT_URI = 'http://127.0.0.1:3210/api/cora/connect/instagram/callback';
  assert.equal(integrationStatus(env).find(x => x.id === 'meta')!.configured, true);
  assert.equal(integrationStatus({}).find(x => x.id === 'openai')!.configured, null);
  assert.ok(INTEGRATIONS.every(i => i.features.length > 0));
});
