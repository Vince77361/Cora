import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { strategyRecovery } from '../lib/cora/strategy-recovery';
import {
  validateStrategyRecovery,
  hasRecoveryChanges,
  recoveryRestoreVersion,
  recoveryFingerprint,
  type StrategyRecovery,
} from '../lib/cora/strategy-recovery-model';
import { strategyExport, strategyReportHtml } from '../lib/cora/strategy-report';
import { emptyStrategy, blankAnswers, type AccountSnapshot } from '../lib/cora/strategy-model';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
import { releaseDenial } from '../lib/cora/release';
const brand = {
  name: '합성 <script>alert(1)</script>',
  audience: '실무자',
  goal: '판단 도움',
  voice: '간결',
  visualRules: '여백',
  pillars: '자료 분석',
  avoid: '성장 보장',
  accent: '#205b4a',
};
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@recovery.test', 'synthetic-password'),
    ed = s.signup('editor@recovery.test', 'synthetic-password'),
    other = s.signup('other@recovery.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  return { s, owner, ed, other, c };
}
function pending(): StrategyRecovery {
  return {
    version: 0,
    draft: { ...emptyStrategy(), answers: { ...blankAnswers, audience: '  아직 작성 중\n' } },
    proposal: {
      summary: '',
      series: [{ title: '', format: '', reason: '', observe: '', sourceIds: ['old-source'] }],
      questions: [],
    },
    expectedProposal: null,
    material: { title: '제목 작성 중', text: '  원문을 아직 붙이는 중\n', url: 'https://' },
    snapshotText: '{ "posts": [',
    updatedAt: '2026-10-09T00:00:00Z',
  };
}
const put = (f: ReturnType<typeof setup>, version = 0, recovery = pending()) =>
  strategyRecovery(f.s, f.owner.id, f.c.id, {
    operation: 'put',
    recoveryVersion: version,
    recovery,
  });
