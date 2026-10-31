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
test('empty queue reads are inert and unauthorized or unconfirmed requests never initialize a table', () => {
  const f = fixture();
  try {
    const before = f.tables().tables();
    assert.deepEqual(productionRequestState(f.s, f.owner.id, f.c.id), { requests: [], view: null });
    assert.equal(f.tables().tables(), before);
    for (const input of [
      { ...f.enqueue, confirm: false },
      { ...f.enqueue, campaignVersion: 0 },
      { ...f.enqueue, campaignId: 'missing' },
    ])
      assert.throws(() => productionRequestAction(f.s, f.owner.id, f.c.id, input));
    assert.throws(() => productionRequestAction(f.s, f.other.id, f.c.id, f.enqueue), /NOT_FOUND/);
    assert.equal(f.tables().tables(), before);
  } finally {
    f.s.close();
  }
});
test('immutable handoff freezes selected facts, brand and plan for either format; duplicate enqueue is one request with no AI call', () => {
  const f = fixture();
  try {
    const before = campaignState(f.s, f.owner.id, f.c.id),
      a = productionRequestAction(f.s, f.owner.id, f.c.id, {
        ...f.enqueue,
        packet: { text: 'UNTRUSTED_PACKET' },
      });
    assert.equal(a.request.version, 1);
    assert.equal(a.request.status, 'waiting');
    assert.deepEqual(a.request.packet.policy, { automaticGeneration: false, publishing: false });
    assert.equal(a.request.packet.brandRules.version, f.c.version);
    assert.deepEqual(
      a.request.packet.brief.knowledge.map(k => k.id),
      ['fact']
    );
    assert.doesNotMatch(JSON.stringify(a.request), /UNSELECTED_PRIVATE_SOURCE|UNTRUSTED_PACKET/);
    assert.equal(
      productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request.id,
      a.request.id
    );
    assert.equal(productionRequestState(f.s, f.owner.id, f.c.id).requests.length, 1);
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), before);
    const video = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, format: 'short_video' },
      stage: 'selected',
      decision: '영상으로 설명',
    }).entry;
    const v = productionRequestAction(f.s, f.owner.id, f.c.id, {
      ...f.enqueue,
      campaignVersion: video.version,
    });
    assert.equal(v.request.packet.campaign.plan.format, 'short_video');
    assert.equal(
      productionRequestState(f.s, f.owner.id, f.c.id, a.request.id).view?.current,
      false
    );
  } finally {
    f.s.close();
  }
});
test('shared editor reads selected handoff only; cannot enqueue/cancel and revoked access cannot read packets', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
    const invite = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]);
    const active = f.s.team.respond(f.editor.id, invite.id, true, invite.version);
    assert.equal(
      productionRequestState(f.s, f.editor.id, f.c.id, r.id).view?.packet.campaign.id,
      f.selected.id
    );
    assert.throws(() => productionRequestAction(f.s, f.editor.id, f.c.id, f.enqueue), /소유자/);
    assert.throws(
      () =>
        productionRequestAction(f.s, f.editor.id, f.c.id, {
          action: 'cancel',
          id: r.id,
          version: 1,
          confirm: true,
        }),
      /소유자/
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(() => productionRequestState(f.s, f.editor.id, f.c.id, r.id), /NOT_FOUND/);
    assert.throws(() => productionRequestState(f.s, f.other.id, f.c.id, r.id), /NOT_FOUND/);
    const c2 = f.s.clients.save(f.owner.id, {
      name: '다른 고객사',
      audience: '다른 담당',
      goal: '별도',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
    assert.throws(() => productionRequestState(f.s, f.owner.id, c2.id, r.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('cancellation uses explicit confirmation and CAS; repeats preserve cancelled state and require new plan version to enqueue again', () => {
  const f = fixture();
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
      body = JSON.stringify(r.packet),
      input = { action: 'cancel', id: r.id, version: 1, confirm: true };
    assert.throws(() =>
      productionRequestAction(f.s, f.owner.id, f.c.id, { ...input, confirm: false })
    );
    assert.throws(
      () => productionRequestAction(f.s, f.owner.id, f.c.id, { ...input, version: 2 }),
      /CONFLICT/
    );
    const c = productionRequestAction(f.s, f.owner.id, f.c.id, input).request;
    assert.equal(c.status, 'cancelled');
    assert.equal(c.version, 2);
    assert.equal(JSON.stringify(c.packet), body);
    assert.throws(() => productionRequestAction(f.s, f.owner.id, f.c.id, input), /CONFLICT/);
    assert.equal(
      productionRequestAction(f.s, f.owner.id, f.c.id, { ...input, version: 2 }).reused,
      true
    );
    assert.equal(
      productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request.status,
      'cancelled'
    );
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries[0].stage, 'selected');
  } finally {
    f.s.close();
  }
});
test('saved profile/brand/selection changes invalidate conditions but never rewrite historical packet', () => {
  for (const mode of ['profile', 'brand', 'held', 'proposal'] as const) {
    const f = fixture();
    try {
      const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request,
        body = JSON.stringify(r.packet);
      if (mode === 'profile')
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 운영 방향' } },
        });
      if (mode === 'brand')
        f.s.clients.save(
          f.owner.id,
          {
            name: '새 브랜드',
            audience: '새 독자',
            goal: '새 목표',
            voice: '새 말투',
            visualRules: '여백',
            pillars: '정보',
            avoid: '허위',
            accent: '#205b4a',
          },
          f.c.id,
          1
        );
      if (mode === 'held')
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: f.plan,
          stage: 'held',
          decision: '새 자료 확인',
        });
      if (mode === 'proposal')
        f.s
          .module('test-change', db => ({
            change: () =>
              db
                .prepare('INSERT INTO strategy_proposals VALUES(?,?,?,?,?,?)')
                .run(
                  'changed',
                  f.owner.id,
                  f.c.id,
                  1,
                  JSON.stringify({ summary: '새 제안', series: [] }),
                  new Date().toISOString()
                ),
          }))
          .change();
      assert.equal(productionRequestState(f.s, f.owner.id, f.c.id, r.id).view?.current, false);
      assert.equal(
        JSON.stringify(productionRequestState(f.s, f.owner.id, f.c.id, r.id).view?.packet),
        body
      );
      assert.throws(
        () => productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue),
        /CONFLICT|STALE_CONTEXT/
      );
      assert.equal(productionRequestState(f.s, f.owner.id, f.c.id).requests.length, 1);
    } finally {
      f.s.close();
    }
  }
});
test('only selected plans may enqueue; queue reads after creation do not change any stored request', () => {
  const f = fixture();
  try {
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: f.plan,
      stage: 'candidate',
      decision: '',
    });
    assert.throws(
      () => productionRequestAction(f.s, f.owner.id, f.c.id, { ...f.enqueue, campaignVersion: 3 }),
      /선택한/
    );
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 3,
      plan: f.plan,
      stage: 'selected',
      decision: '다시 선택',
    });
    productionRequestAction(f.s, f.owner.id, f.c.id, { ...f.enqueue, campaignVersion: 4 });
    const before = f.tables().rows();
    productionRequestState(f.s, f.owner.id, f.c.id);
    assert.equal(f.tables().rows(), before);
    assert.equal(
      releaseDenial('/api/cora/production-requests', 'POST', { action: 'enqueue' }),
      null
    );
    assert.ok(releaseDenial('/api/cora/production-requests', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
  }
});
test('held and excluded plans block fresh handoff and invalidate earlier handoff without granting publication approval', () => {
  for (const stage of ['held', 'excluded'] as const) {
    const f = fixture();
    try {
      const original = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
      const packet = JSON.stringify(original.packet);
      const changed = campaignAction(f.s, f.owner.id, f.c.id, {
        action: 'update',
        id: f.selected.id,
        version: 2,
        plan: f.plan,
        stage,
        decision: '제작 후보에서 보류 또는 제외',
      }).entry;
      const before = f.tables().rows();
      assert.throws(
        () =>
          productionRequestAction(f.s, f.owner.id, f.c.id, {
            ...f.enqueue,
            campaignVersion: changed.version,
          }),
        /선택한/
      );
      assert.equal(f.tables().rows(), before);
      const view = productionRequestState(f.s, f.owner.id, f.c.id, original.id).view!;
      assert.equal(view.current, false);
      assert.equal(JSON.stringify(view.packet), packet);
      assert.deepEqual(view.packet.policy, { automaticGeneration: false, publishing: false });
      assert.deepEqual(f.s.reviews(f.owner.id), []);
      assert.deepEqual(f.s.publications(f.owner.id), []);
      assert.ok(releaseDenial('/api/cora/production-requests', 'POST', { action: 'publish' }));
    } finally {
      f.s.close();
    }
  }
});
test('handoff is preserved on reconnect, account export and database backup/restore', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'production-queue-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  try {
    const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
    const exported = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(exported.tables.production_requests.length, 1);
    const recon = new CoraStore(file);
    try {
      assert.equal(productionRequestState(recon, f.owner.id, f.c.id, r.id).view?.id, r.id);
    } finally {
      recon.close();
    }
    backupDatabase(file, path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const restored = new CoraStore(path.join(dir, 'restored/studio.sqlite'));
    try {
      assert.deepEqual(
        productionRequestState(restored, f.owner.id, f.c.id, r.id).view?.packet,
        r.packet
      );
    } finally {
      restored.close();
    }
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
