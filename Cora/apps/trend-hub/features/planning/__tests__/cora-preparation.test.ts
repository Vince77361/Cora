import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/db/store';
import {
  preparationAction,
  preparationState,
  prepareBatch,
  revisePrepared,
  preparationTick,
  preparationModules,
  type PrepGenerator,
} from '@/features/planning/services/preparation-service';
import { defaults } from '@/features/planning/services/preparation-model';
import { AccountService } from '@/features/auth/services/account';
import { backupDatabase, restoreDatabase } from '@/lib/db/database-backup';
import { releaseDenial } from '@/lib/http/release';
const input = {
  name: '합성 북랩',
  audience: '실무자',
  goal: '원문 안내',
  voice: '담백',
  visualRules: '여백',
  pillars: '독서',
  avoid: '무조건 성장',
  accent: '#205b4a',
};
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@prep.test', 'synthetic-password'),
    ed = s.signup('ed@prep.test', 'synthetic-password'),
    other = s.signup('other@prep.test', 'synthetic-password'),
    a = s.clients.save(owner.id, input),
    b = s.clients.save(other.id, input);
  preparationModules(s);
  const settings = {
    ...defaults,
    material: '책을 함께 읽고 실무에 적용하는 합성 브랜드입니다. 이번 자료는 독서모임 소개입니다.',
    count: 2,
    slideCount: 3,
    dailyCallLimit: 10,
  };
  preparationAction(s, owner.id, { action: 'settings', clientId: a.id, version: 0, settings });
  return { s, owner, ed, other, a, b, settings };
}
const data = {
  candidates: Array.from({ length: 2 }, (_, i) => ({
    title: '독서 소재 ' + i,
    reason: '제공 자료의 독서 주제에 맞는 편집 제안',
    sourceIds: ['brief'],
    slides: Array.from({ length: 3 }, (_, j) => ({
      headline: '독서 제목 ' + i + '-' + j,
      body: i + '편 독서 자료를 실무에 적용합니다.',
    })),
    caption: '독서 모임 소개',
  })),
};
const fake: PrepGenerator = async () => ({
  text: JSON.stringify(data),
  provider: 'contract',
  model: 'fixture',
  cost: null,
});
const state = (f: ReturnType<typeof setup>) => preparationState(f.s, f.owner.id, f.a.id);
const action = (f: ReturnType<typeof setup>, v: Record<string, unknown>) =>
  preparationAction(f.s, f.owner.id, { ...v, clientId: f.a.id });
const batch = (f: ReturnType<typeof setup>, key = 'first', generate = fake) =>
  prepareBatch(f.s, f.owner.id, f.a.id, key, { generate });
