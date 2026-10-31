import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestSkillCards } from '../lib/cora/skill-card-request';
import { SkillIdentityError } from '../lib/cora/client-skill-request';
import { outline, sampleBrief, validateDraft } from '../lib/cora/model';
import type { ClientSkillUse } from '../lib/cora/client-skills';
const actor = '11111111-1111-4111-8111-111111111111',
  client = '22222222-2222-4222-8222-222222222222',
  skillId = '33333333-3333-4333-8333-333333333333',
  projectId = '44444444-4444-4444-8444-444444444444',
  id = '55555555-5555-4555-8555-555555555555',
  other = '66666666-6666-4666-8666-666666666666';
const skill = {
  name: '현재 절차',
  procedure: '원문 읽기',
  template: '제목',
  prohibited: '창작 가격 금지',
  checklist: '원문 대조',
  enabled: true,
  id: skillId,
  clientId: client,
  version: 1,
  changedBy: actor,
  changedAt: '2026-10-13T03:43:13.673Z',
};
const use: ClientSkillUse = {
  id,
  clientId: client,
  projectId,
  projectVersion: 1,
  skillId,
  skillVersion: 1,
  skill,
  requestedBy: actor,
  createdAt: skill.changedAt,
};
const draft = validateDraft({
  ...outline(sampleBrief, { id: 'x', title: '읽기', description: '', structure: '' }),
  clientId: client,
});
const project = {
  ...draft,
  id: projectId,
  version: 1,
  createdAt: skill.changedAt,
  updatedAt: skill.changedAt,
};
const generated = validateDraft({
  ...draft,
  origin: 'llmgw',
  workStatus: 'draft',
  caption: '생성 문안',
});
const reference = Object.fromEntries(
  [
    'id',
    'clientId',
    'projectId',
    'projectVersion',
    'skillId',
    'skillVersion',
    'requestedBy',
    'createdAt',
  ].map(k => [k, use[k as keyof ClientSkillUse]])
);
type Log = { url: string; method: string; body: any; jsonReads: number };
type Hook = (
  n: number,
  log: Log,
  v: any
) =>
  | {
      value?: any;
      ok?: boolean;
      fetchHook?: () => void;
      jsonHook?: () => void;
      throwFetch?: boolean;
    }
  | undefined;
