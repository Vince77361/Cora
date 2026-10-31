import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { CoraStore } from '../lib/cora/store';
import { strategyModule } from '../lib/cora/strategy';
import { emptyStrategy } from '../lib/cora/strategy-model';
import { releaseDenial, needsReleaseBody } from '../lib/cora/release';
import { GET, POST } from '../app/api/cora/strategy-next/route';
let gets = 0,
  posts = 0;
function fixture() {
  const s = new CoraStore(':memory:');
  (globalThis as { coraStore?: CoraStore }).coraStore = s;
  const owner = s.signup('next-owner@example.test', 'synthetic-password'),
    editor = s.signup('next-editor@example.test', 'synthetic-password'),
    other = s.signup('next-other@example.test', 'synthetic-password');
  const client = s.clients.save(owner.id, {
    name: '추천 합성 브랜드',
    audience: '독자',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '자료',
    avoid: '추측',
    accent: '#205b4a',
  });
  const invite = s.team.invite(owner.id, editor.email, 'editor', [], [client.id]);
  s.team.respond(editor.id, invite.id, true, invite.version);
  const token = s.createSession(owner.id),
    edToken = s.createSession(editor.id),
    otherToken = s.createSession(other.id),
    db = s.module('next-route-test', x => x),
    origin = 'http://localhost:3212';
  const snapshot = () =>
    JSON.stringify({
      schema: db
        .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
        .all(),
      tables: (
        db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
          name: string;
        }[]
      ).map(({ name }) => [
        name,
        db
          .prepare('SELECT * FROM "' + name.replaceAll('"', '""') + '"')
          .all()
          .map(row => JSON.stringify(row))
          .sort(),
      ]),
    });
  const get = (actorId = owner.id, t = token, extra = '') => {
    gets++;
    return GET(
      new NextRequest(
        origin +
          '/api/cora/strategy-next?' +
          new URLSearchParams({ actorId, clientId: client.id }) +
          extra,
        { headers: { cookie: 'cora_session=' + t } }
      )
    );
  };
  const request = (body: BodyInit, t = token, o = origin) =>
    new NextRequest(origin + '/api/cora/strategy-next', {
      method: 'POST',
      headers: {
        host: 'localhost:3212',
        origin: o,
        'content-type': 'application/json',
        cookie: 'cora_session=' + t,
      },
      body,
      duplex: 'half',
    } as ConstructorParameters<typeof NextRequest>[1]);
  const post = (body: Record<string, unknown>, t = token, o?: string) => {
    posts++;
    return POST(request(JSON.stringify(body), t, o));
  };
  const seed = () => {
    const m = strategyModule(s),
      draft = emptyStrategy();
    draft.knowledge = [
      {
        id: 'fact',
        title: '원본 자료',
        text: '  원문은 이대로 보존하고 추천 상태만 바꿉니다.\n',
        url: '',
        enabled: true,
      },
    ];
    m.save(owner.id, client.id, 0, draft);
    return m;
  };
  const select = async () => {
    const r = get();
    assert.equal(r.status, 200);
    const state = await r.json();
    const task = state.active.find((x: { id: string }) => x.id === 'series');
    assert.ok(task);
    return { state, task };
  };
  const command = (task: { id: string; basisHash: string; version: number }, action = 'hold') => ({
    action,
    confirm: true,
    actorId: owner.id,
    clientId: client.id,
    taskId: task.id,
    basisHash: task.basisHash,
    version: task.version,
  });
  const close = () => {
    s.close();
    delete (globalThis as { coraStore?: CoraStore }).coraStore;
  };
  return {
    s,
    owner,
    editor,
    other,
    client,
    token,
    edToken,
    otherToken,
    db,
    snapshot,
    get,
    request,
    post,
    seed,
    select,
    command,
    close,
  };
}
test('recommendation GET authenticates exact actor and query, reads empty owner/editor state without any first DDL', async () => {
  const f = fixture();
  try {
    const before = f.snapshot(),
      owner = f.get();
    assert.equal(owner.status, 200);
    const o = await owner.json();
    assert.equal(o.format, 'cora-next-task-holds-v1');
    assert.equal(o.canDecide, true);
    assert.deepEqual(o.held, []);
    assert.ok(o.active.some((x: { id: string }) => x.id === 'direction'));
    const ed = await f.get(f.editor.id, f.edToken).json();
    assert.equal(ed.canDecide, false);
    assert.deepEqual(ed.active, o.active);
    assert.equal(f.get(f.other.id, f.otherToken).status, 404);
    assert.equal(f.get(f.owner.id, f.edToken).status, 401);
    assert.equal(f.get(f.owner.id, 'absent').status, 401);
    for (const extra of ['&actorId=x', '&clientId=x', '&unknown=1'])
      assert.equal(f.get(f.owner.id, f.token, extra).status, 400);
    assert.equal(f.snapshot(), before);
  } finally {
    f.close();
  }
});
test('explicit hold/reopen persist only decision and leave profile, brief and work exact; repeated stale version conflicts', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select(),
      profile = f.db.prepare('SELECT * FROM strategy_profiles').all(),
      briefs = f.db.prepare('SELECT * FROM strategy_briefs').all(),
      work = f.db.prepare('SELECT * FROM work_items').all();
    const held = await f.post(f.command(task));
    assert.equal(held.status, 200);
    const h = await held.json();
    assert.equal(h.state, 'held');
    assert.equal(h.version, 1);
    assert.equal(h.reused, false);
    const view = await f.get().json();
    assert.equal(view.held.length, 1);
    assert.equal(view.held[0].id, task.id);
    assert.ok(view.active.some((x: { required: boolean }) => x.required));
    const before = f.snapshot();
    assert.equal((await f.post(f.command(task))).status, 409);
    assert.equal(f.snapshot(), before);
    const same = await f.post(f.command(view.held[0]));
    assert.equal((await same.json()).reused, true);
    assert.equal(f.snapshot(), before);
    const reopened = await f.post(f.command(view.held[0], 'reopen'));
    assert.equal(reopened.status, 200);
    assert.equal((await reopened.json()).version, 2);
    assert.deepEqual((await f.get().json()).held, []);
    assert.deepEqual(f.db.prepare('SELECT * FROM strategy_profiles').all(), profile);
    assert.deepEqual(f.db.prepare('SELECT * FROM strategy_briefs').all(), briefs);
    assert.deepEqual(f.db.prepare('SELECT * FROM work_items').all(), work);
  } finally {
    f.close();
  }
});
test('wrong actor, editor, outsider, origin, unsupported action and malformed body create no decision schema', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task, state } = await f.select(),
      command = f.command(task),
      before = f.snapshot();
    assert.equal((await f.post(command, f.edToken)).status, 401);
    assert.equal((await f.post({ ...command, actorId: f.editor.id }, f.edToken)).status, 404);
    assert.equal((await f.post({ ...command, actorId: f.other.id }, f.otherToken)).status, 404);
    assert.equal((await f.post(command, f.token, 'http://foreign.test')).status, 403);
    assert.equal((await f.post({ ...command, action: 'execute' })).status, 404);
    for (const change of [
      { confirm: false },
      { version: -1 },
      { version: 1.5 },
      { extra: 'forbidden' },
      { basisHash: 'bad' },
    ]) {
      const r = await f.post({ ...command, ...change });
      assert.equal(r.status, 400);
      assert.doesNotMatch(JSON.stringify(await r.json()), /확인이 필요한 작업/);
    }
    const required = state.active.find((x: { required: boolean }) => x.required);
    assert.ok(required);
    assert.equal((await f.post(f.command(required))).status, 400);
    assert.equal(f.snapshot(), before);
  } finally {
    f.close();
  }
});
test('logout and expiry during pending body refuse before any first decision DDL', async () => {
  for (const expired of [false, true]) {
    const f = fixture();
    try {
      f.seed();
      const { task } = await f.select();
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          ctl = c;
        },
      });
      posts++;
      const pending = POST(f.request(stream));
      if (expired) f.db.prepare('UPDATE sessions SET expires=0 WHERE user_id=?').run(f.owner.id);
      else f.s.logout(f.token);
      const before = f.snapshot();
      ctl.enqueue(new TextEncoder().encode(JSON.stringify(f.command(task))));
      ctl.close();
      assert.equal((await pending).status, 401);
      assert.equal(f.snapshot(), before);
    } finally {
      f.close();
    }
  }
});
test('session loss detected after first insert rolls back its row and DDL; next explicit request succeeds', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select(),
      before = f.snapshot(),
      original = f.s.user;
    let observed = false;
    f.s.user = function (token: string) {
      if (
        f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='strategy_next_holds'").get() &&
        f.db.prepare('SELECT 1 FROM strategy_next_holds').get()
      ) {
        observed = true;
        return undefined;
      }
      return original.call(this, token);
    };
    try {
      assert.equal((await f.post(f.command(task))).status, 401);
    } finally {
      f.s.user = original;
    }
    assert.equal(observed, true);
    assert.equal(f.snapshot(), before);
    assert.equal((await f.post(f.command(task))).status, 200);
  } finally {
    f.close();
  }
});
test('saved text changed with identical profile version during body invalidates old basis without extra writes', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select();
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        ctl = c;
      },
    });
    posts++;
    const pending = POST(f.request(stream));
    f.db
      .prepare(
        "UPDATE strategy_profiles SET body=json_set(body,'$.knowledge[0].text',?) WHERE user_id=? AND client_id=?"
      )
      .run('내용이 바뀌어도 같은 버전인 합성 경합', f.owner.id, f.client.id);
    const before = f.snapshot();
    ctl.enqueue(new TextEncoder().encode(JSON.stringify(f.command(task))));
    ctl.close();
    assert.equal((await pending).status, 409);
    assert.equal(f.snapshot(), before);
    const fresh = await f.select();
    assert.notEqual(fresh.task.basisHash, task.basisHash);
    assert.equal((await f.post(f.command(fresh.task))).status, 200);
  } finally {
    f.close();
  }
});
test('unknown internal errors are not sent to the browser and do not weaken the next request', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select(),
      original = f.s.withClientAccess,
      before = f.snapshot();
    f.s.withClientAccess = function () {
      throw new Error('private database detail fixture');
    };
    try {
      const r = await f.post(f.command(task));
      assert.equal(r.status, 400);
      assert.doesNotMatch(JSON.stringify(await r.json()), /private|database|fixture/);
    } finally {
      f.s.withClientAccess = original;
    }
    assert.equal(f.snapshot(), before);
    assert.equal((await f.post(f.command(task))).status, 200);
  } finally {
    f.close();
  }
});
test('a same-version source change caused during decision write rolls back the decision and source change', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select();
    assert.equal((await f.post(f.command(task))).status, 200);
    const held = (await f.get().json()).held[0];
    f.db.exec(
      `CREATE TRIGGER next_hold_source_race AFTER UPDATE ON strategy_next_holds BEGIN UPDATE strategy_profiles SET body=json_set(body,'$.knowledge[0].text','결정 직후 같은 버전의 원문이 바뀐 합성 경합'); END;`
    );
    const before = f.snapshot();
    assert.equal((await f.post(f.command(held, 'reopen'))).status, 409);
    assert.equal(f.snapshot(), before);
    f.db.exec('DROP TRIGGER next_hold_source_race');
    assert.equal((await f.post(f.command(held, 'reopen'))).status, 200);
  } finally {
    f.close();
  }
});
test('client access lost after first decision insert rolls back client deletion and first decision DDL', async () => {
  const f = fixture();
  try {
    f.seed();
    const { task } = await f.select(),
      before = f.snapshot(),
      original = f.s.user;
    let observed = false;
    f.s.user = function (token: string) {
      if (
        !observed &&
        f.db.prepare("SELECT 1 FROM sqlite_master WHERE name='strategy_next_holds'").get() &&
        f.db.prepare('SELECT 1 FROM strategy_next_holds').get()
      ) {
        observed = true;
        f.db.prepare('DELETE FROM clients WHERE id=?').run(f.client.id);
      }
      return original.call(this, token);
    };
    try {
      assert.equal((await f.post(f.command(task))).status, 404);
    } finally {
      f.s.user = original;
    }
    assert.equal(observed, true);
    assert.equal(f.snapshot(), before);
    assert.equal((await f.post(f.command(task))).status, 200);
  } finally {
    f.close();
  }
});
test('focused release exposes only recommendation reads and hold/reopen; it never enables execution', t => {
  for (const method of ['GET', 'POST'])
    assert.equal(releaseDenial('/api/cora/strategy-next', method, undefined, 'focused'), null);
  for (const action of ['hold', 'reopen'])
    assert.equal(releaseDenial('/api/cora/strategy-next', 'POST', { action }, 'focused'), null);
  for (const action of ['execute', 'generate', 'publish', 'schedule', 'complete', 'delete'])
    assert.ok(releaseDenial('/api/cora/strategy-next', 'POST', { action }, 'focused'));
  for (const method of ['PUT', 'DELETE', 'PATCH'])
    assert.ok(releaseDenial('/api/cora/strategy-next', method, undefined, 'focused'));
  assert.equal(needsReleaseBody('/api/cora/strategy-next', 'POST', 'focused'), true);
  t.diagnostic(
    JSON.stringify({ directNextRequestGET: gets, directNextRequestPOST: posts, networkHTTP: 0 })
  );
});
