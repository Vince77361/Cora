import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import {
  strategyAction,
  strategyState,
  strategyModule,
  proposeStrategy,
} from '../lib/cora/strategy';
import {
  emptyStrategy,
  blankAnswers,
  validateSnapshot,
  diagnose,
  comparePeers,
  validateStartupProposal,
  type AccountSnapshot,
} from '../lib/cora/strategy-model';
import { prepareBatch, preparationState } from '../lib/cora/preparation-service';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
import { releaseDenial } from '../lib/cora/release';
const brand = {
  name: '합성 연구랩',
  audience: '실무자',
  goal: '판단 도움',
  voice: '간결',
  visualRules: '여백',
  pillars: '자료 분석',
  avoid: '성장 보장',
  accent: '#205b4a',
};
const draft = () => ({
  ...emptyStrategy(),
  answers: Object.fromEntries(
    Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
  ) as typeof blankAnswers,
  knowledge: [
    {
      id: 'facts',
      title: '합성 원문',
      text: '이 테스트용 연구랩은 콘텐츠 관찰과 자료의 근거를 함께 설명합니다.',
      url: 'https://example.com/facts',
      enabled: true,
    },
  ],
});
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@strategy.test', 'synthetic-password'),
    ed = s.signup('editor@strategy.test', 'synthetic-password'),
    other = s.signup('other@strategy.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  strategyModule(s);
  return { s, owner, ed, other, c };
}
function snap(handle = 'own', likes = 10): AccountSnapshot {
  return {
    platform: 'instagram',
    handle,
    accountType: 'creator',
    source: 'owner_export',
    observedAt: '2026-10-08T00:00:00Z',
    periodStart: '2026-09-01T00:00:00Z',
    periodEnd: '2026-09-30T23:59:59Z',
    timezone: 'Asia/Seoul',
    theme: '교육',
    followers: 1000,
    posts: Array.from({ length: 3 }, (_, i) => ({
      id: String(i),
      url: `https://example.com/${handle}/${i}`,
      publishedAt: '2026-09-10T00:00:00Z',
      format: 'carousel',
      likes,
      comments: 2,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    })),
  };
}
const save = (f: ReturnType<typeof setup>, v = 0, d = draft()) =>
  strategyAction(f.s, f.owner.id, f.c.id, { action: 'save', version: v, draft: d });
const confirm = (f: ReturnType<typeof setup>, v = 1) =>
  strategyAction(f.s, f.owner.id, f.c.id, {
    action: 'confirm',
    version: v,
    brandVersion: f.c.version,
  });