const complete = () => ({
  ...emptyStrategy(),
  knowledge: [
    {
      id: 'facts',
      title: '합성 자료',
      text: '합성 검수에 쓰는 확인된 원문',
      url: '',
      enabled: true,
    },
  ],
  answers: Object.fromEntries(
    Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
  ) as typeof blankAnswers,
});
const snapshot: AccountSnapshot = {
  platform: 'instagram',
  handle: 'own<script>',
  accountType: 'creator',
  source: 'owner_export',
  observedAt: '2026-10-08T00:00:00Z',
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-09-30T23:59:59Z',
  timezone: 'Asia/Seoul',
  theme: '교육',
  followers: 1000,
  posts: [
    {
      id: 'one',
      url: 'https://example.com/p?id=1&x=2',
      publishedAt: '2026-09-10T00:00:00Z',
      format: 'carousel',
      likes: 10,
      comments: 2,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    },
  ],
};
test('recovery preserves incomplete proposal, invalid raw JSON/URL and whitespace without saving them as facts', () => {
  const f = setup();
  try {
    const p = validateStrategyRecovery(pending()),
      saved = put(f);
    assert.deepEqual(saved.payload, p);
    assert.equal(saved.payload?.snapshotText, '{ "posts": [');
    assert.equal(saved.payload?.material.url, 'https://');
    assert.equal(saved.payload?.draft.answers.audience, '  아직 작성 중\n');
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).briefs.length, 0);
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('server checkpoints are private owner/client records, editors/foreign users and revoked access cannot read or write', () => {
  const f = setup();
  try {
    put(f);
    const m = f.s.team.invite(f.owner.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, m.id, true, m.version);
    assert.throws(() => strategyRecovery(f.s, f.ed.id, f.c.id), /소유자/);
    assert.throws(
      () =>
        strategyRecovery(f.s, f.ed.id, f.c.id, {
          operation: 'put',
          recoveryVersion: 0,
          recovery: pending(),
        }),
      /소유자/
    );
    assert.throws(() => strategyRecovery(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    const c2 = f.s.clients.save(f.owner.id, { ...brand, name: '별도 고객사' });
    assert.equal(strategyRecovery(f.s, f.owner.id, c2.id).payload, null);
    f.s.team.remove(f.owner.id, m.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => strategyRecovery(f.s, f.ed.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('CAS and cleared tombstone prevent stale tabs overwriting a newer or deleted server checkpoint', () => {
  const f = setup();
  try {
    assert.equal(put(f).version, 1);
    assert.throws(() => put(f), /CONFLICT/);
    const second = put(f, 1, { ...pending(), snapshotText: 'new partial' });
    assert.equal(second.version, 2);
    assert.throws(
      () => strategyRecovery(f.s, f.owner.id, f.c.id, { operation: 'clear', recoveryVersion: 1 }),
      /CONFLICT/
    );
    const cleared = strategyRecovery(f.s, f.owner.id, f.c.id, {
      operation: 'clear',
      recoveryVersion: 2,
    });
    assert.equal(cleared.version, 3);
    assert.equal(cleared.payload, null);
    assert.throws(() => put(f, 2), /CONFLICT/);
    assert.equal(put(f, 3).version, 4);
  } finally {
    f.s.close();
  }
});
test('invalid/oversized input never corrupts the prior checkpoint', () => {
  const f = setup();
  try {
    put(f);
    assert.throws(() => put(f, 1, { ...pending(), snapshotText: 'x'.repeat(1000001) }), /길이/);
    assert.throws(() => put(f, 1, { ...pending(), updatedAt: 'invalid' }), /시각/);
    assert.throws(() => put(f, -1), /버전/);
    assert.deepEqual(
      strategyRecovery(f.s, f.owner.id, f.c.id).payload,
      validateStrategyRecovery(pending())
    );
  } finally {
    f.s.close();
  }
});
test('recovery allows an unfinished selection over production limits but does not silently rebase changed drafts', () => {
  const r = pending();
  r.draft.knowledge = Array.from({ length: 6 }, (_, i) => ({
    id: 'fact' + i,
    title: '제목',
    text: '원문',
    url: '',
    enabled: true,
  }));
  assert.equal(validateStrategyRecovery(r).draft.knowledge.length, 6);
  const profile = { version: 9, draft: emptyStrategy() };
  assert.equal(recoveryRestoreVersion(r, profile), 0);
  assert.equal(recoveryRestoreVersion({ ...r, draft: profile.draft }, profile), 9);
  assert.ok(hasRecoveryChanges(r, profile, null));
  assert.equal(
    hasRecoveryChanges(
      {
        ...r,
        draft: profile.draft,
        proposal: null,
        expectedProposal: null,
        material: { title: '', text: '', url: '' },
        snapshotText: '',
      },
      profile,
      null
    ),
    false
  );
  assert.equal(
    recoveryFingerprint(r),
    recoveryFingerprint({ ...r, updatedAt: '2026-10-09T01:00:00Z' })
  );
});
test('server recovery survives database backup and repeated restore without changing original production rows', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-workspace-recovery-')),
    f = setup(path.join(dir, 'db.sqlite'));
  try {
    put(f);
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: 0, draft: complete() });
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restore'));
    const restored = new CoraStore(path.join(dir, 'restore', 'studio.sqlite'));
    try {
      assert.deepEqual(
        strategyRecovery(restored, f.owner.id, f.c.id),
        strategyRecovery(f.s, f.owner.id, f.c.id)
      );
      assert.equal(strategyState(restored, f.owner.id, f.c.id).profile.version, 1);
    } finally {
      restored.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('exports use authorized saved data and exact immutable confirmed brief, never current unsaved input', () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 0,
      draft: { ...complete(), snapshots: [snapshot] },
    });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'confirm',
      version: 1,
      brandVersion: f.c.version,
    });
    const brief = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: {
        ...complete(),
        answers: { ...complete().answers, promise: '새로운 미확정 방향' },
        snapshots: [snapshot],
      },
    });
    const exported = strategyExport(f.s, f.owner.id, f.c.id, 'brief', brief.id);
    assert.equal(exported.filename, 'cora-brief-v1.json');
    assert.equal(
      (exported.data as { brief: typeof brief }).brief.answers.promise,
      brief.answers.promise
    );
    assert.throws(() => strategyExport(f.s, f.other.id, f.c.id, 'diagnosis'), /NOT_FOUND/);
    assert.throws(() => strategyExport(f.s, f.owner.id, f.c.id, 'brief', 'unknown'), /NOT_FOUND/);
    const report = strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis');
    assert.equal(
      (report.data as { diagnosis: { engagementRate: number } }).diagnosis.engagementRate,
      1.2
    );
    const html = strategyReportHtml(f.s, f.owner.id, f.c.id);
    assert.ok(html.includes('&lt;script&gt;'));
    assert.ok(!html.includes('<script>'));
    assert.ok(html.includes('?id=1&amp;x=2'));
    assert.ok(html.includes('공식 계정 연결'));
  } finally {
    f.s.close();
  }
});
test('empty account never produces invented diagnosis; focused API permits checkpoint only within existing release boundaries', () => {
  const f = setup();
  try {
    assert.throws(() => strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis'), /자료/);
    assert.throws(() => strategyReportHtml(f.s, f.owner.id, f.c.id), /자료/);
    assert.equal(releaseDenial('/api/cora/strategy', 'POST', { action: 'checkpoint' }), null);
    assert.ok(releaseDenial('/api/cora/strategy', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
  }
});

test('recovery quota bounds active clients, expires reads after 30 days and retains CAS tombstones', () => {
  const f = setup();
  try {
    put(f);
    for (let i = 1; i < 30; i++) {
      const c = f.s.clients.save(f.owner.id, { ...brand, name: 'quota ' + i });
      strategyRecovery(f.s, f.owner.id, c.id, {
        operation: 'put',
        recoveryVersion: 0,
        recovery: pending(),
      });
    }
    const extra = f.s.clients.save(f.owner.id, { ...brand, name: 'quota extra' });
    assert.throws(
      () =>
        strategyRecovery(f.s, f.owner.id, extra.id, {
          operation: 'put',
          recoveryVersion: 0,
          recovery: pending(),
        }),
      /가득/
    );
    const raw = f.s.module('recovery-test-db', db => db);
    raw
      .prepare('UPDATE strategy_recovery SET updated=? WHERE user_id=? AND client_id=?')
      .run(new Date(Date.now() - 31 * 86400000).toISOString(), f.owner.id, f.c.id);
    assert.equal(strategyRecovery(f.s, f.owner.id, f.c.id).payload, null);
    assert.equal(strategyRecovery(f.s, f.owner.id, f.c.id).version, 1);
    assert.throws(() => put(f, 0), /CONFLICT/);
    assert.equal(
      strategyRecovery(f.s, f.owner.id, extra.id, {
        operation: 'put',
        recoveryVersion: 0,
        recovery: pending(),
      }).version,
      1
    );
    assert.throws(() => put(f, 1), /가득/);
  } finally {
    f.s.close();
  }
});
test('UTF-8 byte limits prevent oversized recovery records without consuming a version', () => {
  const f = setup();
  try {
    assert.throws(() => put(f, 0, { ...pending(), snapshotText: '가'.repeat(999999) }), /2.9MB/);
    assert.equal(strategyRecovery(f.s, f.owner.id, f.c.id).version, 0);
  } finally {
    f.s.close();
  }
});
