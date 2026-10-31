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
      format: 'short_video' as const,
      count: 2,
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
  submitProductionScenes,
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

function cardReady(f: ReturnType<typeof fixture>, actor = f.owner.id) {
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

function ready(f: ReturnType<typeof fixture>, actor = f.owner.id) {
  const a = cardReady(f, actor);
  const videos = a.input.result.cards.map(c => ({
    scenes: c.slides.map((slide, i) => ({
      ...slide,
      seconds: i + 2,
      subtitle: '자막 ' + i,
      keyword: '자막',
    })),
    caption: c.caption,
    design: {
      ratio: '9:16' as const,
      template: 'minimal' as const,
      font: 'sans' as const,
      textScale: 1,
    },
  }));
  return {
    ...a,
    input: {
      ...a.input,
      action: 'submit-scenes',
      result: { format: 'cora-editor-scenes-v1', videos },
    },
  };
}
const snap = (s: CoraStore) =>
  s.module(
    'scene-inspector',
    db => () =>
      JSON.stringify(
        (
          db.prepare('SELECT name,type,sql FROM sqlite_master ORDER BY name').all() as {
            name: string;
            type: string;
            sql: string;
          }[]
        ).map(t => {
          const name = t.name;
          return {
            t,
            rows:
              !name.startsWith('sqlite_') && t.type === 'table'
                ? db.prepare('SELECT * FROM "' + name + '" ORDER BY rowid').all()
                : [],
          };
        })
      )
  )();

test('scene submission preserves exact timing, order, text, design and frozen source/brand; every result is a draft, never MP4', () => {
  const f = fixture();
  try {
    const a = ready(f),
      before = campaignState(f.s, f.owner.id, f.c.id),
      out = submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW);
    assert.equal(out.reused, false);
    assert.equal(out.result.format, 'cora-editor-scenes-v1');
    assert.equal(out.result.projects.length, 2);
    out.result.projects.forEach((r, i) => {
      const p = f.s.get(f.owner.id, r.id)!;
      assert.deepEqual(p.slides, a.input.result.videos[i].scenes);
      assert.deepEqual(p.design, a.input.result.videos[i].design);
      assert.equal(p.caption, a.input.result.videos[i].caption);
      assert.equal(p.clientId, f.c.id);
      assert.deepEqual(p.brandRules, a.r.packet.brandRules);
      assert.equal(
        p.brief.material,
        '합성 자료\n합성 제작실은 원문과 편집 의견을 구분해서 기록합니다.'
      );
      assert.equal(p.workStatus, 'draft');
      assert.equal(p.postedUrl, '');
      assert.match(p.reviewNotes!, /MP4.*완료가 아닙니다/);
      assert.doesNotMatch(JSON.stringify(p), /UNSELECTED_PRIVATE_SOURCE/);
    });
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id), before);
    assert.equal(f.s.generationCount(f.owner.id, NOW), 0);
    assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, a.r.id, NOW).usable, false);
  } finally {
    f.s.close();
  }
});
test('unconfirmed, forged format/workflow/file/source, missing timing, wrong counts and unsafe media reject the whole batch before DDL', () => {
  const f = fixture();
  try {
    const a = ready(f),
      v = a.input.result.videos[0],
      scene = v.scenes[0],
      before = snap(f.s);
    const resultCases = [
      { ...a.input.result, format: 'cora-rendered-mp4-v1' },
      { ...a.input.result, mp4: 'file.mp4' },
      { ...a.input.result, videos: [] },
      { ...a.input.result, videos: [v] },
      { ...a.input.result, videos: [{ ...v, workStatus: 'ready' }, v] },
      { ...a.input.result, videos: [{ ...v, scenes: v.scenes.slice(1) }, v] },
      ...[
        { ...scene, seconds: undefined },
        { ...scene, seconds: 0 },
        { ...scene, seconds: 11 },
        { ...scene, seconds: 1.5 },
        { ...scene, subtitle: undefined },
        { ...scene, subtitle: 'x'.repeat(201) },
        { ...scene, keyword: '없는 단어' },
        { ...scene, sourceUrl: 'https://example.invalid' },
        { ...scene, image: 'https://example.invalid/image.png' },
        { ...scene, subtitle: 'bad\u0001text' },
      ].map(sc => ({
        ...a.input.result,
        videos: [{ ...v, scenes: [sc, ...v.scenes.slice(1)] }, v],
      })),
    ];
    for (const result of resultCases)
      assert.throws(() =>
        submitProductionScenes(f.s, f.owner.id, f.c.id, { ...a.input, result }, NOW)
      );
    assert.throws(() =>
      submitProductionScenes(f.s, f.owner.id, f.c.id, { ...a.input, confirm: false }, NOW)
    );
    assert.throws(() =>
      submitProductionScenes(f.s, f.owner.id, f.c.id, { ...a.input, action: 'submit-video' }, NOW)
    );
    assert.equal(snap(f.s), before);
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('format/action cannot cross a card plan or authorize the preserved video routes', () => {
  const f = fixture();
  try {
    const entry = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, format: 'carousel' },
      stage: 'selected',
      decision: '카드',
    }).entry;
    f.enqueue.campaignVersion = entry.version;
    const a = ready(f);
    assert.throws(() => submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW), /영상/);
    assert.equal(productionResultsModule(f.s).exists(), false);
    assert.equal(
      releaseDenial('/api/cora/production-results', 'POST', { action: 'submit-scenes' }, 'focused'),
      null
    );
    for (const action of ['submit-video', 'render', 'publish', 'retry'])
      assert.ok(releaseDenial('/api/cora/production-results', 'POST', { action }, 'focused'));
    assert.ok(releaseDenial('/api/cora/video', 'POST', {}, 'focused'));
    assert.ok(releaseDenial('/api/cora/video/x', 'GET', {}, 'focused'));
  } finally {
    f.s.close();
  }
});
test('only current lease holder with current editor permission can submit or replay; owner cannot impersonate', () => {
  const f = fixture();
  try {
    const { invite, active } = editorAccess(f),
      a = ready(f, f.editor.id);
    assert.throws(
      () => submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW),
      /LEASE_FORBIDDEN/
    );
    assert.throws(() => submitProductionScenes(f.s, f.other.id, f.c.id, a.input, NOW), /NOT_FOUND/);
    const out = submitProductionScenes(f.s, f.editor.id, f.c.id, a.input, NOW);
    assert.equal(f.s.list(f.editor.id).length, 0);
    assert.equal(f.s.list(f.owner.id).length, 2);
    assert.throws(
      () => submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW),
      /LEASE_FORBIDDEN/
    );
    f.s.team.remove(f.owner.id, invite.id, active.version);
    assert.throws(
      () => submitProductionScenes(f.s, f.editor.id, f.c.id, a.input, NOW),
      /NOT_FOUND/
    );
    assert.deepEqual(productionResultState(f.s, f.owner.id, f.c.id, a.r.id).result, out.result);
  } finally {
    f.s.close();
  }
});
test('expiry, release, cancellation, plan/material/brand changes and renewal fence scene writes', () => {
  for (const mode of ['expiry', 'release', 'cancel', 'plan', 'material', 'brand', 'renew']) {
    const f = fixture();
    try {
      const a = ready(f);
      if (mode === 'release')
        productionClaimAction(f.s, f.owner.id, f.c.id, release(a.r, a.l), NOW);
      if (mode === 'cancel')
        productionRequestAction(f.s, f.owner.id, f.c.id, {
          action: 'cancel',
          id: a.r.id,
          version: 1,
          confirm: true,
        });
      if (mode === 'plan')
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.selected.id,
          version: 2,
          plan: { ...f.plan, title: 'new' },
          stage: 'selected',
          decision: '수정',
        });
      if (mode === 'material')
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: { ...f.draft, knowledge: [{ ...f.draft.knowledge[0], text: 'changed' }] },
        });
      if (mode === 'brand') f.s.clients.save(f.owner.id, { ...f.c, name: 'new' }, f.c.id, 1);
      if (mode === 'renew')
        productionClaimAction(
          f.s,
          f.owner.id,
          f.c.id,
          { ...check(a.r, a.l), action: 'renew', confirm: true },
          NOW + 1
        );
      const before = snap(f.s);
      assert.throws(
        () =>
          submitProductionScenes(
            f.s,
            f.owner.id,
            f.c.id,
            a.input,
            mode === 'expiry' ? NOW + PRODUCTION_LEASE_MS : NOW + 2
          ),
        /CONFLICT|STALE_CONTEXT|LEASE_EXPIRED/
      );
      assert.equal(snap(f.s), before);
      assert.equal(productionResultsModule(f.s).exists(), false);
    } finally {
      f.s.close();
    }
  }
});
test('scene batch/revisions/receipt rollback together on second project or receipt failure', () => {
  for (const mode of ['project', 'receipt']) {
    const f = fixture();
    try {
      const a = ready(f),
        m = productionResultsModule(f.s);
      m.ensure();
      const inject = f.s.module('scene-failure', db => ({ exec: (sql: string) => db.exec(sql) }));
      inject.exec(
        mode === 'project'
          ? "CREATE TRIGGER fail_scene BEFORE INSERT ON projects WHEN (SELECT count(*) FROM projects)>0 BEGIN SELECT RAISE(ABORT,'synthetic failure'); END"
          : "CREATE TRIGGER fail_scene BEFORE INSERT ON production_results BEGIN SELECT RAISE(ABORT,'synthetic failure'); END"
      );
      const before = snap(f.s);
      assert.throws(
        () => submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW),
        /synthetic failure/
      );
      assert.equal(snap(f.s), before);
      assert.equal(m.get(f.owner.id, f.c.id, a.r.id), null);
      assert.equal(productionClaimState(f.s, f.owner.id, f.c.id, a.r.id, NOW).usable, true);
      inject.exec('DROP TRIGGER fail_scene');
      assert.equal(
        submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW).result.projects.length,
        2
      );
    } finally {
      f.s.close();
    }
  }
});
test('scope and plan are rechecked after schema preflight at the atomic result write', () => {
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
            plan: { ...f.plan, title: 'new' },
            stage: 'selected',
            decision: '수정',
          });
      };
      assert.throws(
        () => submitProductionScenes(f.s, f.editor.id, f.c.id, a.input, NOW),
        /NOT_FOUND|STALE_CONTEXT/
      );
      assert.equal(f.s.list(f.owner.id).length, 0);
      assert.equal(m.get(f.owner.id, f.c.id, a.r.id), null);
    } finally {
      f.s.close();
    }
  }
});
test('scene receipt survives reopening, editing, moving, deleting and expired replay without recreation; changed timings conflict', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'scene-receipt-')),
    file = path.join(dir, 'studio.sqlite'),
    f = fixture(file);
  try {
    const a = ready(f),
      out = submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW),
      r = out.result.projects[0],
      p = f.s.get(f.owner.id, r.id)!;
    const second = new CoraStore(file);
    try {
      assert.deepEqual(
        productionResultState(second, f.owner.id, f.c.id, a.r.id).result,
        out.result
      );
    } finally {
      second.close();
    }
    const exp = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(
      (exp.tables.production_results[0] as { format: string }).format,
      'cora-editor-scenes-v1'
    );
    const v = a.input.result.videos[0];
    assert.throws(
      () =>
        submitProductionScenes(
          f.s,
          f.owner.id,
          f.c.id,
          {
            ...a.input,
            result: {
              ...a.input.result,
              videos: [
                { ...v, scenes: v.scenes.map(s => ({ ...s, seconds: 1 })) },
                a.input.result.videos[1],
              ],
            },
          },
          NOW
        ),
      /CONFLICT/
    );
    f.s.save(f.owner.id, { ...p, caption: 'edited' }, p.id, 1);
    const moved = f.s.clients.save(f.owner.id, { ...f.c, name: 'other' });
    f.s.save(f.owner.id, { ...f.s.get(f.owner.id, p.id)!, clientId: moved.id }, p.id, 2);
    assert.equal(
      productionRequestState(f.s, f.owner.id, f.c.id, a.r.id).view!.result!.projects[0]
        .currentVersion,
      null
    );
    f.s.delete(f.owner.id, p.id, 3);
    const before = snap(f.s);
    assert.deepEqual(
      submitProductionScenes(f.s, f.owner.id, f.c.id, a.input, NOW + PRODUCTION_LEASE_MS).result,
      out.result
    );
    assert.equal(snap(f.s), before);
    assert.equal(f.s.get(f.owner.id, p.id), null);
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('legacy card receipt reads/replays without DDL; later additive format migration preserves every old byte and digest', () => {
  const f = fixture();
  try {
    const entry = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: f.selected.id,
      version: 2,
      plan: { ...f.plan, format: 'carousel' },
      stage: 'selected',
      decision: '카드',
    }).entry;
    f.enqueue.campaignVersion = entry.version;
    const a = cardReady(f),
      out = submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW),
      m = productionResultsModule(f.s);
    f.s.module(
      'legacy-result',
      db => () => db.exec('ALTER TABLE production_results DROP COLUMN format')
    )();
    const row = m.row(f.owner.id, f.c.id, a.r.id),
      before = snap(f.s);
    assert.equal(m.hasFormat(), false);
    assert.deepEqual(productionResultState(f.s, f.owner.id, f.c.id, a.r.id).result, out.result);
    assert.deepEqual(
      submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).result,
      out.result
    );
    assert.equal(snap(f.s), before);
    m.ensure();
    const { format, ...migrated } = m.row(f.owner.id, f.c.id, a.r.id)!;
    assert.equal(format, 'cora-editor-cards-v1');
    assert.deepEqual(migrated, { ...row });
    assert.deepEqual(
      submitProductionCards(f.s, f.owner.id, f.c.id, a.input, NOW).result,
      out.result
    );
  } finally {
    f.s.close();
  }
});
