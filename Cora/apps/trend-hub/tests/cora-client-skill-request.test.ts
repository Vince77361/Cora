import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestClientSkill,
  SkillIdentityError,
  type SkillRequest,
} from '../lib/cora/client-skill-request';
import type { ClientSkill, ClientSkillUse } from '../lib/cora/client-skills';
const actor = '11111111-1111-4111-8111-111111111111',
  client = '22222222-2222-4222-8222-222222222222',
  id = '33333333-3333-4333-8333-333333333333',
  projectId = '44444444-4444-4444-8444-444444444444',
  useId = '55555555-5555-4555-8555-555555555555',
  other = '66666666-6666-4666-8666-666666666666';
const skill: ClientSkill = {
  id,
  clientId: client,
  version: 1,
  name: '검토 절차',
  procedure: '원문을 읽는다.\n한 메시지를 고른다.',
  template: '제목: {{핵심}}',
  prohibited: '가격을 만들지 않는다.',
  checklist: '날짜·가격·사진·글자 대조',
  enabled: true,
  changedBy: actor,
  changedAt: '2026-10-13T02:19:43.325Z',
};
const use: ClientSkillUse = {
  id: useId,
  clientId: client,
  projectId,
  projectVersion: 1,
  skillId: id,
  skillVersion: 1,
  skill,
  requestedBy: actor,
  createdAt: skill.changedAt,
};
const project = {
  id: projectId,
  clientId: client,
  version: 1,
  caption: '수정하지 않을 원문',
  slides: [{ headline: '원문' }],
};
type RequestLog = {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
  jsonReads: number;
};
type Hook = (
  n: number,
  log: RequestLog,
  value: Record<string, unknown>
) =>
  | { value?: Record<string, unknown>; status?: number; jsonHook?: () => void | Promise<void> }
  | undefined;