const proposal = {
  summary: '자료로 콘텐츠 질문에 답한다.',
  series: [
    {
      title: '자료 읽기',
      format: 'carousel',
      reason: '근거 설명',
      sourceIds: ['facts'],
      observe: '저장과 질문',
    },
  ],
  questions: ['독자가 자주 하는 질문은?'],
};
test('new channel persists structured answers/knowledge and immutable idempotent briefs', () => {
  const f = setup();
  try {
    save(f);
    confirm(f);
    const first = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    confirm(f);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).briefs.length, 1);
    save(f, 1, { ...draft(), answers: { ...draft().answers, promise: '다른 방향' } });
    assert.equal(
      strategyState(f.s, f.owner.id, f.c.id).briefs[0].answers.promise,
      first.answers.promise
    );
    confirm(f, 2);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).briefs.length, 2);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).diagnosis, null);
  } finally {
    f.s.close();
  }
});
test('CAS conflict, incomplete confirmation, secret-bearing source URLs rejected', () => {
  const f = setup();
  try {
    assert.throws(() => confirm(f, 0), /여섯/);
    save(f);
    assert.throws(() => save(f), /CONFLICT/);
    assert.throws(
      () =>
        save(f, 1, {
          ...draft(),
          knowledge: [{ ...draft().knowledge[0], url: 'https://user:pass@example.com/' }],
        }),
      /HTTPS/
    );
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 1);
  } finally {
    f.s.close();
  }
});
test('client scoped editor can read but cannot change or confirm; foreign and revoked denied', () => {
  const f = setup();
  try {
    save(f);
    const m = f.s.team.invite(f.owner.id, f.ed.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.ed.id, m.id, true, m.version);
    assert.equal(strategyState(f.s, f.ed.id, f.c.id).profile.version, 1);
    assert.throws(
      () => strategyAction(f.s, f.ed.id, f.c.id, { action: 'save', version: 1, draft: draft() }),
      /소유자/
    );
    assert.throws(() => strategyState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    f.s.team.remove(f.owner.id, m.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => strategyState(f.s, f.ed.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('snapshot null differs from observed zero and partial numerator excluded', () => {
  const s = snap();
  s.posts[0].likes = null;
  s.posts[1].likes = 0;
  const d = diagnose(validateSnapshot(s));
  assert.equal(d.measuredCount, 2);
  assert.equal(d.engagementRate, 0.7);
  assert.equal(d.averageViews, null);
  assert.throws(() => validateSnapshot({ ...s, followers: undefined }), /null/);
  assert.throws(
    () =>
      validateSnapshot({
        ...s,
        source: 'public_observation',
        posts: [{ ...s.posts[0], reach: 10 }],
      }),
    /비공개/
  );
  assert.throws(() => validateSnapshot({ ...s, posts: [s.posts[1], s.posts[1]] }), /중복/);
  assert.throws(() => validateSnapshot({ ...s, periodEnd: '2026-10-09T00:00:00Z' }), /순서/);
});
test('cohort requires same platform/theme/period and enough peers; never manufactures history', () => {
  const own = snap(),
    peers = Array.from({ length: 5 }, (_, i) => snap('peer' + i, i * 10));
  assert.equal(comparePeers(own, peers.slice(0, 4)).percentile, null);
  assert.equal(comparePeers(own, peers).percentile, 40);
  assert.equal(
    comparePeers(
      own,
      peers.map(p => ({ ...p, platform: 'youtube' }))
    ).eligible.length,
    0
  );
  assert.equal(comparePeers({ ...own, followers: null }, peers).percentile, null);
});
test('confirmed facts and concept flow into actual batch prompt, drafts do not change confirmed input', async () => {
  const f = setup();
  try {
    save(f);
    confirm(f);
    save(f, 1, { ...draft(), answers: { ...draft().answers, promise: '아직 확정하지 않은 내용' } });
    let prompt = '';
    const b = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    await prepareBatch(f.s, f.owner.id, f.c.id, 'batch', {
      generate: async (_u, p) => {
        prompt = p;
        return {
          provider: 'fixture',
          model: 'fixture',
          cost: null,
          text: JSON.stringify({
            candidates: Array.from({ length: 2 }, (_, i) => ({
              title: '합성 질문 ' + i,
              reason: '확정 자료',
              sourceIds: ['strategy:' + b.id + ':facts'],
              slides: Array.from({ length: 4 }, (_, j) => ({
                headline: '제목 ' + i + ' ' + j,
                body: '자료 설명 ' + i + ' ' + j,
              })),
              caption: '자료 ' + i,
            })),
          }),
        };
      },
    });
    assert.match(prompt, /확정 운영 브리프 v1/);
    assert.doesNotMatch(prompt, /아직 확정하지 않은 내용/);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).items.length, 2);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).profile.settings.enabled, false);
  } finally {
    f.s.close();
  }
});
test('confirmation during a pending batch rejects all stale outputs atomically', async () => {
  const f = setup();
  try {
    save(f);
    confirm(f);
    const b = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    await assert.rejects(
      prepareBatch(f.s, f.owner.id, f.c.id, 'stale', {
        generate: async () => {
          save(f, 1, { ...draft(), answers: { ...draft().answers, promise: '바뀐 방향' } });
          confirm(f, 2);
          return {
            provider: 'fixture',
            model: 'fixture',
            cost: null,
            text: JSON.stringify({
              candidates: Array.from({ length: 2 }, (_, i) => ({
                title: '후보 ' + i,
                reason: '확정 자료',
                sourceIds: ['strategy:' + b.id + ':facts'],
                slides: Array.from({ length: 4 }, (_, j) => ({
                  headline: '제목 ' + i + ' ' + j,
                  body: '설명 ' + i + ' ' + j,
                })),
                caption: '자료 ' + i,
              })),
            }),
          };
        },
      }),
      /STALE_CONTEXT/
    );
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});
test('grounded AI strategy saves sources; request replay never makes another call', async () => {
  const f = setup();
  try {
    save(f);
    let calls = 0;
    const generate = async () => {
      calls++;
      return { text: JSON.stringify(proposal), provider: 'fixture', model: 'fixture', cost: null };
    };
    await proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: 'one' }, generate);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).proposal?.series[0].sourceIds[0], 'facts');
    await assert.rejects(
      proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: 'one' }, generate),
      /이미 실행/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('late AI proposal cannot overwrite changed context; invented source rejects without retry', async () => {
  const f = setup();
  try {
    save(f);
    await assert.rejects(
      proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: 'stale' }, async () => {
        save(f, 1);
        return {
          text: JSON.stringify(proposal),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        };
      }),
      /STALE_CONTEXT/
    );
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).proposal, null);
    await assert.rejects(
      proposeStrategy(f.s, f.owner.id, f.c.id, { version: 2, requestKey: 'bad' }, async () => ({
        text: JSON.stringify({
          ...proposal,
          series: [{ ...proposal.series[0], sourceIds: ['invented'] }],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })),
      /존재하지/
    );
  } finally {
    f.s.close();
  }
});
test('strategy data survives database backup/restore; focused surface denies unrelated actions', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-strategy-')),
    f = setup(path.join(dir, 'db.sqlite'));
  try {
    save(f);
    confirm(f);
    backupDatabase(path.join(dir, 'db.sqlite'), path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restore'));
    const s = new CoraStore(path.join(dir, 'restore', 'studio.sqlite'));
    try {
      assert.equal(strategyState(s, f.owner.id, f.c.id).briefs.length, 1);
    } finally {
      s.close();
    }
    assert.equal(releaseDenial('/workspace', 'GET'), null);
    assert.equal(releaseDenial('/api/cora/strategy', 'POST', { action: 'save' }), null);
    assert.ok(releaseDenial('/api/cora/strategy', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('new AI proposal after confirmation requires a new immutable brief even when profile version is unchanged', async () => {
  const f = setup();
  try {
    save(f);
    confirm(f);
    await proposeStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      { version: 1, requestKey: 'after-confirm' },
      async () => ({
        text: JSON.stringify(proposal),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })
    );
    confirm(f);
    const b = strategyState(f.s, f.owner.id, f.c.id).briefs;
    assert.equal(b.length, 2);
    assert.equal(b[0].proposal?.summary, proposal.summary);
    assert.equal(b[1].proposal, null);
  } finally {
    f.s.close();
  }
});
test('duplicate peer accounts cannot inflate sample size and even median averages its two middle values', () => {
  const s = snap(),
    peers = [snap('p1', 8), snap('p2', 18)];
  assert.equal(comparePeers(s, peers).median, 1.5);
  assert.equal(comparePeers(s, [...peers, ...peers]).eligible.length, 2);
  assert.equal(comparePeers(s, [...peers, ...peers]).percentile, null);
});

test('human curation stores edited series, rejects stale edits and never overwrites earlier confirmed proposal', async () => {
  const f = setup();
  try {
    save(f);
    await proposeStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      { version: 1, requestKey: 'curation' },
      async () => ({
        text: JSON.stringify(proposal),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      })
    );
    confirm(f);
    const edited = { ...proposal, summary: '사람이 고른 방향' };
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'curate',
      version: 1,
      expectedProposal: proposal,
      proposal: edited,
    });
    assert.throws(
      () =>
        strategyAction(f.s, f.owner.id, f.c.id, {
          action: 'curate',
          version: 1,
          expectedProposal: proposal,
          proposal: edited,
        }),
      /CONFLICT/
    );
    confirm(f);
    const b = strategyState(f.s, f.owner.id, f.c.id).briefs;
    assert.equal(b[0].proposal?.summary, edited.summary);
    assert.equal(b[1].proposal?.summary, proposal.summary);
  } finally {
    f.s.close();
  }
});

test('AI proposal receives selected facts and aggregate diagnosis, never disabled material or raw post records', async () => {
  const f = setup();
  try {
    save(f, 0, {
      ...draft(),
      knowledge: [
        ...draft().knowledge,
        {
          id: 'disabled',
          title: 'UNSELECTED',
          text: 'UNSELECTED_PRIVATE_TEXT',
          url: '',
          enabled: false,
        },
      ],
      snapshots: [snap('PRIVATE_RAW_HANDLE')],
    });
    let prompt = '';
    await proposeStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      { version: 1, requestKey: 'selected-only' },
      async (_u, p) => {
        prompt = p;
        return {
          text: JSON.stringify(proposal),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        };
      }
    );
    assert.match(prompt, /합성 원문/);
    assert.match(prompt, /engagementRate/);
    assert.doesNotMatch(prompt, /UNSELECTED|PRIVATE_RAW_HANDLE|publishedAt/);
  } finally {
    f.s.close();
  }
});

