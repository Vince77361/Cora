import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { preparationModules, preparationState } from '../lib/cora/preparation-service';
import { executionHistory } from '../lib/cora/executions';
import { campaignModule } from '../lib/cora/campaign';
// RF058 evidence (Claude E): a shared editor opening a recommended /prepare or execution view runs the existing
// timed-out-call safety (p.expire). This pins that the editor's read changes only what the owner's read would:
// the stale run row (state/error/finished) and the owner's automation flag + settings version. No new run, item,
// retry, generation or other table change. This is intended safety behavior, not a recommendation-triggered task.
function fixture(init = true) {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@expiry.test', 'synthetic-password'),
    editor = s.signup('editor@expiry.test', 'synthetic-password'),
    other = s.signup('other@expiry.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 만료',
    audience: '담당',
    goal: '검토',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위',
    accent: '#205b4a',
  });
  const inv = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, inv.id, true, inv.version);
  // executionHistory initializes the existing campaign module on first use (empty tables + schema step); pre-initialize so
  // the comparisons below isolate the expiry effect. The initialization itself is pinned in its own test.
  const { p } = preparationModules(s),
    raw = s.module('expiry-test', db => db);
  if (init) campaignModule(s);
  const dump = () =>
    Object.fromEntries(
      (
        raw.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as {
          name: string;
        }[]
      ).map(t => [
        t.name,
        JSON.stringify(raw.prepare(`SELECT * FROM "${t.name}" ORDER BY rowid`).all()),
      ])
    );
  return { s, owner, editor, other, c, p, raw, dump };
}
function stale(f: ReturnType<typeof fixture>, now: number) {
  const profile = f.p.profile(f.owner.id, f.c.id);
  f.p.saveProfile(
    f.owner.id,
    f.c.id,
    { ...profile.settings, enabled: true },
    profile.version,
    now - 12 * 60000
  );
  const old = f.p.reserve(
    f.owner.id,
    f.c.id,
    'stale-key',
    'batch',
    { prompt: 'PRIVATE' },
    now - 11 * 60000
  );
  const fresh = f.p.reserve(f.owner.id, f.c.id, 'fresh-key', 'batch', {}, now - 60000);
  return { old, fresh, profile: f.p.profile(f.owner.id, f.c.id) };
}
for (const role of ['owner', 'editor'] as const)
  for (const [name, read] of [
    [
      'preparation view',
      (f: ReturnType<typeof fixture>, now: number) =>
        preparationState(f.s, f[role].id, f.c.id, now),
    ],
    [
      'execution history',
      (f: ReturnType<typeof fixture>, now: number) =>
        executionHistory(f.s, f[role].id, f.c.id, {}, now),
    ],
  ] as const)
    test(`${role} read of the ${name}: only the stale run and the owner automation flag/version change`, () => {
      const f = fixture();
      try {
        const now = Date.now(),
          { old, fresh, profile } = stale(f, now),
          before = f.dump(),
          runBefore = f.p.runById(f.owner.id, f.c.id, old.id)!;
        const freshBefore = f.p.runById(f.owner.id, f.c.id, fresh.id)!;
        const rawOld = f.raw.prepare('SELECT * FROM preparation_runs WHERE id=?').get(old.id)!;
        const schemaBefore = f.raw
          .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
          .all();
        read(f, now);
        const after = f.dump(),
          changed = Object.keys(after)
            .filter(t => after[t] !== before[t])
            .sort();
        assert.deepEqual(changed, ['preparation_profiles', 'preparation_runs'].sort());
        const run = f.p.runById(f.owner.id, f.c.id, old.id)!;
        assert.equal(run.state, 'unknown');
        assert.deepEqual(run.data, runBefore.data);
        assert.equal(run.kind, runBefore.kind);
        assert.equal(run.createdAt, runBefore.createdAt);
        assert.deepEqual(f.p.runById(f.owner.id, f.c.id, fresh.id), freshBefore);
        assert.deepEqual(
          { ...f.raw.prepare('SELECT * FROM preparation_runs WHERE id=?').get(old.id)! },
          {
            ...rawOld,
            state: 'unknown',
            error: '응답을 확인할 수 없습니다. 자동 재시도하지 않습니다.',
            finished: new Date(now).toISOString(),
          }
        );
        assert.deepEqual(
          f.raw
            .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
            .all(),
          schemaBefore
        );
        const next = f.p.profile(f.owner.id, f.c.id);
        assert.equal(next.settings.enabled, false);
        assert.equal(next.version, profile.version + 1);
        assert.deepEqual({ ...next.settings, enabled: true }, profile.settings);
        assert.equal(f.p.history(f.owner.id, f.c.id).runs.length, 2);
        // A second read finds nothing stale and writes nothing.
        const settled = f.dump();
        read(f, now);
        assert.deepEqual(f.dump(), settled);
      } finally {
        f.s.close();
      }
    });
test('first execution-history read only initializes the existing empty campaign module (no rows) and records one schema step', () => {
  const f = fixture(false);
  try {
    const before = f.dump();
    executionHistory(f.s, f.editor.id, f.c.id);
    const after = f.dump();
    assert.deepEqual(
      Object.keys(after)
        .filter(t => after[t] !== before[t])
        .sort(),
      ['campaign_plan_history', 'campaign_plans', 'cora_schema_steps'].sort()
    );
    assert.equal(after.campaign_plans, '[]');
    assert.equal(after.campaign_plan_history, '[]');
    assert.equal(
      JSON.parse(after.cora_schema_steps).length,
      JSON.parse(before.cora_schema_steps).length + 1
    );
  } finally {
    f.s.close();
  }
});
test('editor and owner reads without stale runs write nothing; outsiders are refused before expiry', () => {
  const f = fixture();
  try {
    const now = Date.now();
    const profile = f.p.profile(f.owner.id, f.c.id);
    f.p.saveProfile(
      f.owner.id,
      f.c.id,
      { ...profile.settings, enabled: true },
      profile.version,
      now
    );
    f.p.reserve(f.owner.id, f.c.id, 'fresh', 'batch', {}, now - 60000);
    const before = f.dump();
    preparationState(f.s, f.editor.id, f.c.id, now);
    executionHistory(f.s, f.editor.id, f.c.id, {}, now);
    preparationState(f.s, f.owner.id, f.c.id, now);
    assert.deepEqual(f.dump(), before);
    const old = f.p.reserve(f.owner.id, f.c.id, 'old', 'batch', {}, now - 11 * 60000),
      guarded = f.dump();
    assert.throws(() => preparationState(f.s, f.other.id, f.c.id, now));
    assert.throws(() => executionHistory(f.s, f.other.id, f.c.id, {}, now));
    assert.deepEqual(f.dump(), guarded);
    assert.equal(f.p.runById(f.owner.id, f.c.id, old.id)!.state, 'running');
  } finally {
    f.s.close();
  }
});
