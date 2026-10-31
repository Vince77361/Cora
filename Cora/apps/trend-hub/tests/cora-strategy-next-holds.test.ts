import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyModule } from '../lib/cora/strategy';
import { blankAnswers, emptyStrategy } from '../lib/cora/strategy-model';
import { AccountService } from '../lib/cora/account';
import { nextTaskHolds, decideNextTask } from '../lib/cora/strategy-next-holds';
// RF058 F (Claude): explicit owner hold/reopen of optional next-task recommendations bound to the full saved basis.
const input = {
  name: '합성 추천',
  audience: '담당',
  goal: '검토',
  voice: '간결',
  visualRules: '여백',
  pillars: '정보',
  avoid: '허위',
  accent: '#205b4a',
};
const answers = Object.fromEntries(
  Object.keys(blankAnswers).map(k => [k, '합성 답변 ' + k])
) as typeof blankAnswers;
const ready = {
  ...emptyStrategy(),
  answers,
  knowledge: [
    {
      id: 'fact',
      title: '검토 원문',
      text: '검토한 충분한 합성 사실 자료입니다.',
      url: '',
      enabled: true,
    },
  ],
};
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@holds.test', 'synthetic-password'),
    editor = s.signup('editor@holds.test', 'synthetic-password'),
    reviewer = s.signup('reviewer@holds.test', 'synthetic-password'),
    outsider = s.signup('outsider@holds.test', 'synthetic-password'),
    twin = s.signup('twin@holds.test', 'synthetic-password');
  const a = s.clients.save(owner.id, input),
    b = s.clients.save(owner.id, { ...input, name: '다른 고객사' }),
    same = s.clients.save(twin.id, input);
  for (const [u, role] of [
    [editor, 'editor'],
    [reviewer, 'reviewer'],
  ] as const) {
    const inv = s.team.invite(owner.id, u.email, role, [], [a.id]);
    s.team.respond(u.id, inv.id, true, inv.version);
  }
  const raw = s.module('holds-test', db => db);
  const dump = () =>
    JSON.stringify(
      (
        raw
          .prepare(
            "SELECT name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name"
          )
          .all() as { name: string; sql: string | null }[]
      ).map(t => [
        t.name,
        t.sql,
        t.sql?.startsWith('CREATE TABLE')
          ? raw.prepare(`SELECT * FROM "${t.name}" ORDER BY rowid`).all()
          : null,
      ])
    );
  const holdRows = () =>
    JSON.stringify(
      raw.prepare("SELECT 1 FROM sqlite_master WHERE name='strategy_next_holds'").get()
        ? raw.prepare('SELECT * FROM strategy_next_holds ORDER BY user_id,client_id,task_id').all()
        : null
    );
  const as = (u: { id: string }) => () => u.id;
  const read = (u: { id: string }, c: { id: string } = a) => nextTaskHolds(s, u.id, c.id, as(u));
  const decide = (
    u: { id: string },
    body: Record<string, unknown>,
    cb: () => string | null = as(u)
  ) => decideNextTask(s, u.id, { confirm: true, actorId: u.id, clientId: a.id, ...body }, cb);
  const seed = (c: { id: string } = a, u: { id: string } = owner) => {
    const m = strategyModule(s),
      p = m.profile(u.id, c.id);
    return m.save(u.id, c.id, p.version, ready);
  };
  const confirm = (c: { id: string } = a, u: { id: string } = owner) => {
    const m = strategyModule(s);
    return m.confirm(u.id, c.id, m.profile(u.id, c.id).version, s.clients.get(u.id, c.id)!.version);
  };
  const task = (id: string, u: { id: string } = owner, c: { id: string } = a) => {
    const v = read(u, c);
    return [...v.active, ...v.held].find(t => t.id === id)!;
  };
  return {
    s,
    owner,
    editor,
    reviewer,
    outsider,
    twin,
    a,
    b,
    same,
    raw,
    dump,
    holdRows,
    as,
    read,
    decide,
    seed,
    confirm,
    task,
  };
}
type F = ReturnType<typeof fixture>;
const hold = (f: F, id: string, extra: Record<string, unknown> = {}) => {
  const t = f.task(id);
  return f.decide(f.owner, {
    action: 'hold',
    taskId: id,
    basisHash: t.basisHash,
    version: t.version,
    ...extra,
  });
};
test('initial owner/editor read on a fresh client runs no DDL (strategy tables included) and writes nothing', () => {
  const f = fixture();
  try {
    const before = f.dump();
    const o = f.read(f.owner),
      e = f.read(f.editor);
    assert.equal(o.format, 'cora-next-task-holds-v1');
    assert.equal(o.canDecide, true);
    assert.equal(e.canDecide, false);
    assert.deepEqual(
      o.active.map(t => t.id),
      ['direction', 'facts']
    );
    assert.deepEqual(o.held, []);
    assert.equal(o.profileVersion, 0);
    assert.ok(
      o.active.every(
        t => t.version === 0 && t.changedAt === null && /^[a-f0-9]{64}$/.test(t.basisHash)
      )
    );
    assert.equal(o.contextHash, e.contextHash);
    assert.equal(f.dump(), before);
    assert.ok(!before.includes('strategy_profiles') && !before.includes('strategy_next_holds'));
  } finally {
    f.s.close();
  }
});
test('outsider/reviewer reads, non-owner writes, required/unsaved/recovery tasks, unknown ids and malformed bodies change nothing', () => {
  const f = fixture();
  try {
    f.seed();
    const before = f.dump(),
      series = f.task('series');
    assert.throws(() => f.read(f.outsider), /NOT_FOUND/);
    assert.throws(() => f.read(f.reviewer), /NOT_FOUND/);
    assert.throws(() => f.read(f.owner, f.same), /NOT_FOUND/);
    for (const u of [f.editor, f.reviewer, f.outsider])
      assert.throws(
        () =>
          f.decide(u, {
            action: 'hold',
            taskId: 'series',
            basisHash: series.basisHash,
            version: 0,
          }),
        /NOT_FOUND/
      );
    const brief = f.task('brief');
    assert.equal(brief.required, true);
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'hold',
          taskId: 'brief',
          basisHash: brief.basisHash,
          version: 0,
        }),
      /REQUIRED_TASK/
    );
    for (const id of ['unsaved', 'recovery', 'facts', 'direction'])
      assert.throws(
        () =>
          f.decide(f.owner, {
            action: 'hold',
            taskId: id,
            basisHash: series.basisHash,
            version: 0,
          }),
        /REQUIRED_TASK/,
        id
      );
    const ok = { action: 'hold', taskId: 'series', basisHash: series.basisHash, version: 0 };
    for (const bad of [
      { ...ok, taskId: 'unknown-task' },
      { ...ok, action: 'done' },
      { ...ok, confirm: false },
      { ...ok, basisHash: 'x' },
      { ...ok, version: -1 },
      { ...ok, version: 1.5 },
      { ...ok, version: '0' },
      { ...ok, note: '메모' },
    ])
      assert.throws(
        () =>
          decideNextTask(
            f.s,
            f.owner.id,
            { confirm: true, actorId: f.owner.id, clientId: f.a.id, ...bad },
            f.as(f.owner)
          ),
        /INVALID_INPUT/,
        JSON.stringify(bad)
      );
    assert.throws(
      () =>
        decideNextTask(
          f.s,
          f.owner.id,
          { ...ok, confirm: true, actorId: f.editor.id, clientId: f.a.id },
          f.as(f.owner)
        ),
      /UNAUTHORIZED/
    );
    assert.throws(() => f.decide(f.owner, ok, () => f.editor.id), /UNAUTHORIZED/);
    assert.throws(() => nextTaskHolds(f.s, f.owner.id, f.a.id, () => null), /UNAUTHORIZED/);
    assert.equal(f.dump(), before);
  } finally {
    f.s.close();
  }
});
test('owner hold/reopen: v1 then +1 per change, same state at exact version is a no-op, stale version conflicts, completion is never recorded', () => {
  const f = fixture();
  try {
    f.seed();
    const series = f.task('series');
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'reopen',
          taskId: 'series',
          basisHash: series.basisHash,
          version: 0,
        }),
      /STALE_NEXT_TASK/
    );
    const h = hold(f, 'series');
    assert.deepEqual([h.state, h.version, h.reused], ['held', 1, false]);
    assert.equal(h.format, 'cora-next-task-decision-v1');
    let v = f.read(f.owner);
    assert.deepEqual(
      v.held.map(t => t.id),
      ['series']
    );
    assert.equal(v.held[0].changedAt, h.changedAt);
    assert.ok(v.active.some(t => t.id === 'brief'));
    assert.equal(f.read(f.editor).held[0].id, 'series');
    const snap = f.dump(),
      again = f.decide(f.owner, {
        action: 'hold',
        taskId: 'series',
        basisHash: series.basisHash,
        version: 1,
      });
    assert.equal(again.reused, true);
    assert.equal(again.changedAt, h.changedAt);
    assert.equal(f.dump(), snap);
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'hold',
          taskId: 'series',
          basisHash: series.basisHash,
          version: 0,
        }),
      /CONFLICT/
    );
    const r = f.decide(f.owner, {
      action: 'reopen',
      taskId: 'series',
      basisHash: series.basisHash,
      version: 1,
    });
    assert.deepEqual([r.state, r.version], ['reopened', 2]);
    v = f.read(f.owner);
    assert.deepEqual(v.held, []);
    assert.equal(v.active.find(t => t.id === 'series')!.version, 2);
    assert.equal(
      f.decide(f.owner, {
        action: 'reopen',
        taskId: 'series',
        basisHash: series.basisHash,
        version: 2,
      }).reused,
      true
    );
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'reopen',
          taskId: 'series',
          basisHash: series.basisHash,
          version: 1,
        }),
      /CONFLICT/
    );
    assert.equal(hold(f, 'series').version, 3);
    // Confirming the brief removes "brief" from the list; nothing records it (or the held series) as completed.
    f.confirm();
    assert.equal(JSON.parse(f.holdRows()).length, 1);
    assert.equal(JSON.parse(f.holdRows())[0].state, 'held');
  } finally {
    f.s.close();
  }
});
const changes: [string, (f: F) => void][] = [
  [
    'profile save',
    f => {
      const m = strategyModule(f.s);
      m.save(f.owner.id, f.a.id, m.profile(f.owner.id, f.a.id).version, {
        ...ready,
        answers: { ...answers, kpi: '바뀐 KPI' },
      });
    },
  ],
  [
    'brand change',
    f => {
      const c = f.s.clients.get(f.owner.id, f.a.id)!;
      f.s.clients.save(f.owner.id, { ...input, voice: '바뀐 말투' }, f.a.id, c.version);
    },
  ],
  [
    'brief change',
    f => {
      f.confirm();
    },
  ],
  [
    'proposal at same profile version',
    f => {
      f.raw
        .prepare('INSERT INTO strategy_proposals VALUES(?,?,?,?,?,?)')
        .run(
          'p-' + Date.now(),
          f.owner.id,
          f.a.id,
          strategyModule(f.s).profile(f.owner.id, f.a.id).version,
          JSON.stringify({ summary: '합성', series: [], questions: [] }),
          new Date().toISOString()
        );
    },
  ],
  [
    'same-version body text',
    f => {
      f.raw
        .prepare(
          "UPDATE strategy_profiles SET body=replace(body,'합성 답변 kpi','바뀐 원문') WHERE user_id=? AND client_id=?"
        )
        .run(f.owner.id, f.a.id);
    },
  ],
];
for (const [name, change] of changes)
  test(`${name}: old hold no longer applies, old row stays exact on read, old basis is stale, only a new decision bumps version`, () => {
    const f = fixture();
    try {
      f.seed();
      const old = f.task('series');
      hold(f, 'series');
      const rows = f.holdRows(),
        ctx = f.read(f.owner).contextHash;
      change(f);
      const v = f.read(f.owner);
      assert.notEqual(v.contextHash, ctx);
      assert.deepEqual(v.held, []);
      assert.equal(f.holdRows(), rows);
      const now = v.active.find(t => t.id === 'series');
      if (now) {
        assert.notEqual(now.basisHash, old.basisHash);
        assert.equal(now.version, 1);
        assert.equal(now.changedAt, null);
      }
      assert.throws(
        () =>
          f.decide(f.owner, {
            action: 'hold',
            taskId: 'series',
            basisHash: old.basisHash,
            version: 1,
          }),
        /STALE_NEXT_TASK/
      );
      assert.throws(
        () =>
          f.decide(f.owner, {
            action: 'reopen',
            taskId: 'series',
            basisHash: old.basisHash,
            version: 1,
          }),
        /STALE_NEXT_TASK/
      );
      assert.equal(f.holdRows(), rows);
      if (now) {
        assert.throws(
          () =>
            f.decide(f.owner, {
              action: 'reopen',
              taskId: 'series',
              basisHash: now.basisHash,
              version: 1,
            }),
          /STALE_NEXT_TASK/
        );
        const d = f.decide(f.owner, {
          action: 'hold',
          taskId: 'series',
          basisHash: now.basisHash,
          version: 1,
        });
        assert.equal(d.version, 2);
        assert.equal(f.read(f.owner).held[0].changedAt, d.changedAt);
      }
    } finally {
      f.s.close();
    }
  });