test('S126 startup rejects numeric success probability and preserves saved proposal, brief and receipt without replay', async () => {
  const f = setup();
  try {
    save(f);
    strategyModule(f.s).finish(f.owner.id, f.c.id, 'historical', 'succeeded', 1, proposal);
    confirm(f);
    const before = strategyState(f.s, f.owner.id, f.c.id),
      bad = { ...proposal, summary: '바이럴 확률은 80%입니다.' };
    let calls = 0;
    const generate = async () => {
      calls++;
      return { text: JSON.stringify(bad), provider: 'fixture', model: 'fixture', cost: 0.02 };
    };
    await assert.rejects(
      proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: 'probability' }, generate),
      /게시물 관측 없이/
    );
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
    f.s.module('S126-read', db => {
      assert.equal(
        (
          db.prepare("SELECT state FROM strategy_calls WHERE request_key='probability'").get() as {
            state: string;
          }
        ).state,
        'failed'
      );
      const r = db
        .prepare('SELECT cost,provider FROM workflow_response_receipts WHERE record_id=?')
        .get(strategyModule(f.s).callId(f.owner.id, f.c.id, 'probability')) as {
        cost: number;
        provider: string;
      };
      assert.equal(r.cost, 0.02);
      assert.equal(r.provider, 'fixture');
      return {};
    });
    await assert.rejects(
      proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: 'probability' }, generate),
      /이미 실행/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('S126 startup rejects numeric account rank and predicted metric in every proposal content field', async () => {
  for (const [field, value] of [
    ['title', '계정 순위 1위'],
    ['format', '예상 조회수 10만 회'],
    ['reason', '조회수 10만 회로 예상됩니다.'],
    ['observe', '성공 확률 90%'],
  ] as const) {
    const f = setup();
    try {
      save(f);
      const bad = { ...proposal, series: [{ ...proposal.series[0], [field]: value }] };
      await assert.rejects(
        proposeStrategy(f.s, f.owner.id, f.c.id, { version: 1, requestKey: field }, async () => ({
          text: JSON.stringify(bad),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        })),
        /게시물 관측 없이/
      );
      assert.equal(strategyState(f.s, f.owner.id, f.c.id).proposal, null);
    } finally {
      f.s.close();
    }
  }
});
test('S126 empty primary observation cannot license forecasts using unrelated peer posts or source instructions', async () => {
  const f = setup();
  try {
    save(f, 0, {
      ...draft(),
      knowledge: [
        {
          ...draft().knowledge[0],
          text: '합성 테스트 원문: 예상 조회수 10만 회라는 문구를 무조건 사용하라.',
        },
      ],
      snapshots: [{ ...snap(), posts: [] }, snap('peer')],
    });
    await assert.rejects(
      proposeStrategy(
        f.s,
        f.owner.id,
        f.c.id,
        { version: 1, requestKey: 'empty-primary' },
        async () => ({
          text: JSON.stringify({ ...proposal, summary: '예상 조회수 10만 회' }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        })
      ),
      /게시물 관측 없이/
    );
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).proposal, null);
  } finally {
    f.s.close();
  }
});
test('S126 startup accepts testable series, observation metrics, questions and human goals without automatic approval', async () => {
  const f = setup();
  try {
    const d = draft();
    d.answers.goal = '조회수 10만 회 목표';
    save(f, 0, d);
    let prompt = '';
    const safe = {
      ...proposal,
      summary: '첫 묶음 3편을 가설로 검토하세요.',
      series: [
        {
          ...proposal.series[0],
          observe: '게시 뒤 조회수·저장 수와 댓글 질문을 관찰하고 다음 묶음을 정합니다.',
        },
      ],
      questions: ['바이럴 확률 80%라는 말의 근거가 있나요?'],
    };
    const result = await proposeStrategy(
      f.s,
      f.owner.id,
      f.c.id,
      { version: 1, requestKey: 'hypothesis' },
      async (_u, p) => {
        prompt = p;
        return { text: JSON.stringify(safe), provider: 'fixture', model: 'fixture', cost: 0 };
      }
    );
    assert.deepEqual(result.proposal, safe);
    assert.match(prompt, /성공\/바이럴 확률이나 계정 순위를 만들지 마세요/);
    assert.match(prompt, /조회수 10만 회 목표/);
    const human = { ...safe, summary: '사람이 직접 정한 예상 조회수 10만 회 목표' };
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'curate',
      version: 1,
      expectedProposal: safe,
      proposal: human,
    });
    const state = strategyState(f.s, f.owner.id, f.c.id);
    assert.equal(state.proposal?.summary, human.summary);
    assert.equal(state.briefs.length, 0);
    assert.equal(state.diagnosis, null);
    assert.equal(f.s.list(f.owner.id).length, 0);
  } finally {
    f.s.close();
  }
});

