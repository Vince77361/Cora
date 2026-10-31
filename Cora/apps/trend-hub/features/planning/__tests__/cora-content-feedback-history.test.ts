import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import {
  preparationAction,
  preparationModules,
  revisePrepared,
} from '@/features/planning/services/preparation-service';
import {
  contentFeedbackHistory,
  deactivateContentFeedback,
} from '@/features/planning/services/content-feedback-history';
import { campaignContentFeedback } from '@/features/planning/services/campaign-content-feedback';
import { AccountService } from '@/features/auth/services/account';
import { releaseDenial } from '@/lib/http/release';
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@feedback.test', 'synthetic-password'),
    editor = s.signup('editor@feedback.test', 'synthetic-password'),
    other = s.signup('other@feedback.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
      name: '피드백 검수',
      audience: '독자',
      goal: '확인',
      voice: '간결',
      visualRules: '여백',
      pillars: '질문',
      avoid: '보장',
      accent: '#205b4a',
    }),
    p = preparationModules(s).p,
    project = s.save(owner.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: c.id,
    })!,
    run = p.reserve(owner.id, c.id, 'seed', 'batch', {}, Date.now()),
    itemId = p.addItem(
      owner.id,
      c.id,
      run.id,
      project.id,
      { title: '합성 콘텐츠', reason: '합성', sourceIds: [] },
      Date.now()
    );
  p.finish(owner.id, run.id, 'succeeded', '', {}, Date.now());
  return { s, owner, editor, other, c, p, project, itemId };
}
const get = (f: ReturnType<typeof fixture>, actor = f.owner.id) =>
  contentFeedbackHistory(f.s, actor, f.c.id, f.project.id);
const write = (f: ReturnType<typeof fixture>, actor = f.owner.id) =>
  preparationAction(f.s, actor, {
    action: 'feedback',
    clientId: f.c.id,
    itemId: f.itemId,
    version: f.s.get(f.owner.id, f.project.id)!.version,
    scope: 'content',
    target: 'caption',
    note: '첫 질문을 짧게',
    recordedVersion: 999,
    actorId: 'forged',
  });
const remove = (
  f: ReturnType<typeof fixture>,
  entry: ReturnType<typeof get>['entries'][number],
  actor = f.owner.id
) =>
  deactivateContentFeedback(f.s, actor, {
    action: 'deactivate',
    clientId: f.c.id,
    projectId: f.project.id,
    memoryId: entry.id,
    hash: entry.hash,
  });
const revision = (f: ReturnType<typeof fixture>, key = 'revision') => ({
  clientId: f.c.id,
  itemId: f.itemId,
  requestKey: key,
  version: 1,
  scope: 'content',
  target: 'caption',
  note: '캡션을 질문으로',
});
const generator = (fn?: () => void) => async () => {
  fn?.();
  return {
    text: JSON.stringify({ caption: '합성 질문인가요?' }),
    provider: 'fixture',
    model: 'fixture',
    cost: 0,
  };
};
const tables = (f: ReturnType<typeof fixture>) =>
  f.s.module(
    'tables',
    db => () => JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all())
  )();