function harness(hook?: Hook) {
  const calls: RequestLog[] = [];
  const fetcher = (async (input, init) => {
    const url = String(input),
      method = init?.method ?? 'GET',
      body = init?.body ? JSON.parse(String(init.body)) : null,
      log = { url, method, body, jsonReads: 0 };
    calls.push(log);
    let value: Record<string, unknown>;
    const params = new URLSearchParams(url.split('?')[1]);
    if (url === '/api/cora/session') value = { user: { id: actor } };
    else if (url.startsWith('/api/cora/projects/')) value = { project: structuredClone(project) };
    else if (body?.action === 'save')
      value = {
        skill: {
          ...skill,
          ...body.fields,
          version: body.id ? Number(body.expectedVersion) + 1 : 1,
        },
      };
    else if (body?.action === 'prepare-use') value = { use: structuredClone(use) };
    else if (params.has('useId'))
      value = { use: structuredClone(use), skillCurrent: true, projectCurrent: true };
    else if (params.has('id'))
      value = { skill: structuredClone(skill), currentVersion: 1, current: true };
    else value = { clientId: client, skills: [structuredClone(skill)] };
    const changed = hook?.(calls.length, log, value),
      status = changed?.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        log.jsonReads++;
        await changed?.jsonHook?.();
        return changed?.value ?? value;
      },
    } as Response;
  }) as typeof fetch;
  return { calls, fetcher };
}
const prepare: SkillRequest = { kind: 'prepare', skill, projectId, projectVersion: 1 };
function request(
  op: SkillRequest,
  h: ReturnType<typeof harness>,
  current = () => true,
  signal = new AbortController().signal
) {
  return requestClientSkill(actor, client, op, { current, signal, fetcher: h.fetcher });
}
test('listing and selected version reads perform GET only, preserving fields and historical version status', async () => {
  const a = harness();
  const list = await request({ kind: 'list' }, a);
  assert.equal(list?.kind, 'list');
  assert.equal(a.calls.length, 3);
  assert.ok(a.calls.every(x => x.method === 'GET'));
  const b = harness((n, _l, v) =>
    n === 2 ? { value: { ...v, currentVersion: 2, current: false } } : undefined
  );
  assert.deepEqual(await request({ kind: 'read', id, version: 1 }, b), {
    kind: 'read',
    skill,
    currentVersion: 2,
    current: false,
  });
  assert.ok(b.calls[1].url.includes('version=1'));
  assert.ok(b.calls.every(x => x.method === 'GET'));
});
test('explicit save sends one exact scoped POST and returns matching canonical fields after final actor check', async () => {
  const h = harness(),
    fields = {
      name: ' 검토 절차 ',
      procedure: skill.procedure,
      template: skill.template,
      prohibited: skill.prohibited,
      checklist: skill.checklist,
      enabled: true,
    };
  const out = await request({ kind: 'save', fields }, h);
  assert.equal(out?.kind, 'save');
  assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  assert.deepEqual(h.calls[1].body, {
    action: 'save',
    clientId: client,
    fields: { ...fields, name: '검토 절차' },
  });
  assert.equal(fields.name, ' 검토 절차 ');
});
test('current manual preparation checks skill/work/actor before one POST and verifies the frozen snapshot and source afterward', async () => {
  const h = harness(),
    before = JSON.stringify({ skill, use, project });
  assert.deepEqual(await request(prepare, h), { kind: 'prepare', use });
  assert.equal(h.calls.length, 8);
  assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  assert.deepEqual(h.calls[4].body, {
    action: 'prepare-use',
    clientId: client,
    id,
    expectedVersion: 1,
    projectId,
    projectVersion: 1,
  });
  assert.equal(JSON.stringify({ skill, use, project }), before);
});
test('historical use reads retain original criteria and accept explicit current=false without preparing another use', async () => {
  const h = harness((n, _l, v) =>
    n === 2 ? { value: { ...v, skillCurrent: false, projectCurrent: false } } : undefined
  );
  assert.deepEqual(await request({ kind: 'read-use', id: useId }, h), {
    kind: 'read-use',
    use,
    skillCurrent: false,
    projectCurrent: false,
  });
  assert.ok(h.calls.every(x => x.method === 'GET'));
});
test('actor changes before action or after a save/prepare prevent current result delivery; no automatic retry', async () => {
  for (const op of [{ kind: 'list' }, { kind: 'save', fields: skill }, prepare] as SkillRequest[]) {
    const before = harness(n => (n === 1 ? { value: { user: { id: other } } } : undefined));
    await assert.rejects(request(op, before), SkillIdentityError);
    assert.equal(before.calls.length, 1);
    assert.equal(before.calls.filter(x => x.method === 'POST').length, 0);
    const last = op.kind === 'prepare' ? 8 : 3,
      h = harness(n => (n === last ? { value: { user: { id: other } } } : undefined));
    await assert.rejects(request(op, h), SkillIdentityError);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, op.kind === 'list' ? 0 : 1);
  }
});
test('changed skill bytes/version, disabled state or wrong work scope rejects before preparation writes', async () => {
  for (const value of [
    { skill: { ...skill, procedure: '새 절차' }, currentVersion: 1, current: true },
    { skill: { ...skill, enabled: false }, currentVersion: 1, current: true },
    { skill: { ...skill, version: 2 }, currentVersion: 2, current: true },
  ]) {
    const h = harness(n => (n === 2 ? { value } : undefined));
    await assert.rejects(request(prepare, h), /스킬이 바뀌었/);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 0);
  }
  for (const p of [
    { ...project, version: 2 },
    { ...project, clientId: other },
    { ...project, id: other },
  ]) {
    const h = harness(n => (n === 3 ? { value: { project: p } } : undefined));
    await assert.rejects(request(prepare, h), /저장 작업/);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 0);
  }
});
test('wrong returned snapshot, stale final flags or same-version work byte changes reject after one POST', async () => {
  for (const [n, value] of [
    [5, { use: { ...use, requestedBy: other } }],
    [5, { use: { ...use, skill: { ...skill, checklist: '다른 기준' } } }],
    [6, { use, skillCurrent: false, projectCurrent: true }],
    [7, { project: { ...project, caption: '달라진 원문' } }],
  ] as [number, Record<string, unknown>][]) {
    const h = harness(step => (step === n ? { value } : undefined));
    await assert.rejects(request(prepare, h), /사본|바뀌었/);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
    assert.equal(h.calls.length, n);
  }
});
test('invalidated generation at every JSON await discards values/errors, including a return to old input values', async () => {
  for (let stop = 1; stop <= 8; stop++) {
    let generation = 0;
    const expected = generation,
      h = harness(n =>
        n === stop
          ? {
              jsonHook: () => {
                generation++;
                generation++;
              },
            }
          : undefined
      );
    assert.equal(await request(prepare, h, () => generation === expected), null);
    assert.equal(h.calls.length, stop);
    assert.equal(h.calls.filter(x => x.method === 'POST').length, stop >= 5 ? 1 : 0);
  }
  let current = true;
  const h = harness(n =>
    n === 2
      ? {
          jsonHook: () => {
            current = false;
            throw new Error('late JSON error');
          },
        }
      : undefined
  );
  assert.equal(await request({ kind: 'read', id }, h, () => current), null);
  assert.equal(h.calls.length, 2);
});
test('fetch completion invalidation skips JSON and aborted initial calls never reach the server', async () => {
  let current = true,
    calls = 0,
    jsonReads = 0;
  const fetcher = (async () => {
    calls++;
    current = false;
    return {
      ok: true,
      json: async () => {
        jsonReads++;
        return {};
      },
    } as Response;
  }) as typeof fetch;
  assert.equal(
    await requestClientSkill(
      actor,
      client,
      { kind: 'list' },
      { current: () => current, signal: new AbortController().signal, fetcher }
    ),
    null
  );
  assert.equal(calls, 1);
  assert.equal(jsonReads, 0);
  const c = new AbortController();
  c.abort();
  const h = harness();
  assert.equal(await request({ kind: 'list' }, h, () => true, c.signal), null);
  assert.equal(h.calls.length, 0);
});
test('explicit HTTP rejection or network failure does not replay a write; malformed responses are not repaired', async () => {
  const h = harness(n =>
    n === 2 ? { status: 409, value: { error: '스킬 버전 충돌' } } : undefined
  );
  await assert.rejects(
    request({ kind: 'save', fields: skill, id, expectedVersion: 1 }, h),
    /스킬 버전 충돌/
  );
  assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  let posts = 0;
  const fetcher = (async (_input, init) => {
    if (init?.method === 'POST') {
      posts++;
      throw new Error('synthetic network');
    }
    return { ok: true, json: async () => ({ user: { id: actor } }) } as Response;
  }) as typeof fetch;
  await assert.rejects(
    requestClientSkill(
      actor,
      client,
      { kind: 'save', fields: skill },
      { current: () => true, signal: new AbortController().signal, fetcher }
    ),
    /synthetic network/
  );
  assert.equal(posts, 1);
  const malformed = harness(n =>
    n === 2 ? { value: { clientId: other, skills: [skill] } } : undefined
  );
  await assert.rejects(request({ kind: 'list' }, malformed), /목록/);
  assert.equal(malformed.calls.length, 2);
});
test('invalid local fields and versions cause no POST; mismatched saved fields cannot replace typed content', async () => {
  for (const op of [
    { kind: 'save', fields: { ...skill, checklist: '' } },
    { kind: 'read', id, version: 101 },
    { kind: 'prepare', skill: { ...skill, enabled: false }, projectId, projectVersion: 1 },
  ] as SkillRequest[]) {
    const h = harness();
    await assert.rejects(request(op, h));
    assert.equal(h.calls.filter(x => x.method === 'POST').length, 0);
  }
  const h = harness(n =>
    n === 2 ? { value: { skill: { ...skill, procedure: '서버의 다른 값' } } } : undefined
  );
  await assert.rejects(request({ kind: 'save', fields: skill }, h), /현재 입력과 다릅니다/);
  assert.equal(h.calls.filter(x => x.method === 'POST').length, 1);
  assert.equal(skill.procedure, '원문을 읽는다.\n한 메시지를 고른다.');
});