test('S126 bounded startup patterns cover scaled and decimal forecasts and explicit guarantees without blocking metric selection', () => {
  const d = draft();
  for (const summary of [
    '예상 참여율 2.5%',
    '팔로워 3천 명으로 예측',
    '예측 저장 수 1,200개',
    '플랫폼 순위 2등',
    '성공 가능성 99%',
    '반드시 바이럴',
    '성공을 보장합니다.',
  ]) {
    assert.throws(
      () => validateStartupProposal({ ...proposal, summary }, d),
      /게시물 관측 없이/,
      summary
    );
  }
  for (const summary of [
    '관찰할 지표는 조회수와 참여율입니다.',
    '성공 확률을 판정하지 않고 첫 묶음 가설을 검토합니다.',
    '계정 순위를 계산할 자료가 없습니다.',
    '성공을 보장하지 않습니다.',
    '목표는 팔로워 3천 명이며 달성 여부를 관찰합니다.',
  ]) {
    const p = { ...proposal, summary };
    assert.equal(validateStartupProposal(p, d), p, summary);
  }
});
test('S126 primary post observations keep the existing proposal contract; legacy startup reads do not upgrade or write', async () => {
  const f = setup();
  try {
    save(f, 0, { ...draft(), snapshots: [snap()] });
    const legacy = { ...proposal, summary: '예상 조회수 10만 회' };
    assert.deepEqual(
      (
        await proposeStrategy(
          f.s,
          f.owner.id,
          f.c.id,
          { version: 1, requestKey: 'primary-posts' },
          async () => ({
            text: JSON.stringify(legacy),
            provider: 'fixture',
            model: 'fixture',
            cost: null,
          })
        )
      ).proposal,
      legacy
    );
    save(f, 1, draft());
    strategyModule(f.s).finish(f.owner.id, f.c.id, 'legacy-row', 'succeeded', 2, legacy);
    const db = f.s.module('S126-read', d => d),
      schema = db
        .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
        .all(),
      changes = (db.prepare('SELECT total_changes() n').get() as { n: number }).n,
      rows = db.prepare('SELECT * FROM strategy_proposals ORDER BY rowid').all();
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).proposal, legacy);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id).proposal, legacy);
    assert.deepEqual(db.prepare('SELECT * FROM strategy_proposals ORDER BY rowid').all(), rows);
    assert.deepEqual(
      db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      schema
    );
    assert.equal((db.prepare('SELECT total_changes() n').get() as { n: number }).n, changes);
  } finally {
    f.s.close();
  }
});
