import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction, campaignState } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import { campaignRecovery, campaignRecoveryModule } from '../lib/cora/campaign-recovery';
import { validateCampaignDraft, type CampaignDraft } from '../lib/cora/campaign-recovery-model';
import { preparationState } from '../lib/cora/preparation-service';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
import { AccountService } from '../lib/cora/account';
import { releaseDenial } from '../lib/cora/release';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@campaign.test', 'synthetic-password'),
    other = s.signup('other@campaign.test', 'synthetic-password'),
    editor = s.signup('editor@campaign.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 자료실',
    audience: '콘텐츠 운영자',
    goal: '자료 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '실험',
    avoid: '성장 보장',
    accent: '#205b4a',
  });
  const draft = {
    ...emptyStrategy(),
    answers: Object.fromEntries(
      Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
    ) as typeof blankAnswers,
    knowledge: [
      {
        id: 'fact',
        title: '확인된 자료',
        text: '합성 자료실은 콘텐츠 질문과 사실을 구분해 기록합니다.',
        url: '',
        enabled: true,
      },
      {
        id: 'unused',
        title: 'UNSELECTED',
        text: 'UNSELECTED_SECRET_SOURCE',
        url: '',
        enabled: true,
      },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: c.version });
  const brief = strategyState(s, owner.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '사실과 의견을 어떻게 구별하나?',
      readerQuestion: '무슨 말을 사실로 써도 될까?',
      angle: '출처와 의견을 구분한다',
      outline: '1. 질문 2. 확인된 사실 3. 사용자 적용',
      sourceIds: ['fact'],
      count: 1,
      slideCount: 3,
    };
  const created = campaignAction(s, owner.id, c.id, {
    action: 'create',
    requestKey: 'create',
    briefId: brief.id,
    plan,
  }).entry;
  function select() {
    return campaignAction(s, owner.id, c.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan,
      stage: 'selected',
      decision: '원문에 근거해서 독자 질문에 답할 수 있다.',
    }).entry;
  }
  return { s, owner, other, editor, c, draft, brief, plan, created, select };
}

const pending = (f: ReturnType<typeof fixture>): CampaignDraft => ({
  id: f.created.id,
  version: 1,
  briefId: f.brief.id,
  plan: {
    ...f.plan,
    title: '',
    readerQuestion: '  아직 작성 중\n',
    count: 0,
    slideCount: 0,
    sourceIds: [],
  },
  decision: '  검토 중\n',
});
const put = (f: ReturnType<typeof fixture>, version = 0, draft = pending(f)) =>
  campaignRecovery(f.s, f.owner.id, f.c.id, {
    operation: 'put',
    recoveryVersion: version,
    recovery: draft,
  });
