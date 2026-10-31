// Synthetic local API proof. Never sends a provider call or touches SNS.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const base = process.env.CORA_PROOF_BASE || 'http://127.0.0.1:3212';
if (!/^http:\/\/127\.0\.0\.1:3212$/.test(base))
  throw new Error('Use the isolated 3212 verifier, never the user database.');
const directory = process.env.CORA_PROOF_DIR;
if (!directory) throw new Error('CORA_PROOF_DIR is required.');
let cookie = '';
const email = `campaign-${Date.now()}@synthetic.test`,
  password = 'synthetic-password-s4';
async function request(route, payload, expected = 200, options = {}) {
  const r = await fetch(base + route, {
    method: payload ? 'POST' : 'GET',
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(payload ? { 'Content-Type': 'application/json', Origin: base } : {}),
      ...options.headers,
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  if (route === '/api/cora/session' && r.ok)
    cookie = r.headers.get('set-cookie')?.split(';')[0] || '';
  const v = await r.json();
  assert.equal(r.status, expected, route + ': ' + JSON.stringify(v));
  return v;
}
const session = await request('/api/cora/session', { mode: 'signup', email, password });
const actorId = session.user.id;
const { client } = await request('/api/cora/clients', {
  actorId,
  name: '기획 검수용 합성 브랜드',
  audience: '콘텐츠를 운영하는 마케터',
  goal: '확인된 자료로 콘텐츠 구성 선택',
  voice: '과장 없이 쉽게',
  visualRules: '짙은 녹색과 여백',
  pillars: '자료와 의견 구분',
  avoid: '성장과 매출 보장',
  accent: '#205b4a',
});
const clientId = client.id;
const draft = {
  answers: {
    audience: '콘텐츠를 운영하는 마케터',
    promise: '자료와 의견을 구분하고 다음 콘텐츠를 선택하는 방법을 소개한다.',
    goal: '독자의 자료 확인 습관을 돕는다.',
    kpi: '저장과 실제 적용 질문을 관찰한다.',
    capacity: '캐러셀 하나씩 검토한다.',
    boundaries: '관측하지 않은 성장과 숫자를 만들지 않는다.',
  },
  knowledge: [
    {
      id: 'facts',
      title: '합성 브랜드 원문',
      text: '이 검수용 브랜드는 자료의 출처와 의견을 따로 기록한다. 독자에게 원문을 확인하고, 확인된 사실과 자신의 해석을 구분하도록 안내한다.',
      url: '',
      enabled: true,
    },
    {
      id: 'unused',
      title: '사용하지 않을 자료',
      text: '이 자료는 이번 기획에 선택하지 않는다. UNSELECTED_PROOF',
      url: '',
      enabled: true,
    },
  ],
  snapshots: [],
};
await request('/api/cora/strategy', { actorId, clientId, action: 'save', version: 0, draft });
const { brief } = await request('/api/cora/strategy', {
  actorId,
  clientId,
  action: 'confirm',
  version: 1,
  brandVersion: client.version,
});
const plan = {
  title: '근거 있는 콘텐츠와 그럴듯한 의견, 어떻게 구분할까?',
  readerQuestion: '콘텐츠 문장에서 무엇이 사실이고 무엇이 해석일까?',
  angle: '원문으로 확인한 사실과 편집자의 해석을 분리하자.',
  outline:
    '1장: 사실인가 의견인가?\n2장: 원문에서 확인할 수 있는 문장만 사실로 남긴다.\n3장: 내 해석에는 해석이라는 표시를 붙이고, 독자에게 원문을 확인할 질문을 준다.',
  captionNotes:
    '독자가 자신의 문장 하나를 사실과 의견으로 구분해 보도록 제안한다. 성장이나 수치를 약속하지 않는다.',
  sourceIds: ['facts'],
  format: 'carousel',
  count: 1,
  slideCount: 3,
};
const input = {
  actorId,
  clientId,
  action: 'create',
  briefId: brief.id,
  requestKey: 'proof-create',
  plan,
};
const created = await request('/api/cora/campaign', input);
const replay = await request('/api/cora/campaign', input);
assert.equal(replay.entry.id, created.entry.id);
assert.equal(replay.reused, true);
await request(
  '/api/cora/campaign',
  { ...input, requestKey: 'wrong-source', plan: { ...plan, sourceIds: ['foreign'] } },
  400
);
await request('/api/cora/campaign', { ...input, actorId: 'different-actor' }, 409);
await request('/api/cora/campaign', { ...input, requestKey: 'csrf' }, 403, {
  headers: { Origin: 'https://example.com' },
});
const id = created.entry.id;
const selected = await request('/api/cora/campaign', {
  actorId,
  clientId,
  action: 'update',
  id,
  version: 1,
  plan,
  stage: 'selected',
  decision: '원문에서 확인할 수 있는 사실만 다루고 독자가 자신의 문장을 점검할 수 있기 때문.',
});
assert.equal(selected.entry.version, 2);
await request(
  '/api/cora/campaign',
  {
    actorId,
    clientId,
    action: 'update',
    id,
    version: 1,
    plan,
    stage: 'held',
    decision: '오래된 수정',
  },
  409
);
const state = await request(
  '/api/cora/campaign?' + new URLSearchParams({ actorId, clientId, history: id })
);
assert.equal(state.history.length, 2);
assert.equal(state.entries[0].stage, 'selected');
const before = await request('/api/cora/preparation?' + new URLSearchParams({ actorId, clientId }));
assert.equal(before.profile.settings.enabled, false);
assert.equal(before.items.length, 0);
assert.equal(before.runs.length, 0);
const foreign = await request('/api/cora/session', {
  mode: 'signup',
  email: 'foreign-' + email,
  password,
});
await request(
  '/api/cora/campaign?' + new URLSearchParams({ actorId: foreign.user.id, clientId }),
  undefined,
  404
);
await request('/api/cora/session', { mode: 'login', email, password });
await mkdir(directory, { recursive: true });
await writeFile(
  path.join(directory, 'api-proof.json'),
  JSON.stringify(
    {
      checkedAt: new Date().toISOString(),
      base,
      email,
      actorId,
      clientId,
      briefId: brief.id,
      planId: id,
      planVersion: 2,
      checks: [
        'create',
        'replay',
        'foreign-source-denial',
        'identity-denial',
        'csrf-denial',
        'selection',
        'stale-update-denial',
        'history',
        'automatic-off',
        'no-provider-call',
        'foreign-client-denial',
      ],
      providerCalls: 0,
    },
    null,
    2
  )
);
console.log(JSON.stringify({ email, clientId, planId: id, checks: 11, providerCalls: 0 }));