test('integrated settings, curated batch, inbox decisions, edit, scoped memory, next batch', async () => {
  const f = setup();
  try {
    assert.equal(state(f).items.length, 0);
    await batch(f);
    let x = state(f);
    assert.equal(x.items.length, 2);
    assert.equal(x.items[0].project?.origin, 'llmgw');
    assert.equal(f.s.list(f.owner.id).length, 2);
    const item = x.items[0],
      project = item.project!;
    action(f, { action: 'decide', itemId: item.id, version: item.version, status: 'selected' });
    const saved = action(f, {
      action: 'edit',
      itemId: item.id,
      version: project.version,
      patch: { caption: '직접 수정한 캡션' },
    }) as { project: typeof project };
    assert.equal(saved.project.caption, '직접 수정한 캡션');
    assert.deepEqual(saved.project.slides, project.slides);
    action(f, {
      action: 'feedback',
      itemId: item.id,
      version: saved.project.version,
      scope: 'content',
      target: 'caption',
      note: '이 콘텐츠에만 쓸 피드백',
    });
    action(f, {
      action: 'feedback',
      itemId: item.id,
      version: saved.project.version,
      scope: 'brand',
      target: 'first',
      note: '실무 적용 질문을 표지에 넣기',
    });
    let prompt = '';
    await batch(f, 'next', async (_u, p) => {
      prompt = p;
      return fake(_u, p);
    });
    assert.match(prompt, /실무 적용 질문을 표지에 넣기/);
    assert.doesNotMatch(prompt, /이 콘텐츠에만 쓸 피드백/);
    assert.equal(state(f).items.length, 4);
    assert.equal(state(f).calls, 2);
    const memory = state(f).memory.find(m => m.scope === 'brand')!;
    action(f, { action: 'forget', memoryId: memory.id });
    assert.equal(state(f).memory.find(m => m.id === memory.id)?.active, false);
  } finally {
    f.s.close();
  }
});
test('idempotency, malformed response atomic rollback, no retry or model fallback', async () => {
  const f = setup();
  try {
    let n = 0;
    const generate: PrepGenerator = async (u, p) => {
      n++;
      return fake(u, p);
    };
    await batch(f, 'same', generate);
    assert.equal((await batch(f, 'same', generate)).reused, true);
    assert.equal(n, 1);
    await assert.rejects(
      batch(f, 'bad', async () => ({
        ...(await fake('', '')),
        text: JSON.stringify({
          candidates: [data.candidates[0], { ...data.candidates[1], sourceIds: ['foreign'] }],
        }),
      })),
      /출처/
    );
    assert.equal(state(f).items.length, 2);
    assert.equal(f.s.list(f.owner.id).length, 2);
    assert.equal(state(f).runs[0].state, 'failed');
    assert.equal((await batch(f, 'bad', generate)).reused, true);
    assert.equal(n, 1);
    assert.equal(state(f).calls, 2);
  } finally {
    f.s.close();
  }
});
test('candidate selection, hold and exclusion never mark a draft ready or create review/publication approval', async () => {
  const f = setup();
  try {
    let calls = 0;
    await batch(f, 'decisions', async (u, p) => {
      calls++;
      return fake(u, p);
    });
    const initial = state(f).items[0],
      project = f.s.get(f.owner.id, initial.project!.id)!;
    assert.equal(project.workStatus, 'draft');
    const untouched = state(f).items.find(i => i.id !== initial.id)!;
    for (const status of ['selected', 'held', 'excluded'] as const) {
      const item = state(f).items.find(i => i.id === initial.id)!;
      action(f, { action: 'decide', itemId: item.id, version: item.version, status });
      const after = state(f).items.find(i => i.id === initial.id)!;
      assert.equal(after.status, status);
      assert.equal(after.version, item.version + 1);
      assert.deepEqual(f.s.get(f.owner.id, project.id), project);
      assert.deepEqual(
        state(f).items.find(i => i.id === untouched.id),
        untouched
      );
      assert.deepEqual(f.s.reviews(f.owner.id), []);
      assert.deepEqual(f.s.publications(f.owner.id), []);
      assert.equal(calls, 1);
      assert.throws(
        () =>
          action(f, {
            action: 'decide',
            itemId: item.id,
            version: item.version,
            status: 'selected',
          }),
        /CONFLICT/
      );
      assert.equal(state(f).items.find(i => i.id === initial.id)!.status, status);
    }
  } finally {
    f.s.close();
  }
});
test('partial revision changes named target only, resets approval and captures exact feedback', async () => {
  const f = setup();
  try {
    await batch(f);
    const item = state(f).items[0],
      project = item.project!;
    f.s.save(f.owner.id, { ...project, workStatus: 'ready' }, project.id, project.version);
    const ready = f.s.get(f.owner.id, project.id)!;
    const r = await revisePrepared(
      f.s,
      f.owner.id,
      f.a.id,
      {
        itemId: item.id,
        version: ready.version,
        target: 'headline',
        scope: 'brand',
        note: '더 구체적인 첫 제목',
        requestKey: 'edit-first',
      },
      {
        generate: async () => ({
          text: JSON.stringify({
            headline: '구체적인 실무 제목',
            caption: '버려야 할 변경',
            slides: [],
          }),
          provider: 'contract',
          model: 'fixture',
          cost: null,
        }),
      }
    );
    assert.ok('project' in r);
    const out = f.s.get(f.owner.id, project.id)!;
    assert.equal(out.slides[0].headline, '구체적인 실무 제목');
    assert.equal(out.slides[0].body, ready.slides[0].body);
    assert.deepEqual(out.slides.slice(1), ready.slides.slice(1));
    assert.equal(out.caption, ready.caption);
    assert.equal(out.workStatus, 'draft');
    assert.equal(out.slides[0].id, ready.slides[0].id);
    assert.equal(state(f).memory[0].scope, 'brand');
  } finally {
    f.s.close();
  }
});
test('revision CAS never overwrites edits made while provider response is pending', async () => {
  const f = setup();
  try {
    await batch(f);
    const i = state(f).items[0],
      original = i.project!;
    await assert.rejects(
      revisePrepared(
        f.s,
        f.owner.id,
        f.a.id,
        {
          itemId: i.id,
          version: original.version,
          target: 'caption',
          note: '수정',
          requestKey: 'conflict',
        },
        {
          generate: async () => {
            action(f, {
              action: 'edit',
              itemId: i.id,
              version: original.version,
              patch: { caption: '사람의 새 수정' },
            });
            return {
              text: '{"caption":"늦게 온 AI"}',
              provider: 'fixture',
              model: 'fixture',
              cost: null,
            };
          },
        }
      ),
      /CONFLICT/
    );
    assert.equal(f.s.get(f.owner.id, original.id)?.caption, '사람의 새 수정');
    assert.equal(state(f).memory.length, 0);
  } finally {
    f.s.close();
  }
});
test('settings or brand changes during generation discard all candidates', async () => {
  const f = setup();
  try {
    await assert.rejects(
      batch(f, 'stale', async (u, p) => {
        f.s.clients.save(f.owner.id, { ...input, voice: '새 말투' }, f.a.id, f.a.version);
        return fake(u, p);
      }),
      /STALE_CONTEXT/
    );
    assert.equal(state(f).items.length, 0);
    assert.equal(f.s.list(f.owner.id).length, 0);
    assert.equal(state(f).runs[0].state, 'failed');
  } finally {
    f.s.close();
  }
});
test('owner, client-scoped editor, foreign user isolation; revoked access checked after await', async () => {
  const f = setup();
  try {
    const m = f.s.team.invite(f.owner.id, f.ed.email, 'editor', undefined, [f.a.id]);
    f.s.team.respond(f.ed.id, m.id, true, m.version);
    assert.equal(preparationState(f.s, f.ed.id, f.a.id).client?.access, 'editor');
    assert.throws(() => preparationState(f.s, f.other.id, f.a.id), /NOT_FOUND/);
    assert.throws(
      () =>
        preparationAction(f.s, f.ed.id, {
          action: 'settings',
          clientId: f.a.id,
          version: 1,
          settings: f.settings,
        }),
      /소유자/
    );
    await assert.rejects(
      prepareBatch(f.s, f.ed.id, f.a.id, 'revoke', {
        generate: async (u, p) => {
          f.s.team.remove(
            f.owner.id,
            m.id,
            f.s.team.overview(f.owner.id).members.find(x => x.id === m.id)!.version
          );
          return fake(u, p);
        },
      }),
      /NOT_FOUND/
    );
    assert.equal(state(f).items.length, 0);
  } finally {
    f.s.close();
  }
});
test('strict source ownership, automatic consent, settings CAS and release whitelist', () => {
  const f = setup();
  try {
    assert.throws(
      () =>
        action(f, { action: 'settings', version: 1, settings: { ...f.settings, enabled: true } }),
      /동의/
    );
    assert.throws(
      () => action(f, { action: 'settings', version: 0, settings: f.settings }),
      /CONFLICT/
    );
    assert.throws(
      () =>
        action(f, {
          action: 'settings',
          version: 1,
          settings: { ...f.settings, sourceIds: ['foreign'] },
        }),
      /NOT_FOUND/
    );
    assert.equal(releaseDenial('/prepare', 'GET'), null);
    assert.equal(releaseDenial('/api/cora/preparation', 'POST', { action: 'generate' }), null);
    assert.ok(releaseDenial('/api/cora/preparation', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
  }
});
test('recurring gate, due reservation, feedback replay, cadence, pause and no automatic retry', async () => {
  const f = setup();
  try {
    action(f, {
      action: 'settings',
      version: 1,
      settings: { ...f.settings, enabled: true },
      confirmAutomatic: true,
    });
    let calls = 0;
    const deps = {
      automaticEnabled: true,
      generate: async (u: string, p: string) => {
        calls++;
        return fake(u, p);
      },
    };
    assert.deepEqual(await preparationTick(f.s, { ...deps, automaticEnabled: false }), []);
    await preparationTick(f.s, deps);
    assert.equal(calls, 1);
    await preparationTick(f.s, deps);
    assert.equal(calls, 1);
    assert.ok(Date.parse(state(f).profile.nextAt) > Date.now());
    action(f, { action: 'pause' });
    await preparationTick(f.s, deps);
    assert.equal(calls, 1);
    action(f, {
      action: 'settings',
      version: state(f).profile.version,
      settings: { ...f.settings, enabled: true },
      confirmAutomatic: true,
    });
    await preparationTick(f.s, {
      automaticEnabled: true,
      generate: async () => {
        calls++;
        throw new Error('provider failed');
      },
    });
    assert.equal(state(f).profile.settings.enabled, false);
    await preparationTick(f.s, deps);
    assert.equal(calls, 2);
  } finally {
    f.s.close();
  }
});
test('call limit and backlog block before provider; failed call still consumes reservation', async () => {
  const f = setup();
  try {
    action(f, {
      action: 'settings',
      version: 1,
      settings: { ...f.settings, dailyCallLimit: 1, maxBacklog: 2 },
    });
    await batch(f);
    let n = 0;
    await assert.rejects(
      batch(f, 'limit', async (u, p) => {
        n++;
        return fake(u, p);
      }),
      /CALL_LIMIT/
    );
    assert.equal(n, 0);
    action(f, { action: 'settings', version: 2, settings: { ...f.settings, maxBacklog: 2 } });
    await assert.rejects(batch(f, 'backlog'), /BACKLOG_LIMIT/);
    const i = state(f).items[0];
    action(f, { action: 'decide', itemId: i.id, version: i.version, status: 'excluded' });
    assert.equal(state(f).backlog, 1);
    await assert.rejects(batch(f, 'still-full'), /BACKLOG_LIMIT/);
  } finally {
    f.s.close();
  }
});
test('two connections share claim: repeated pending key and competing key do not call twice', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-prep-test-')),
    file = path.join(dir, 'db.sqlite'),
    f = setup(file),
    second = new CoraStore(file);
  try {
    let resolve!: (v: Awaited<ReturnType<PrepGenerator>>) => void;
    const task = batch(f, 'shared', () => new Promise(r => (resolve = r)));
    const repeated = await prepareBatch(second, f.owner.id, f.a.id, 'shared', {
      generate: async () => {
        throw new Error('must not call');
      },
    });
    assert.equal(repeated.reused, true);
    assert.equal(repeated.run?.state, 'running');
    await assert.rejects(
      prepareBatch(second, f.owner.id, f.a.id, 'other-key', { generate: fake }),
      /BUSY/
    );
    resolve(await fake('', ''));
    await task;
    assert.equal(state(f).calls, 1);
  } finally {
    second.close();
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('uncertain expired call pauses and cannot be replayed or late-applied', async () => {
  const f = setup();
  try {
    action(f, {
      action: 'settings',
      version: 1,
      settings: { ...f.settings, enabled: true },
      confirmAutomatic: true,
    });
    let resolve!: (v: Awaited<ReturnType<PrepGenerator>>) => void;
    const start = Date.now();
    const task = prepareBatch(f.s, f.owner.id, f.a.id, 'uncertain', {
      generate: () => new Promise(r => (resolve = r)),
      now: () => start,
    });
    preparationState(f.s, f.owner.id, f.a.id, start + 11 * 60000);
    assert.equal(state(f).profile.settings.enabled, false);
    assert.equal(state(f).runs[0].state, 'unknown');
    resolve(await fake('', ''));
    await assert.rejects(task, /STALE_CONTEXT|RUN_EXPIRED/);
    assert.equal(state(f).items.length, 0);
    assert.equal((await batch(f, 'uncertain')).reused, true);
  } finally {
    f.s.close();
  }
});
test('preparation settings/content/memory survive offline backup and deletion exports no secret', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-prep-backup-')),
    f = setup(path.join(dir, 'db.sqlite'));
  try {
    await batch(f);
    const i = state(f).items[0];
    action(f, {
      action: 'feedback',
      itemId: i.id,
      version: i.project!.version,
      scope: 'brand',
      target: 'caption',
      note: '브랜드 메모',
    });
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const r = new CoraStore(path.join(dir, 'restored', 'studio.sqlite'));
    try {
      assert.equal(preparationState(r, f.owner.id, f.a.id).items.length, 2);
      assert.equal(preparationState(r, f.owner.id, f.a.id).memory.length, 1);
    } finally {
      r.close();
    }
    const account = f.s.module('account', db => new AccountService(db));
    assert.equal(account.export(f.owner.id).tables.preparation_items.length, 2);
    await account.delete(f.owner.id);
    assert.equal(account.export(f.owner.id).tables.preparation_items, undefined);
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

import { spawnSync } from 'node:child_process';
test('bridge JSON/thinking contract and cached no-retry call through stub llmgw, no paid provider', () => {
  const script = path.join(process.cwd(), 'scripts/cora-llm.py');
  const code = `import sys, types, json, runpy, io
m=types.ModuleType('llmgw')
m.resolve=lambda **kw: ('deepseek','deepseek-flash')
m.list_models=lambda p:['deepseek-flash']
def ask(prompt,**kw):
 assert kw['extra_body']=={'thinking':{'type':'disabled'}}
 assert kw['response_format']=={'type':'json_object'}
 assert kw['retries']==0 and kw['cache'] is True
 assert kw['max_tokens']==6000
 return '{"candidates":[]}'
m.ask=ask
sys.modules['llmgw']=m
sys.stdin=io.StringIO(json.dumps({'prompt':'Return JSON','system':'JSON only','format':'json'}))
runpy.run_path(sys.argv[1],run_name='__main__')`;
  const r = spawnSync('python3', ['-c', code, script], {
    encoding: 'utf8',
    env: { ...process.env, CORA_LLM_TIER: 'test' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).model, 'deepseek-flash');
  assert.equal(JSON.parse(r.stdout).cost, null);
});
test('non-JSON provider response becomes a safe failure without saving or losing previous batch', async () => {
  const f = setup();
  try {
    await batch(f);
    await assert.rejects(
      batch(f, 'no-json', async () => ({
        text: 'We need another answer',
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })),
      /AI_OUTPUT_FORMAT/
    );
    assert.equal(state(f).items.length, 2);
    assert.equal(state(f).runs[0].error, 'AI_OUTPUT_FORMAT');
    assert.equal(state(f).calls, 2);
  } finally {
    f.s.close();
  }
});