test('reading legacy feedback preserves null versions and creates no context schema', () => {
  const f = fixture();
  try {
    f.p.remember(f.owner.id, f.c.id, f.project.id, 'content', 'caption', '옛 의견', Date.now());
    const before = tables(f),
      row = get(f).entries[0];
    assert.equal(row.recordedVersion, null);
    assert.equal(row.resultVersion, null);
    assert.equal(row.currentVersion, 1);
    assert.equal(tables(f), before);
    assert.doesNotMatch(before, /preparation_feedback_context/);
    assert.equal(releaseDenial('/api/cora/content-feedback-history', 'GET'), null);
    assert.equal(
      releaseDenial('/api/cora/content-feedback-history', 'POST', { action: 'deactivate' }),
      null
    );
    assert.ok(releaseDenial('/api/cora/content-feedback-history', 'POST', { action: 'edit' }));
  } finally {
    f.s.close();
  }
});
test('explicit feedback records the server version and author, ignores forged context, keeps original through edits', () => {
  const f = fixture();
  try {
    write(f);
    let row = get(f).entries[0];
    assert.equal(row.recordedVersion, 1);
    assert.equal(row.resultVersion, null);
    assert.equal(row.source, 'feedback');
    assert.equal(row.canDeactivate, true);
    f.s.save(f.owner.id, { ...f.project, idea: '수정된 제목' }, f.project.id, 1);
    row = get(f).entries[0];
    assert.equal(row.recordedVersion, 1);
    assert.equal(row.currentVersion, 2);
    assert.equal(campaignContentFeedback(f.s, f.owner.id, f.c.id).entries[0].recordedVersion, 1);
  } finally {
    f.s.close();
  }
});
test('successful revision atomically records base and resulting versions; receipt replay adds nothing', async () => {
  const f = fixture();
  try {
    let calls = 0;
    await revisePrepared(f.s, f.owner.id, f.c.id, revision(f), {
      generate: generator(() => calls++),
    });
    const row = get(f).entries[0];
    assert.equal(row.recordedVersion, 1);
    assert.equal(row.resultVersion, 2);
    assert.equal(row.currentVersion, 2);
    assert.equal(row.source, 'revision');
    const result = await revisePrepared(f.s, f.owner.id, f.c.id, revision(f), {
      generate: generator(() => calls++),
    });
    assert.equal(result.reused, true);
    assert.equal(calls, 1);
    assert.equal(get(f).total, 1);
  } finally {
    f.s.close();
  }
});
test('deactivation checks current project and exact feedback hash, preserves note and versions and excludes selection', () => {
  const f = fixture();
  try {
    write(f);
    const row = get(f).entries[0];
    assert.throws(() => remove(f, { ...row, hash: 'a'.repeat(64) }), /CONFLICT/);
    f.s.save(f.owner.id, { ...f.project, idea: '새 제목' }, f.project.id, 1);
    assert.throws(() => remove(f, row), /CONFLICT/);
    remove(f, get(f).entries[0]);
    const inactive = get(f).entries[0];
    assert.equal(inactive.active, false);
    assert.equal(inactive.note, row.note);
    assert.equal(inactive.recordedVersion, 1);
    assert.ok(inactive.removedAt);
    assert.equal(get(f).active, 0);
    assert.equal(campaignContentFeedback(f.s, f.owner.id, f.c.id).total, 0);
    assert.throws(() => remove(f, inactive), /CONFLICT/);
    assert.equal(f.s.get(f.owner.id, f.project.id)!.version, 2);
    assert.equal(f.s.generationCount(f.owner.id), 0);
  } finally {
    f.s.close();
  }
});
test('accepted editor may deactivate own new note; other-author and legacy notes need owner, revocation blocks all', () => {
  const f = fixture();
  try {
    const inv = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, inv.id, true, inv.version);
    write(f);
    f.p.remember(f.owner.id, f.c.id, f.project.id, 'content', 'caption', '옛 의견', Date.now());
    write(f, f.editor.id);
    const entries = get(f, f.editor.id).entries;
    assert.equal(entries.filter(v => v.canDeactivate).length, 1);
    for (const row of entries.filter(v => !v.canDeactivate))
      assert.throws(() => remove(f, row, f.editor.id), /OWNER_REQUIRED/);
    remove(
      f,
      entries.find(v => v.canDeactivate)!,
      f.editor.id
    );
    f.s.team.remove(
      f.owner.id,
      inv.id,
      f.s.team.overview(f.owner.id).members.find(v => v.id === inv.id)!.version
    );
    assert.throws(() => get(f, f.editor.id), /NOT_FOUND/);
    assert.throws(
      () =>
        remove(
          f,
          get(f).entries.find(v => v.active)!,
          f.editor.id
        ),
      /NOT_FOUND/
    );
    assert.throws(() => get(f, f.other.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('history counts all scoped content notes independently of thirty-row page, excludes brands and moved/deleted content', () => {
  const f = fixture();
  try {
    for (let i = 0; i < 35; i++)
      f.p.remember(
        f.owner.id,
        f.c.id,
        f.project.id,
        'content',
        'body',
        '의견 ' + i,
        Date.now() + i
      );
    f.p.remember(f.owner.id, f.c.id, f.project.id, 'brand', 'body', '브랜드 의견', Date.now());
    const value = get(f);
    assert.equal(value.total, 35);
    assert.equal(value.active, 35);
    assert.equal(value.entries.length, 30);
    const c = f.s.clients.save(f.owner.id, { ...f.c, name: '다른 브랜드' });
    f.s.save(f.owner.id, { ...f.project, clientId: c.id }, f.project.id, 1);
    assert.throws(() => get(f), /NOT_FOUND/);
    assert.throws(() => remove(f, value.entries[0]), /NOT_FOUND/);
    f.s.delete(f.owner.id, f.project.id, 2);
    assert.throws(() => get(f), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('deactivation while revision runs blocks late save, preserves content and provider cost, no retry', async () => {
  const f = fixture();
  try {
    write(f);
    const entry = get(f).entries[0];
    let calls = 0;
    await assert.rejects(
      revisePrepared(f.s, f.owner.id, f.c.id, revision(f), {
        generate: generator(() => {
          calls++;
          remove(f, entry);
        }),
      }),
      /STALE_CONTEXT/
    );
    assert.equal(f.s.get(f.owner.id, f.project.id)!.version, 1);
    assert.equal(get(f).total, 1);
    assert.equal(get(f).active, 0);
    assert.equal(f.p.run(f.owner.id, f.c.id, 'revision')!.data.cost, 0);
    assert.equal(f.p.run(f.owner.id, f.c.id, 'revision')!.state, 'failed');
    await revisePrepared(f.s, f.owner.id, f.c.id, revision(f), {
      generate: generator(() => calls++),
    });
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('context insert failure rolls back project, note and new version, while preserving failed call receipt', async () => {
  const f = fixture();
  try {
    write(f);
    f.s.module('failure', db =>
      db.exec(
        "CREATE TRIGGER reject_feedback_context BEFORE INSERT ON preparation_feedback_context BEGIN SELECT RAISE(ABORT,'synthetic-context-failure'); END"
      )
    );
    await assert.rejects(
      revisePrepared(f.s, f.owner.id, f.c.id, revision(f), { generate: generator() }),
      /synthetic-context-failure/
    );
    assert.equal(f.s.get(f.owner.id, f.project.id)!.version, 1);
    assert.equal(get(f).total, 1);
    assert.equal(f.p.run(f.owner.id, f.c.id, 'revision')!.state, 'failed');
    assert.equal(f.p.run(f.owner.id, f.c.id, 'revision')!.data.cost, 0);
  } finally {
    f.s.close();
  }
});

test('account export keeps new context with its owning account and excludes foreign notes', () => {
  const f = fixture();
  try {
    write(f);
    remove(f, get(f).entries[0]);
    const accounts = f.s.module('account-export', db => new AccountService(db));
    const out = accounts.export(f.owner.id).tables.preparation_feedback_context as {
      recorded_version: number;
      removed_at: string;
    }[];
    assert.equal(out.length, 1);
    assert.equal(out[0].recorded_version, 1);
    assert.ok(out[0].removed_at);
    assert.equal(accounts.export(f.other.id).tables.preparation_feedback_context, undefined);
  } finally {
    f.s.close();
  }
});
