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
import {
  submitProductionCards,
  productionResultState,
} from '../lib/cora/production-result-service';
import { productionResultsModule } from '../lib/cora/production-results';
import { outline, sampleBrief, ideasFor } from '../lib/cora/model';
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

function ready(f: ReturnType<typeof fixture>, actor = f.owner.id) {
  const r = productionRequestAction(f.s, f.owner.id, f.c.id, f.enqueue).request;
  const l = productionClaimAction(f.s, actor, f.c.id, claim(f, r), NOW).lease;
  const cards = Array.from({ length: r.packet.campaign.plan.count }, (_, i) => ({
    slides: Array.from({ length: r.packet.campaign.plan.slideCount }, (_, j) => ({
      id: 'slide-' + i + '-' + j,
      headline: '합성 제목 ' + j,
      body: '합성 본문 ' + j,
    })),
    caption: '합성 캡션 ' + i,
  }));
  return {
    r,
    l,
    input: {
      ...check(r, l),
      action: 'submit-card',
      confirm: true,
      result: { format: 'cora-editor-cards-v1', cards },
    },
  };
}
test('card completion uses frozen source and brand, saves a new draft, receipt and revisions atomically; repeated receipt is read only', () => {
  const f = fixture();
  try {
    const old = f.s.save(f.owner.id, outline(sampleBrief, ideasFor(sampleBrief)[0]))!,
      a = ready(f),
      before = campaignState(f.s, f.owner.id, f.c.id),
      calls = f.s.generationCount(f.owner.id, NOW);
    assert.equal(productionResultState(f.s, f.owner.id, f.c.id, a.r.id).result, null);
    const out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW);
    assert.equal(out.reused, false);
    assert.equal(out.result.projects.length, 1);
    const p = f.s.get(f.owner.id, out.result.projects[0].id)!;
    assert.equal(p.workStatus, 'draft');
    assert.equal(p.postedUrl, '');
    assert.equal(p.clientId, f.c.id);
    assert.deepEqual(p.brandRules, a.r.packet.brandRules);
    assert.equal(
      p.brief.material,
      '합성 자료\n합성 제작실은 원문과 편집 의견을 구분해서 기록합니다.'
    );
    assert.equal(p.idea, f.plan.title);
    assert.equal(JSON.stringify(p).includes('UNSELECTED_PRIVATE_SOURCE'), false);
    assert.deepEqual(f.s.get(f.owner.id, old.id), old);
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), before);
    assert.equal(f.s.generationCount(f.owner.id, NOW), calls);
    const again = submitProductionCards(
      f.s,
      f.owner.id,
      f.c.id,
      a.input,
      NOW + PRODUCTION_LEASE_MS
    );
    assert.equal(again.reused, true);
    assert.deepEqual(again.result, out.result);
    assert.equal(f.s.list(f.owner.id).length, 2);
    assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, a.r.id, NOW).usable, false);
    for (const v of [claim(f, a.r, 1), check(a.r, a.l)])
      assert.throws(() => productionClaimAction(f.s, f.owner.id, f.c.id, v, NOW), /RESULT_EXISTS/);
    assert.throws(
      () =>
        submitProductionCards(
          f.s,
          f.owner.id,
          f.c.id,
          {
            ...a.input,
            result: { ...a.input.result, cards: [{ ...a.input.result.cards[0], caption: '변경' }] },
          },
          NOW
        ),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('invalid quantities, forged workflow/source fields and unconfirmed writes create neither result schema nor draft', () => {
  const f = fixture();
  try {
    const a = ready(f),
      before = f.tables().tables();
    const cases = [
      { ...a.input, confirm: false },
      { ...a.input, action: 'publish' },
      { ...a.input, version: 0 },
      { ...a.input, result: { ...a.input.result, clientId: 'forged' } },
      { ...a.input, result: { ...a.input.result, cards: [] } },
      {
        ...a.input,
        result: {
          ...a.input.result,
          cards: [
            { ...a.input.result.cards[0], slides: a.input.result.cards[0].slides.slice(0, 2) },
          ],
        },
      },
      {
        ...a.input,
        result: { ...a.input.result, cards: [{ ...a.input.result.cards[0], workStatus: 'ready' }] },
      },
      {
        ...a.input,
        result: {
          ...a.input.result,
          cards: [{ ...a.input.result.cards[0], brief: { material: 'forged' } }],
        },
      },
    ];
    for (const v of cases)
      assert.throws(() => submitProductionCards(f.s, f.owner.id, f.c.id, v, NOW));
    assert.equal(f.s.list(f.owner.id).length, 0);
    assert.equal(f.tables().tables(), before);
  } finally {
    f.s.close();
  }
});
test('expired, released, cancelled or changed planning context cannot save results', () => {
  for (const mode of ['expiry', 'release', 'cancel', 'brand', 'profile', 'plan']) {
    const f = fixture();
    try {
      const a = ready(f),
        before = f.s.list(f.owner.id);
      if (mode === 'release')
        productionClaimAction(f.s, f.owner.id, f.c.id, release(a.r, a.l), NOW);
      if (mode === 'cancel')
        productionRequestAction(f.s, f.owner.id, f.c.id, {
          action: 'cancel',
          id: a.r.id,
          version: 1,
          confirm: true,
        });
      if (mode === 'brand')
        f.s.clients.save(
          f.owner.id,
          {
            name: '새 이름',
            audience: '담당',
            goal: '목표',
            voice: '간결',
            visualRules: '여백',
            pillars: '정보',
            avoid: '허위',
            accent: '#205b4a',
          },
          f.c.id,
          1
        );
      if (mode === 'profile')
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, answers: { ...f.draft.answers, promise: '바뀐 방향' } },
        });
      if (mode === 'plan')
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: { ...f.plan, title: '바뀐 기획' },
          stage: 'selected',
          decision: '수정',
        });
      assert.throws(
        () =>
          submitProductionCards(
            f.s,
            f.owner.id,
            f.c.id,
            a.input,
            mode === 'expiry' ? NOW + PRODUCTION_LEASE_MS : NOW
          ),
        /CONFLICT|STALE_CONTEXT|LEASE_EXPIRED/
      );
      assert.deepEqual(f.s.list(f.owner.id), before);
      assert.equal(productionResultsModule(f.s).exists(), false);
    } finally {
      f.s.close();
    }
  }
});
test('only the current holder can submit; grant revocation and another client deny writes and receipt replay', () => {
  const f = fixture();
  try {
    const { invite, active } = editorAccess(f),
      a = ready(f, f.editor.id);
    assert.throws(
      () => submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW),
      /LEASE_FORBIDDEN/
    );
    assert.throws(() => submitProductionCards(f.s, f.other.id, f.c.id, a.input, NOW), /NOT_FOUND/);
    const out = submitProductionCards(f.s, f.editor.id, f.c.id, a.input, NOW);
    assert.ok(f.s.get(f.owner.id, out.result.projects[0].id));
    assert.equal(f.s.list(f.editor.id).length, 0);
    assert.throws(
      () => submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW),
      /LEASE_FORBIDDEN/
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(() => submitProductionCards(f.s, f.editor.id, f.c.id, a.input, NOW), /NOT_FOUND/);
    assert.throws(() => productionResultState(f.s, f.editor.id, f.c.id, a.r.id), /NOT_FOUND/);
    assert.deepEqual(productionResultState(f.s, f.owner.id, f.c.id, a.r.id).result, out.result);
  } finally {
    f.s.close();
  }
});
test('entire card batch rolls back if a later project or receipt insert fails; successful retry creates only the whole new batch', () => {
  for (const failure of ['project', 'receipt']) {
    const f = fixture();
    try {
      const selected = campaignAction(f.s, f.owner.id, f.c.id, {
        action: 'update',
        id: f.selected.id,
        version: 2,
        plan: { ...f.plan, count: 2 },
        stage: 'selected',
        decision: '두 묶음',
      }).entry;
      f.enqueue.campaignVersion = selected.version;
      const a = ready(f);
      productionResultsModule(f.s).ensure();
      const inspector = f.s.module('fault-injection', db => ({
        exec: (sql: string) => db.exec(sql),
        count: () => db.prepare('SELECT count(*) n FROM revisions').get() as { n: number },
      }));
      inspector.exec(
        failure === 'project'
          ? "CREATE TRIGGER fail_result BEFORE INSERT ON projects WHEN (SELECT count(*) FROM projects)>0 BEGIN SELECT RAISE(ABORT,'synthetic second project failure'); END"
          : "CREATE TRIGGER fail_result BEFORE INSERT ON production_results BEGIN SELECT RAISE(ABORT,'synthetic receipt failure'); END"
      );
      assert.throws(
        () => submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW),
        /synthetic/
      );
      assert.equal(f.s.list(f.owner.id).length, 0);
      assert.equal(inspector.count().n, 0);
      assert.equal(productionResultState(f.s, f.owner.id, f.c.id, a.r.id).result, null);
      assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, a.r.id, NOW).usable, true);
      inspector.exec('DROP TRIGGER fail_result');
      const out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW);
      assert.equal(out.result.projects.length, 2);
      assert.equal(f.s.list(f.owner.id).length, 2);
      assert.equal(inspector.count().n, 2);
    } finally {
      f.s.close();
    }
  }
});
test('persisted receipt is stable across stores, backup/export and later edits/deletion; replay cannot recreate projects', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'production-result-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  try {
    const a = ready(f),
      out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW),
      p = out.result.projects[0],
      second = new CoraStore(file);
    try {
      assert.equal(submitProductionCards(second, f.owner.id, f.c.id, a.input, NOW).reused, true);
    } finally {
      second.close();
    }
    const exported = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(exported.tables.production_results.length, 1);
    backupDatabase(file, path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const restored = new CoraStore(path.join(dir, 'restored/studio.sqlite'));
    try {
      assert.deepEqual(
        productionResultState(restored, f.owner.id, f.c.id, a.r.id).result,
        out.result
      );
    } finally {
      restored.close();
    }
    const current = f.s.get(f.owner.id, p.id)!;
    f.s.save(f.owner.id, { ...current, caption: '사람이 나중에 수정' }, p.id, p.version);
    assert.equal(
      submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).result.projects[0].version,
      1
    );
    assert.equal(f.s.get(f.owner.id, p.id)!.version, 2);
    f.s
      .module('synthetic-delete', db => ({
        run: () => db.prepare('DELETE FROM projects WHERE id=?').run(p.id),
      }))
      .run();
    assert.equal(submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).reused, true);
    assert.equal(f.s.get(f.owner.id, p.id), null);
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('video plans remain explicit unsupported and cannot claim a video render or post through card receipt', () => {
  const f = fixture();
  try {
    const selected = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, format: 'short_video' },
      stage: 'selected',
      decision: '영상',
    }).entry;
    f.enqueue.campaignVersion = selected.version;
    const a = ready(f);
    assert.throws(() => submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW), /영상/);
    assert.equal(productionResultsModule(f.s).exists(), false);
    assert.equal(f.s.list(f.owner.id).length, 0);
    assert.equal(
      releaseDenial('/api/cora/production-results', 'POST', { action: 'submit-card' }, 'focused'),
      null
    );
    for (const action of ['generate', 'publish', 'retry', 'submit-video', 'complete'])
      assert.ok(releaseDenial('/api/cora/production-results', 'POST', { action }, 'focused'));
  } finally {
    f.s.close();
  }
});
test('permission or selected plan changed after preflight is rechecked at the final atomic write', () => {
  for (const mode of ['permission', 'plan']) {
    const f = fixture();
    try {
      const { invite, active } = editorAccess(f),
        a = ready(f, f.editor.id),
        m = productionResultsModule(f.s),
        ensure = m.ensure.bind(m);
      m.ensure = () => {
        ensure();
        if (mode === 'permission') f.s.team.remove(f.owner.id, invite.id, active.version);
        else
          campaignAction(f.s, f.owner.id, f.c.id, {
            action: 'update',
            id: f.selected.id,
            version: 2,
            plan: { ...f.plan, title: 'preflight 뒤 변경' },
            stage: 'selected',
            decision: '수정',
          });
      };
      assert.throws(
        () => submitProductionCards(f.s, f.editor.id, f.c.id, a.input, NOW),
        /NOT_FOUND|STALE_CONTEXT/
      );
      assert.equal(f.s.list(f.owner.id).length, 0);
      assert.equal(m.get(f.owner.id, f.c.id, a.r.id), null);
    } finally {
      f.s.close();
    }
  }
});
test('handoff queue links historical saved versions to current same-client drafts without exposing source content or changing rows', () => {
  const f = fixture();
  try {
    const a = ready(f),
      out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).result;
    const snapshot = () =>
      f.s.module(
        's40-reader',
        db => () =>
          JSON.stringify(
            [
              'projects',
              'revisions',
              'production_requests',
              'production_claims',
              'production_results',
            ].map(t => db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').all())
          )
      )();
    const before = snapshot(),
      v = productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!;
    assert.deepEqual(v.result, {
      id: out.id,
      createdAt: out.createdAt,
      projects: [
        { id: out.projects[0].id, savedVersion: 1, currentVersion: 1, workStatus: 'draft' },
      ],
    });
    assert.equal(snapshot(), before);
    assert.doesNotMatch(JSON.stringify(v), /UNSELECTED_PRIVATE_SOURCE|digest|leaseVersion/);
    const p = f.s.get(f.owner.id, out.projects[0].id)!;
    f.s.save(f.owner.id, { ...p, caption: '사람 수정', workStatus: 'review' }, p.id, p.version);
    const changed = productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!;
    assert.equal(changed.result?.projects[0].savedVersion, 1);
    assert.equal(changed.result?.projects[0].currentVersion, 2);
    assert.equal(changed.result?.projects[0].workStatus, 'review');
    assert.deepEqual(changed.packet, v.packet);
  } finally {
    f.s.close();
  }
});
test('handoff receipt remains after deleted or moved output; other-client draft details never leak or get recreated', () => {
  const f = fixture();
  try {
    const a = ready(f),
      out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).result,
      p = f.s.get(f.owner.id, out.projects[0].id)!;
    const otherClient = f.s.clients.save(f.owner.id, {
      name: '별도 고객',
      audience: '별도',
      goal: '별도',
      voice: '간결',
      visualRules: '여백',
      pillars: '정보',
      avoid: '허위',
      accent: '#205b4a',
    });
    f.s.save(
      f.owner.id,
      {
        ...p,
        clientId: otherClient.id,
        brandRules: f.s.clients.rules(f.owner.id, otherClient.id, otherClient.version),
        idea: 'OTHER_CLIENT_SECRET',
        caption: 'OTHER_CLIENT_CAPTION',
      },
      p.id,
      1
    );
    const v = productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!;
    assert.deepEqual(v.result?.projects, [
      { id: p.id, savedVersion: 1, currentVersion: null, workStatus: null },
    ]);
    assert.doesNotMatch(JSON.stringify(v), /OTHER_CLIENT_SECRET|OTHER_CLIENT_CAPTION/);
    assert.equal(f.s.delete(f.owner.id, p.id, 2), true);
    assert.deepEqual(
      productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view?.result,
      v.result
    );
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('result queue respects current team grants and keeps receipts when planning conditions change or handoff is cancelled', () => {
  const f = fixture();
  try {
    const { invite, active } = editorAccess(f),
      a = ready(f, f.editor.id),
      out = submitProductionCards(f.s, f.editor.id, f.c.id, a.input, NOW).result;
    assert.equal(productionRequestState(f.s, f.editor.id, f.c.id, a.r.id).view?.result?.id, out.id);
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 방향' } },
    });
    const changed = productionRequestState(f.s, f.editor.id, f.c.id, a.r.id).view!;
    assert.equal(changed.current, false);
    assert.equal(changed.result?.id, out.id);
    productionRequestAction(f.s, f.owner.id, f.c.id, {
      action: 'cancel',
      id: a.r.id,
      version: 1,
      confirm: true,
    });
    const cancelled = productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!;
    assert.equal(cancelled.status, 'cancelled');
    assert.deepEqual(cancelled.result, changed.result);
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(() => productionRequestState(f.s, f.editor.id, f.c.id, a.r.id), /NOT_FOUND/);
    assert.throws(() => productionRequestState(f.s, f.other.id, f.c.id, a.r.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('queued request without result keeps its old response shape and does not initialize result schema', () => {
  const f = fixture();
  try {
    const a = ready(f),
      before = f.tables().tables();
    const v = productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!;
    assert.equal(Object.hasOwn(v, 'result'), false);
    assert.equal(productionResultsModule(f.s).exists(), false);
    assert.equal(f.tables().tables(), before);
  } finally {
    f.s.close();
  }
});

test('renewed lease fences stale result submission; successful receipt blocks later renewal without changing drafts', () => {
  const f = fixture();
  try {
    const a = ready(f),
      b = productionClaimAction(
        f.s,
        f.owner.id,
        f.c.id,
        { ...check(a.r, a.l), action: 'renew', confirm: true },
        NOW + 1
      );
    assert.throws(
      () => submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW + 2),
      /CONFLICT/
    );
    assert.equal(f.s.list(f.owner.id).length, 0);
    const input = { ...a.input, version: b.lease.version },
      out = submitProductionCards(f.s, f.owner.id, f.c.id, input, NOW + 2),
      before = f.s.list(f.owner.id);
    assert.equal(out.result.leaseVersion, 2);
    assert.throws(
      () =>
        productionClaimAction(
          f.s,
          f.owner.id,
          f.c.id,
          { ...check(a.r, b.lease), action: 'renew', confirm: true },
          NOW + 3
        ),
      /RESULT_EXISTS/
    );
    assert.deepEqual(f.s.list(f.owner.id), before);
    assert.deepEqual(productionClaimState(f.s, f.owner.id, f.c.id, a.r.id, NOW + 3).lease, b.lease);
    assert.equal(submitProductionCards(f.s, f.owner.id, f.c.id, input, NOW + 3).reused, true);
  } finally {
    f.s.close();
  }
});