function harness(hook?: Hook) {
  const calls: Log[] = [];
  const fetcher = (async (input, init) => {
    const url = String(input),
      method = init?.method ?? 'GET',
      body = init?.body ? JSON.parse(String(init.body)) : undefined,
      log = { url, method, body, jsonReads: 0 };
    calls.push(log);
    let v: any;
    if (url.endsWith('/session')) v = { user: { id: actor } };
    else if (url.includes('/projects/')) v = { project: structuredClone(project) };
    else if (url.endsWith('/generate'))
      v = {
        draft: structuredClone(generated),
        skillUse: reference,
        model: 'fixture',
        brandRulesChanged: false,
      };
    else if (new URLSearchParams(url.split('?')[1]).has('useId'))
      v = { use: structuredClone(use), skillCurrent: true, projectCurrent: true };
    else v = { skill: structuredClone(skill), currentVersion: 1, current: true };
    const h = hook?.(calls.length, log, v);
    h?.fetchHook?.();
    if (h?.throwFetch) throw new Error('fixture network');
    return {
      ok: h?.ok ?? true,
      json: async () => {
        log.jsonReads++;
        h?.jsonHook?.();
        return h?.value ?? v;
      },
    } as Response;
  }) as typeof fetch;
  return { calls, fetcher };
}
function request(
  h: ReturnType<typeof harness>,
  current = () => true,
  signal = new AbortController().signal
) {
  return requestSkillCards(actor, use, draft, '입력 메모', { current, signal, fetcher: h.fetcher });
}
test('explicit selected snapshot sends one scoped POST, checks source/actor before and after and preserves input bytes', async () => {
  const h = harness(),
    before = JSON.stringify({ draft, use, project });
  assert.deepEqual(await request(h), {
    draft: generated,
    model: 'fixture',
    brandRulesChanged: false,
  });
  assert.equal(h.calls.length, 17);
  assert.deepEqual(
    h.calls.filter(x => x.method === 'POST').map(x => x.body),
    [{ draft, instructions: '입력 메모', skillUseId: id }]
  );
  assert.equal(JSON.stringify({ draft, use, project }), before);
});
test('historical/disabled/different preparation actor and wrong client cannot initiate a generation', async () => {
  for (const v of [
    { use, skillCurrent: false, projectCurrent: true },
    { use, skillCurrent: true, projectCurrent: false },
    { use: { ...use, requestedBy: other }, skillCurrent: true, projectCurrent: true },
    {
      use: { ...use, skill: { ...skill, enabled: false } },
      skillCurrent: true,
      projectCurrent: true,
    },
  ]) {
    const h = harness(n => (n === 2 ? { value: v } : undefined));
    await assert.rejects(request(h));
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 0);
  }
  for (const bad of [
    { ...draft, clientId: other },
    { ...use, requestedBy: other },
  ]) {
    const h = harness();
    await assert.rejects(
      requestSkillCards(
        actor,
        bad === undefined ? use : (('skill' in bad ? bad : use) as ClientSkillUse),
        ('skill' in bad ? draft : bad) as typeof draft,
        '',
        { current: () => true, signal: new AbortController().signal, fetcher: h.fetcher }
      )
    );
    assert.equal(h.calls.length, 0);
  }
});
test('latest instruction bytes and current input/source versions are checked before reservation', async () => {
  for (const [n, v] of [
    [5, { skill: { ...skill, procedure: '다른 절차' }, currentVersion: 1, current: true }],
    [7, { project: { ...project, version: 2 } }],
    [7, { project: { ...project, caption: '새 저장 문안' } }],
  ] as [number, any][]) {
    const h = harness(step => (step === n ? { value: v } : undefined));
    await assert.rejects(request(h));
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 0);
  }
});
test('same-version raw source and frozen snapshot changes during generation discard success after one request', async () => {
  for (const [n, v] of [
    [
      11,
      {
        use: { ...use, skill: { ...skill, checklist: '바뀐 검수' } },
        skillCurrent: true,
        projectCurrent: true,
      },
    ],
    [14, { skill: { ...skill, procedure: '바뀐 절차' }, currentVersion: 1, current: true }],
    [16, { project: { ...project, unknown: 'same-version raw change' } }],
  ] as [number, any][]) {
    const h = harness(step => (step === n ? { value: v } : undefined));
    await assert.rejects(request(h));
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  }
});
test('fresh actor changes before POST or at final delivery prevent result application', async () => {
  for (const n of [1, 3, 8, 10, 17]) {
    const h = harness(step => (step === n ? { value: { user: { id: other } } } : undefined));
    await assert.rejects(request(h), SkillIdentityError);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, n > 9 ? 1 : 0);
  }
});
test('every JSON and fetch await fences input generation and skips late JSON before parsing', async () => {
  for (let n = 1; n <= 17; n++) {
    let generation = 0;
    const h = harness(step =>
      step === n
        ? {
            jsonHook: () => {
              generation += 2;
            },
          }
        : undefined
    );
    assert.equal(await request(h, () => generation === 0), null);
    assert.equal(h.calls.length, n);
    let current = true;
    const f = harness(step =>
      step === n
        ? {
            fetchHook: () => {
              current = false;
            },
          }
        : undefined
    );
    assert.equal(await request(f, () => current), null);
    assert.equal(f.calls[n - 1].jsonReads, 0);
  }
});
test('blocked/aborted/unmounted initial states never fetch; late network and JSON errors are discarded', async () => {
  const h = harness(),
    c = new AbortController();
  c.abort();
  assert.equal(await request(h, () => true, c.signal), null);
  assert.equal(await request(h, () => false), null);
  assert.equal(h.calls.length, 0);
  let current = true;
  const f = harness(n =>
    n === 9
      ? {
          fetchHook: () => {
            current = false;
          },
          throwFetch: true,
        }
      : undefined
  );
  assert.equal(await request(f, () => current), null);
  assert.equal(f.calls.length, 9);
});
test('offline failure preserves input, does not retry, and checks fresh source/session after error', async () => {
  const h = harness(n =>
    n === 9 ? { ok: false, value: { error: 'offline fixture' } } : undefined
  );
  await assert.rejects(request(h), /offline fixture/);
  assert.equal(h.calls.length, 17);
  assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  const f = harness(n =>
    n === 9 ? { throwFetch: true } : n === 17 ? { value: { user: { id: other } } } : undefined
  );
  await assert.rejects(request(f), SkillIdentityError);
  assert.equal(f.calls.filter(x => x.method === 'POST').length, 1);
});
test('mismatched reference and invalid generated scope/status are refused without repairing output', async () => {
  for (const v of [
    {
      draft: generated,
      skillUse: { ...reference, skill: {} },
      model: 'fixture',
      brandRulesChanged: false,
    },
    {
      draft: { ...generated, clientId: other },
      skillUse: reference,
      model: 'fixture',
      brandRulesChanged: false,
    },
    {
      draft: { ...generated, workStatus: 'ready' },
      skillUse: reference,
      model: 'fixture',
      brandRulesChanged: false,
    },
  ]) {
    const h = harness(n => (n === 9 ? { value: v } : undefined));
    await assert.rejects(request(h));
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  }
});