test('incomplete private checkpoint preserves whitespace without changing approved plans, briefs or call counts', () => {
  const f = fixture();
  try {
    const before = campaignState(f.s, f.owner.id, f.c.id, f.created.id),
      prepared = preparationState(f.s, f.owner.id, f.c.id);
    assert.deepEqual(put(f).payload, pending(f));
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id, f.created.id), before);
    assert.deepEqual(preparationState(f.s, f.owner.id, f.c.id), prepared);
    assert.throws(() =>
      campaignAction(f.s, f.owner.id, f.c.id, {
        action: 'update',
        ...pending(f),
        stage: 'selected',
      })
    );
  } finally {
    f.s.close();
  }
});
test('private checkpoints never appear in shared campaign state; editors and foreign/revoked actors denied', () => {
  const f = fixture();
  try {
    put(f);
    const member = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, member.id, true, member.version);
    assert.equal('recovery' in campaignState(f.s, f.editor.id, f.c.id), false);
    assert.throws(() => campaignRecovery(f.s, f.editor.id, f.c.id), /소유자/);
    assert.throws(
      () =>
        campaignRecovery(f.s, f.editor.id, f.c.id, {
          operation: 'put',
          recoveryVersion: 0,
          recovery: pending(f),
        }),
      /소유자/
    );
    assert.throws(() => campaignRecovery(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    f.s.team.remove(f.owner.id, member.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => campaignRecovery(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('checkpoint CAS, explicit clear and tombstone protect newer drafts from stale tabs', () => {
  const f = fixture();
  try {
    assert.equal(put(f).version, 1);
    assert.throws(() => put(f), /CONFLICT/);
    assert.equal(put(f, 1, { ...pending(f), decision: 'newer' }).version, 2);
    assert.throws(
      () => campaignRecovery(f.s, f.owner.id, f.c.id, { operation: 'clear', recoveryVersion: 1 }),
      /CONFLICT/
    );
    assert.equal(
      campaignRecovery(f.s, f.owner.id, f.c.id, { operation: 'clear', recoveryVersion: 2 }).version,
      3
    );
    assert.equal(campaignRecovery(f.s, f.owner.id, f.c.id).payload, null);
    assert.throws(() => put(f, 2), /CONFLICT/);
    assert.equal(put(f, 3).version, 4);
  } finally {
    f.s.close();
  }
});
test('old plan and brief versions are preserved; restored editing cannot silently rebase onto a newer saved plan', () => {
  const f = fixture();
  try {
    put(f);
    const selected = f.select();
    const restored = campaignRecovery(f.s, f.owner.id, f.c.id).payload!;
    assert.equal(restored.version, 1);
    assert.equal(selected.version, 2);
    assert.throws(
      () =>
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: restored.id,
          version: restored.version,
          plan: f.plan,
          stage: 'held',
          decision: '기존 초안',
        }),
      /CONFLICT/
    );
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새로운 방향' } },
    });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'confirm',
      version: 2,
      brandVersion: f.c.version,
    });
    assert.equal(put(f, 1).payload?.briefId, f.brief.id);
    assert.equal(campaignState(f.s, f.owner.id, f.c.id, f.created.id).history.length, 2);
  } finally {
    f.s.close();
  }
});
test('cross-client plan/brief/source pointers and nonexistent versions cannot enter checkpoint storage', () => {
  const f = fixture();
  try {
    const c2 = f.s.clients.save(f.owner.id, {
      name: '다른 고객사',
      audience: 'a',
      goal: 'b',
      voice: 'c',
      visualRules: 'd',
      pillars: 'e',
      avoid: 'f',
      accent: '#205b4a',
    });
    assert.throws(
      () =>
        campaignRecovery(f.s, f.owner.id, c2.id, {
          operation: 'put',
          recoveryVersion: 0,
          recovery: pending(f),
        }),
      /고객사/
    );
    for (const draft of [
      { ...pending(f), version: 999 },
      { ...pending(f), id: 'missing' },
      { ...pending(f), plan: { ...pending(f).plan, sourceIds: ['foreign'] } },
    ])
      assert.throws(() => put(f, 0, draft));
    assert.equal(campaignRecovery(f.s, f.owner.id, f.c.id).version, 0);
    assert.equal(put(f, 0, { ...pending(f), id: '', version: 0 }).payload?.id, '');
  } finally {
    f.s.close();
  }
});
test('malformed recovery never consumes a version, including null/nonfinite quantities and oversized fields', () => {
  const f = fixture();
  try {
    put(f);
    for (const value of [null, NaN, Infinity, '2'])
      assert.throws(() =>
        validateCampaignDraft({ ...pending(f), plan: { ...pending(f).plan, count: value } })
      );
    assert.throws(() => put(f, 1, { ...pending(f), decision: 'x'.repeat(1001) }), /길이/);
    assert.throws(() => put(f, 1, { ...pending(f), id: '', version: 1 }), /버전/);
    assert.deepEqual(campaignRecovery(f.s, f.owner.id, f.c.id).payload, pending(f));
  } finally {
    f.s.close();
  }
});
test('account export and backup/restore preserve private draft and immutable saved history', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-plan-recovery-')),
    f = fixture(path.join(dir, 'db.sqlite'));
  try {
    put(f);
    f.select();
    const exported = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(exported.tables.campaign_recovery.length, 1);
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const restored = new CoraStore(path.join(dir, 'restored', 'studio.sqlite'));
    try {
      assert.deepEqual(
        campaignRecovery(restored, f.owner.id, f.c.id),
        campaignRecovery(f.s, f.owner.id, f.c.id)
      );
      assert.equal(campaignState(restored, f.owner.id, f.c.id, f.created.id).history.length, 2);
    } finally {
      restored.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('expiration retains original checkpoint version and rejects stale recreation', () => {
  const f = fixture();
  try {
    put(f);
    const db = f.s.module('recovery-test-db', db => db);
    db.prepare('UPDATE campaign_recovery SET updated=? WHERE user_id=? AND client_id=?').run(
      new Date(Date.now() - 31 * 86400000).toISOString(),
      f.owner.id,
      f.c.id
    );
    assert.equal(campaignRecovery(f.s, f.owner.id, f.c.id).payload, null);
    assert.equal(campaignRecovery(f.s, f.owner.id, f.c.id).version, 1);
    assert.throws(() => put(f), /CONFLICT/);
    assert.equal(put(f, 1).version, 2);
  } finally {
    f.s.close();
  }
});
test('focused release permits checkpoint without opening publish or preserved lab actions', () => {
  assert.equal(releaseDenial('/api/cora/campaign', 'POST', { action: 'checkpoint' }), null);
  assert.ok(releaseDenial('/api/cora/campaign', 'POST', { action: 'publish' }));
});
test('active-client quota bounds storage; expiration frees space without resetting stale versions', () => {
  const f = fixture();
  try {
    const m = campaignRecoveryModule(f.s),
      db = f.s.module('quota-test-db', db => db);
    put(f);
    for (let i = 1; i < 30; i++) {
      const c = f.s.clients.save(f.owner.id, { ...f.c, name: 'quota ' + i });
      m.put(f.owner.id, c.id, 0, pending(f));
    }
    const extra = f.s.clients.save(f.owner.id, { ...f.c, name: 'quota extra' });
    assert.throws(() => m.put(f.owner.id, extra.id, 0, pending(f)), /가득/);
    db.prepare('UPDATE campaign_recovery SET updated=? WHERE user_id=? AND client_id=?').run(
      new Date(Date.now() - 31 * 86400000).toISOString(),
      f.owner.id,
      f.c.id
    );
    assert.equal(m.put(f.owner.id, extra.id, 0, pending(f)).version, 1);
    assert.throws(() => put(f), /CONFLICT/);
    assert.throws(() => put(f, 1), /가득/);
  } finally {
    f.s.close();
  }
});
