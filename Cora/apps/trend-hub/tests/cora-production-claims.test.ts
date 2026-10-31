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
import { productionRequestState, productionRequestAction } from '../lib/cora/production-requests';
import { AccountService } from '../lib/cora/account';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
import { releaseDenial } from '../lib/cora/release';

import {
  productionClaimState,
  productionClaimAction,
  PRODUCTION_LEASE_MS,
} from '../lib/cora/production-claims';
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@production.test', 'synthetic-password'),
    other = s.signup('other@production.test', 'synthetic-password'),
    editor = s.signup('editor@production.test', 'synthetic-password');
  const c = s.clients.save(owner.id, {
    name: '합성 제작실',
    audience: '콘텐츠 담당',
    goal: '자료 활용',
    voice: '간결',
    visualRules: '여백',
    pillars: '정보',
    avoid: '허위 효과',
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
        title: '합성 자료',
        text: '합성 제작실은 원문과 편집 의견을 구분해서 기록합니다.',
        url: '',
        enabled: true,
      },
      { id: 'private', title: '미선택', text: 'UNSELECTED_PRIVATE_SOURCE', url: '', enabled: true },
    ],
  };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  strategyAction(s, owner.id, c.id, { action: 'confirm', version: 1, brandVersion: c.version });
  const brief = strategyState(s, owner.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '자료를 확인하는 방법',
      readerQuestion: '무슨 내용을 사실로 말할까?',
      outline: '첫 장 질문\n둘째 장 사실\n셋째 장 행동',
      sourceIds: ['fact'],
      slideCount: 3,
    };
  const entry = campaignAction(s, owner.id, c.id, {
    action: 'create',
    requestKey: 'manual',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, owner.id, c.id, {
    action: 'update',
    id: entry.id,
    version: 1,
    plan,
    stage: 'selected',
    decision: '원문이 독자 질문에 답한다',
  }).entry;
  const enqueue = {
    action: 'enqueue',
    confirm: true,
    campaignId: selected.id,
    campaignVersion: selected.version,
  };
  const tables = () =>
    s.module('test-inspector', db => ({
      tables: () =>
        JSON.stringify(db.prepare('SELECT name,sql FROM sqlite_master ORDER BY name').all()),
      rows: () => JSON.stringify(db.prepare('SELECT * FROM production_requests ORDER BY id').all()),
    }));
  return { s, owner, other, editor, c, draft, brief, plan, selected, enqueue, tables };
}
const NOW = 1_800_000_000_000;
const claim = (f: ReturnType<typeof fixture>, r: { id: string; version: number }, v = 0) => ({
  action: 'claim',
  requestId: r.id,
  requestVersion: r.version,
  version: v,
  confirm: true,
});
const check = (r: { id: string; version: number }, l: { id: string; version: number }) => ({
  action: 'validate',
  requestId: r.id,
  requestVersion: r.version,
  leaseId: l.id,
  version: l.version,
});
const release = (r: { id: string; version: number }, l: { id: string; version: number }) => ({
  ...check(r, l),
  action: 'release',
  confirm: true,
  confirmStopped: true,
});
function editorAccess(f: ReturnType<typeof fixture>) {
  const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]);
  const active = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
  return { invite, active };
}
test('claim reads and invalid writes are inert; no missing request creates a schema', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      before = f.tables().tables();
    assert.deepEqual(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW), {
      lease: null,
      requestCurrent: true,
      held: false,
      usable: false,
    });
    for (const v of [
      { ...claim(f, r), confirm: false },
      { ...claim(f, r), version: 1 },
      { ...claim(f, r), requestId: 'missing' },
      { ...claim(f, r), requestVersion: 2 },
      { ...claim(f, r), action: 'publish' },
    ])
      assert.throws(() => productionClaimAction(f.s, f.owner.id, f.c.id, v, NOW));
    assert.throws(
      () => productionClaimAction(f.s, f.other.id, f.c.id, claim(f, r), NOW),
      /NOT_FOUND/
    );
    assert.equal(f.tables().tables(), before);
  } finally {
    f.s.close();
  }
});
test('one actor holds a request; repeated current claim is reused, another actor cannot validate or release', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
    editorAccess(f);
    const a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW);
    assert.equal(a.lease.version, 1);
    assert.equal(Date.parse(a.lease.expiresAt), NOW + PRODUCTION_LEASE_MS);
    assert.deepEqual(a.packet, r.packet);
    const again = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r, 1), NOW + 1);
    assert.equal(again.reused, true);
    assert.deepEqual(again.lease, a.lease);
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, claim(f, r, 1), NOW),
      /LEASE_BUSY/
    );
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, check(r, a.lease), NOW),
      /LEASE_FORBIDDEN/
    );
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, release(r, a.lease), NOW),
      /LEASE_FORBIDDEN/
    );
    assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW).usable, true);
    assert.equal(productionClaimState(f.s, f.editor.id, f.c.id, r.id, NOW).usable, false);
    assert.equal(
      productionClaimAction(f.s, f.owner.id, f.c.id, check(r, a.lease), NOW).lease.id,
      a.lease.id
    );
  } finally {
    f.s.close();
  }
});
test('expiration never automatically reclaims or mutates a reservation; stopped confirmation fences old lease', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
    editorAccess(f);
    const a = productionClaimAction(f.s, f.editor.id, f.c.id, claim(f, r), NOW),
      late = NOW + PRODUCTION_LEASE_MS;
    assert.equal(productionClaimState(f.s, f.editor.id, f.c.id, r.id, late).usable, false);
    assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, r.id, late).held, true);
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, check(r, a.lease), late),
      /LEASE_EXPIRED/
    );
    assert.throws(
      () => productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r, 1), late),
      /LEASE_EXPIRED/
    );
    assert.throws(
      () =>
        productionClaimAction(
          f.s,
          f.owner.id,
          f.c.id,
          { ...release(r, a.lease), confirmStopped: false },
          late
        ),
      /중단 확인/
    );
    const freed = productionClaimAction(f.s, f.owner.id, f.c.id, release(r, a.lease), late);
    assert.equal(freed.lease.version, 2);
    assert.equal(freed.lease.state, 'released');
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, check(r, a.lease), late),
      /CONFLICT/
    );
    assert.equal(
      productionClaimAction(f.s, f.owner.id, f.c.id, release(r, freed.lease), late).reused,
      true
    );
    const next = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r, 2), late);
    assert.equal(next.lease.version, 3);
    assert.notEqual(next.lease.id, a.lease.id);
    assert.throws(
      () =>
        productionClaimAction(
          f.s,
          f.editor.id,
          f.c.id,
          check(r, { ...next.lease, id: a.lease.id }),
          late
        ),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('owner cancellation and profile/brand/plan changes invalidate consumption, preserving original packet and requiring explicit release', () => {
  for (const mode of ['cancel', 'profile', 'brand', 'plan']) {
    const f = fixture();
    try {
      const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
        a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW);
      if (mode === 'cancel')
        productionRequestAction(f.s, f.owner.id, f.c.id, {
          action: 'cancel',
          id: r.id,
          version: 1,
          confirm: true,
        });
      if (mode === 'profile')
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, answers: { ...f.draft.answers, promise: '다른 약속' } },
        });
      if (mode === 'brand')
        f.s.clients.save(
          f.owner.id,
          {
            name: '새 브랜드',
            audience: '담당',
            goal: '다른 목표',
            voice: '간결',
            visualRules: '여백',
            pillars: '정보',
            avoid: '허위',
            accent: '#205b4a',
          },
          f.c.id,
          1
        );
      if (mode === 'plan')
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: { ...f.plan, title: '다른 기획' },
          stage: 'selected',
          decision: '수정',
        });
      assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW).usable, false);
      assert.throws(
        () => productionClaimAction(f.s, f.owner.id, f.c.id, check(r, a.lease), NOW),
        /CONFLICT|STALE_CONTEXT/
      );
      assert.deepEqual(
        productionRequestState(f.s, f.owner.id, f.c.id, r.id).view?.packet,
        r.packet
      );
      assert.equal(
        productionClaimAction(f.s, f.owner.id, f.c.id, release(r, a.lease), NOW).lease.state,
        'released'
      );
    } finally {
      f.s.close();
    }
  }
});
test('revoked editor and cross-client callers cannot consume; owner can resolve revoked holder after explicit stop', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      { invite, active } = editorAccess(f),
      a = productionClaimAction(f.s, f.editor.id, f.c.id, claim(f, r), NOW);
    const c2 = f.s.clients.save(f.owner.id, {
      name: '분리 고객사',
      audience: '담당',
      goal: '다른 목표',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
    assert.throws(
      () => productionClaimAction(f.s, f.owner.id, c2.id, check(r, a.lease), NOW),
      /NOT_FOUND/
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    for (const v of [check(r, a.lease), release(r, a.lease), claim(f, r, 1)])
      assert.throws(() => productionClaimAction(f.s, f.editor.id, f.c.id, v, NOW), /NOT_FOUND/);
    assert.throws(() => productionClaimState(f.s, f.editor.id, f.c.id, r.id, NOW), /NOT_FOUND/);
    assert.equal(
      productionClaimAction(f.s, f.owner.id, f.c.id, release(r, a.lease), NOW).lease.state,
      'released'
    );
  } finally {
    f.s.close();
  }
});
test('lease CAS is durable across two stores, account export and backup/restore; no approval or provider reservation changes', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'production-lease-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      before = campaignState(f.s, f.owner.id, f.c.id),
      calls = f.s.generationCount(f.owner.id, NOW);
    const a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW),
      recon = new CoraStore(file);
    try {
      assert.throws(
        () => productionClaimAction(recon, f.owner.id, f.c.id, claim(f, r), NOW),
        /CONFLICT/
      );
      assert.equal(
        productionClaimAction(recon, f.owner.id, f.c.id, check(r, a.lease), NOW).lease.id,
        a.lease.id
      );
    } finally {
      recon.close();
    }
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), before);
    assert.equal(f.s.generationCount(f.owner.id, NOW), calls);
    const exported = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(exported.tables.production_claims.length, 1);
    backupDatabase(file, path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const restored = new CoraStore(path.join(dir, 'restored/studio.sqlite'));
    try {
      assert.equal(
        productionClaimState(restored, f.owner.id, f.c.id, r.id, NOW).lease?.id,
        a.lease.id
      );
    } finally {
      restored.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('focused claim contract permits only explicit reservation operations, no execution or publishing action', () => {
  for (const action of ['claim', 'validate', 'renew', 'release'])
    assert.equal(releaseDenial('/api/cora/production-claims', 'POST', { action }, 'focused'), null);
  for (const action of ['generate', 'complete', 'publish', 'retry'])
    assert.ok(releaseDenial('/api/cora/production-claims', 'POST', { action }, 'focused'));
});

const renew = (r: { id: string; version: number }, l: { id: string; version: number }) => ({
  ...check(r, l),
  action: 'renew',
  confirm: true,
});
test('explicit holder renewal preserves identity and frozen packet, extends only from server time and fences old versions', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW),
      before = campaignState(f.s, f.owner.id, f.c.id),
      calls = f.s.generationCount(f.owner.id, NOW);
    assert.throws(
      () =>
        productionClaimAction(
          f.s,
          f.owner.id,
          f.c.id,
          { ...renew(r, a.lease), confirm: false },
          NOW + 100
        ),
      /확인/
    );
    const b = productionClaimAction(f.s, f.owner.id, f.c.id, renew(r, a.lease), NOW + 100);
    assert.equal(b.reused, false);
    assert.equal(b.lease.id, a.lease.id);
    assert.equal(b.lease.acquiredAt, a.lease.acquiredAt);
    assert.equal(b.lease.actorId, a.lease.actorId);
    assert.equal(b.lease.version, 2);
    assert.equal(Date.parse(b.lease.expiresAt), NOW + 100 + PRODUCTION_LEASE_MS);
    assert.deepEqual(b.packet, r.packet);
    for (const v of [renew(r, a.lease), check(r, a.lease), release(r, a.lease)])
      assert.throws(() => productionClaimAction(f.s, f.owner.id, f.c.id, v, NOW + 101), /CONFLICT/);
    const unchanged = productionClaimAction(f.s, f.owner.id, f.c.id, renew(r, b.lease), NOW + 100);
    assert.equal(unchanged.reused, true);
    assert.deepEqual(unchanged.lease, b.lease);
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), before);
    assert.equal(f.s.generationCount(f.owner.id, NOW), calls);
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('renew cannot revive expired or released reservations or extend another holder, including by owner', () => {
  for (const mode of ['expired', 'released', 'owner', 'editor']) {
    const f = fixture();
    try {
      editorAccess(f);
      const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
        holder = mode === 'owner' ? f.editor.id : f.owner.id,
        a = productionClaimAction(f.s, holder, f.c.id, claim(f, r), NOW);
      const l =
        mode === 'released'
          ? productionClaimAction(f.s, holder, f.c.id, release(r, a.lease), NOW).lease
          : a.lease;
      const actor = mode === 'owner' ? f.owner.id : mode === 'editor' ? f.editor.id : holder;
      assert.throws(
        () =>
          productionClaimAction(
            f.s,
            actor,
            f.c.id,
            renew(r, l),
            mode === 'expired' ? NOW + PRODUCTION_LEASE_MS : NOW + 1
          ),
        /LEASE_EXPIRED|LEASE_FORBIDDEN/
      );
      assert.deepEqual(productionClaimState(f.s, holder, f.c.id, r.id, NOW).lease, l);
    } finally {
      f.s.close();
    }
  }
});
test('renew rejects cancelled or changed inputs without changing lease or historical packet', () => {
  for (const mode of ['cancel', 'profile', 'brand', 'plan']) {
    const f = fixture();
    try {
      const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
        a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW);
      if (mode === 'cancel')
        productionRequestAction(f.s, f.owner.id, f.c.id, {
          action: 'cancel',
          id: r.id,
          version: 1,
          confirm: true,
        });
      if (mode === 'profile')
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 약속' } },
        });
      if (mode === 'brand')
        f.s.clients.save(
          f.owner.id,
          {
            name: '새 브랜드',
            audience: '담당',
            goal: '새 목표',
            voice: '간결',
            visualRules: '여백',
            pillars: '정보',
            avoid: '허위',
            accent: '#205b4a',
          },
          f.c.id,
          1
        );
      if (mode === 'plan')
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: { ...f.plan, title: '새 기획' },
          stage: 'selected',
          decision: '수정',
        });
      assert.throws(
        () => productionClaimAction(f.s, f.owner.id, f.c.id, renew(r, a.lease), NOW + 1),
        /CONFLICT|STALE_CONTEXT/
      );
      assert.deepEqual(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW).lease, a.lease);
      assert.deepEqual(
        productionRequestState(f.s, f.owner.id, f.c.id, r.id).view?.packet,
        r.packet
      );
    } finally {
      f.s.close();
    }
  }
});
test('renew rechecks current grant and conditions in final write lock, including changes after preflight', () => {
  for (const mode of ['grant', 'plan']) {
    const f = fixture();
    try {
      const { invite, active } = editorAccess(f),
        r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
        a = productionClaimAction(f.s, f.editor.id, f.c.id, claim(f, r), NOW),
        atomic = f.s.withClientAccess.bind(f.s);
      let checks = 0;
      f.s.withClientAccess = ((...args: Parameters<typeof f.s.withClientAccess>) => {
        if (++checks === 3) {
          if (mode === 'grant') f.s.team.remove(f.owner.id, invite.id, active.version);
          else
            campaignAction(f.s, f.owner.id, f.c.id, {
              action: 'update',
              id: f.selected.id,
              version: 2,
              plan: { ...f.plan, title: 'preflight 뒤 변경' },
              stage: 'selected',
              decision: '수정',
            });
        }
        return atomic(...args);
      }) as typeof f.s.withClientAccess;
      assert.throws(
        () => productionClaimAction(f.s, f.editor.id, f.c.id, renew(r, a.lease), NOW + 1),
        /NOT_FOUND|STALE_CONTEXT/
      );
      f.s.withClientAccess = atomic;
      assert.deepEqual(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW).lease, a.lease);
    } finally {
      f.s.close();
    }
  }
});
test('two stores cannot renew the same version twice; a lost reply is recovered by read without stacking expiry', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'production-renew-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      a = productionClaimAction(f.s, f.owner.id, f.c.id, claim(f, r), NOW),
      second = new CoraStore(file);
    try {
      const b = productionClaimAction(f.s, f.owner.id, f.c.id, renew(r, a.lease), NOW + 1);
      assert.throws(
        () => productionClaimAction(second, f.owner.id, f.c.id, renew(r, a.lease), NOW + 2),
        /CONFLICT/
      );
      assert.deepEqual(
        productionClaimState(second, f.owner.id, f.c.id, r.id, NOW + 2).lease,
        b.lease
      );
      const c = productionClaimAction(second, f.owner.id, f.c.id, renew(r, b.lease), NOW + 2);
      assert.equal(c.lease.version, 3);
      assert.equal(Date.parse(c.lease.expiresAt), NOW + 2 + PRODUCTION_LEASE_MS);
    } finally {
      second.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('invalid renew creates no reservation schema; other client and revoked holder cannot renew', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      before = f.tables().tables();
    assert.throws(() =>
      productionClaimAction(f.s, f.owner.id, f.c.id, renew(r, { id: 'missing', version: 1 }), NOW)
    );
    assert.equal(f.tables().tables(), before);
    const { invite, active } = editorAccess(f),
      a = productionClaimAction(f.s, f.editor.id, f.c.id, claim(f, r), NOW),
      c2 = f.s.clients.save(f.owner.id, {
        name: '분리',
        audience: '담당',
        goal: '새 목표',
        voice: '간결',
        visualRules: '여백',
        pillars: '정보',
        avoid: '허위',
        accent: '#205b4a',
      });
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, c2.id, renew(r, a.lease), NOW + 1),
      /NOT_FOUND/
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(
      () => productionClaimAction(f.s, f.editor.id, f.c.id, renew(r, a.lease), NOW + 1),
      /NOT_FOUND/
    );
    assert.deepEqual(productionClaimState(f.s, f.owner.id, f.c.id, r.id, NOW).lease, a.lease);
  } finally {
    f.s.close();
  }
});