test('clients and same-named clients of another owner are isolated', () => {
  const f = fixture();
  try {
    f.seed();
    f.seed(f.b);
    f.seed(f.same, f.twin);
    hold(f, 'series');
    assert.equal(f.read(f.owner, f.b).held.length, 0);
    assert.equal(f.task('series', f.owner, f.b).version, 0);
    assert.equal(f.read(f.twin, f.same).held.length, 0);
    assert.equal(f.task('series', f.twin, f.same).version, 0);
    const t = f.task('series', f.owner, f.b);
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'hold',
          taskId: 'series',
          basisHash: f.task('series').basisHash,
          version: 0,
          clientId: f.b.id,
        }),
      /STALE_NEXT_TASK/
    );
    assert.equal(
      f.decide(f.owner, {
        action: 'hold',
        taskId: 'series',
        basisHash: t.basisHash,
        version: 0,
        clientId: f.b.id,
      }).version,
      1
    );
    assert.equal(JSON.parse(f.holdRows()).length, 2);
  } finally {
    f.s.close();
  }
});
test('session callback change before, at the start or after the first write rolls back the row and first DDL; next explicit write succeeds', () => {
  const f = fixture();
  try {
    f.seed();
    const before = f.dump(),
      t = f.task('series');
    for (const at of [1, 2, 3]) {
      let n = 0;
      assert.throws(
        () =>
          f.decide(
            f.owner,
            { action: 'hold', taskId: 'series', basisHash: t.basisHash, version: 0 },
            () => (++n >= at ? f.editor.id : f.owner.id)
          ),
        /UNAUTHORIZED/,
        'call ' + at
      );
      assert.equal(f.dump(), before, 'call ' + at);
    }
    for (const at of [1, 2, 3]) {
      let n = 0;
      assert.throws(
        () => nextTaskHolds(f.s, f.owner.id, f.a.id, () => (++n >= at ? null : f.owner.id)),
        /UNAUTHORIZED/
      );
    }
    assert.equal(f.dump(), before);
    assert.equal(hold(f, 'series').version, 1);
  } finally {
    f.s.close();
  }
});
test('a same-version source change caused during the write (SQLite trigger) is stale and rolls back decision and source change', () => {
  const f = fixture();
  try {
    f.seed();
    f.confirm();
    hold(f, 'series');
    f.decide(f.owner, {
      action: 'reopen',
      taskId: 'series',
      basisHash: f.task('series').basisHash,
      version: 1,
    });
    const profile = () => JSON.stringify(f.raw.prepare('SELECT * FROM strategy_profiles').all());
    f.raw.exec(
      "CREATE TRIGGER h_upd AFTER UPDATE ON strategy_next_holds BEGIN UPDATE strategy_profiles SET body=replace(body,'합성 답변 kpi','트리거 원문'); END"
    );
    f.raw.exec(
      "CREATE TRIGGER h_ins AFTER INSERT ON strategy_next_holds BEGIN UPDATE strategy_profiles SET body=replace(body,'합성 답변 kpi','트리거 원문'); END"
    );
    const p = profile(),
      rows = f.holdRows(),
      series = f.task('series'),
      prepare = f.task('prepare');
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'hold',
          taskId: 'series',
          basisHash: series.basisHash,
          version: 2,
        }),
      /STALE_NEXT_TASK/
    );
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'hold',
          taskId: 'prepare',
          basisHash: prepare.basisHash,
          version: 0,
        }),
      /STALE_NEXT_TASK/
    );
    assert.equal(profile(), p);
    assert.equal(f.holdRows(), rows);
    f.raw.exec('DROP TRIGGER h_upd');
    f.raw.exec('DROP TRIGGER h_ins');
    assert.equal(hold(f, 'prepare').version, 1);
  } finally {
    f.s.close();
  }
});
test('a source change made inside the session callback is stale for no-op decisions and reads, and is rolled back', () => {
  const f = fixture();
  try {
    f.seed();
    hold(f, 'series');
    const t = f.task('series'),
      before = f.dump();
    const mutate = (at: number) => {
      let n = 0;
      return () => {
        if (++n === at)
          f.raw
            .prepare("UPDATE strategy_profiles SET body=replace(body,'합성 답변 kpi','콜백 원문')")
            .run();
        return f.owner.id;
      };
    };
    assert.throws(
      () =>
        f.decide(
          f.owner,
          { action: 'hold', taskId: 'series', basisHash: t.basisHash, version: 1 },
          mutate(3)
        ),
      /STALE_NEXT_TASK/
    );
    assert.throws(() => nextTaskHolds(f.s, f.owner.id, f.a.id, mutate(3)), /STALE_NEXT_TASK/);
    assert.equal(f.dump(), before);
  } finally {
    f.s.close();
  }
});
test('a second SQLite connection racing on the same version gets CONFLICT; both connections read the winner', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-holds-')),
    file = path.join(dir, 'race.sqlite'),
    f = fixture(file);
  let other: CoraStore | undefined;
  try {
    f.seed();
    const t = f.task('series');
    other = new CoraStore(file);
    assert.equal(
      f.decide(f.owner, { action: 'hold', taskId: 'series', basisHash: t.basisHash, version: 0 })
        .version,
      1
    );
    assert.throws(
      () =>
        decideNextTask(
          other!,
          f.owner.id,
          {
            action: 'hold',
            confirm: true,
            actorId: f.owner.id,
            clientId: f.a.id,
            taskId: 'series',
            basisHash: t.basisHash,
            version: 0,
          },
          () => f.owner.id
        ),
      /CONFLICT/
    );
    assert.equal(nextTaskHolds(other, f.owner.id, f.a.id, () => f.owner.id).held[0].version, 1);
  } finally {
    other?.close();
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('version at MAX_SAFE_INTEGER cannot be incremented', () => {
  const f = fixture();
  try {
    f.seed();
    hold(f, 'series');
    f.raw.prepare('UPDATE strategy_next_holds SET version=?').run(Number.MAX_SAFE_INTEGER);
    const t = f.task('series');
    assert.equal(t.version, Number.MAX_SAFE_INTEGER);
    const rows = f.holdRows();
    assert.throws(
      () =>
        f.decide(f.owner, {
          action: 'reopen',
          taskId: 'series',
          basisHash: t.basisHash,
          version: Number.MAX_SAFE_INTEGER,
        }),
      /CONFLICT/
    );
    assert.equal(
      f.decide(f.owner, {
        action: 'hold',
        taskId: 'series',
        basisHash: t.basisHash,
        version: Number.MAX_SAFE_INTEGER,
      }).reused,
      true
    );
    assert.equal(f.holdRows(), rows);
  } finally {
    f.s.close();
  }
});
test('account export includes the owner rows; account deletion removes them and keeps other owners; client deletion cascades', async () => {
  const f = fixture();
  try {
    f.seed();
    f.seed(f.b);
    f.seed(f.same, f.twin);
    hold(f, 'series');
    const t = f.task('series', f.owner, f.b);
    f.decide(f.owner, {
      action: 'hold',
      taskId: 'series',
      basisHash: t.basisHash,
      version: 0,
      clientId: f.b.id,
    });
    const tw = f.task('series', f.twin, f.same);
    decideNextTask(
      f.s,
      f.twin.id,
      {
        action: 'hold',
        confirm: true,
        actorId: f.twin.id,
        clientId: f.same.id,
        taskId: 'series',
        basisHash: tw.basisHash,
        version: 0,
      },
      f.as(f.twin)
    );
    const acc = f.s.module('account', db => new AccountService(db));
    assert.equal((acc.export(f.owner.id).tables.strategy_next_holds as unknown[]).length, 2);
    assert.equal((acc.export(f.twin.id).tables.strategy_next_holds as unknown[]).length, 1);
    f.raw.prepare('DELETE FROM clients WHERE id=? AND user_id=?').run(f.b.id, f.owner.id);
    assert.deepEqual(
      (JSON.parse(f.holdRows()) as { client_id: string }[]).map(r => r.client_id).sort(),
      [f.a.id, f.same.id].sort()
    );
    const twinRows = JSON.stringify(
      (JSON.parse(f.holdRows()) as { user_id: string }[]).filter(r => r.user_id === f.twin.id)
    );
    await acc.delete(f.owner.id);
    assert.equal(JSON.stringify(JSON.parse(f.holdRows())), twinRows);
  } finally {
    f.s.close();
  }
});
