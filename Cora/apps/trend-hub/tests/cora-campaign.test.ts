import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { AccountService } from '../lib/cora/account';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import {
  campaignAction,
  campaignState,
  campaignExport,
  proposeCampaign,
} from '../lib/cora/campaign';
import {
  planSeed,
  validateProposedContentPlan,
  validateContentPlan,
} from '../lib/cora/campaign-model';
import { preparationState, prepareBatch } from '../lib/cora/preparation-service';
import { backupDatabase, restoreDatabase } from '../lib/cora/database-backup';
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
function generator(f: ReturnType<typeof fixture>, callback?: (prompt: string) => void) {
  return async (_owner: string, prompt: string) => {
    callback?.(prompt);
    return {
      provider: 'contract-fixture',
      model: 'fixture',
      cost: null,
      text: JSON.stringify({
        candidates: [
          {
            title: '사실을 구분하는 기준',
            reason: '선택한 독자 질문',
            sourceIds: ['strategy:' + f.brief.id + ':fact'],
            slides: Array.from({ length: 3 }, (_, i) => ({
              headline: '기준 ' + i,
              body: '확인된 자료의 설명 ' + i,
            })),
            caption: '출처를 확인해 주세요.',
          },
        ],
      }),
    };
  };
}
test('plan changes have CAS and immutable choice history; idempotent create never duplicates', () => {
  const f = fixture();
  try {
    const selected = f.select();
    const exported = f.s.module('account', db => new AccountService(db)).export(f.owner.id);
    assert.equal(exported.tables.campaign_plan_history.length, 2);
    assert.equal(selected.version, 2);
    assert.equal(
      campaignState(f.s, f.owner.id, f.c.id, f.created.id).history[1].stage,
      'candidate'
    );
    assert.throws(() => f.select(), /CONFLICT/);
    const replay = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'create',
      requestKey: 'create',
      briefId: f.brief.id,
      plan: f.plan,
    });
    assert.equal(replay.reused, true);
    assert.equal(replay.entry?.stage, 'selected');
    assert.throws(
      () =>
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'create',
          requestKey: 'create',
          briefId: f.brief.id,
          plan: { ...f.plan, title: '다른 주제' },
        }),
      /CONFLICT/
    );
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 1);
  } finally {
    f.s.close();
  }
});
test('foreign or revoked clients denied; shared editor reads but cannot authorize direction', () => {
  const f = fixture();
  try {
    assert.throws(() => campaignState(f.s, f.other.id, f.c.id), /NOT_FOUND/);
    const m = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.equal(campaignState(f.s, f.editor.id, f.c.id).entries.length, 1);
    assert.throws(() => campaignAction(f.s, f.editor.id, f.c.id, { action: 'create' }), /소유자/);
    f.s.team.remove(f.owner.id, m.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => campaignState(f.s, f.editor.id, f.c.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('selection requires question, outline, judgment and scoped factual references', () => {
  const f = fixture();
  try {
    for (const patch of [{ readerQuestion: '' }, { outline: '' }, { sourceIds: ['foreign'] }])
      assert.throws(() =>
        campaignAction(f.s, f.owner.id, f.c.id, {
          action: 'update',
          id: f.created.id,
          version: 1,
          stage: 'selected',
          decision: '근거 있음',
          plan: { ...f.plan, ...patch },
        })
      );
    assert.throws(() =>
      campaignAction(f.s, f.owner.id, f.c.id, {
        action: 'update',
        id: f.created.id,
        version: 1,
        stage: 'held',
        decision: '',
        plan: f.plan,
      })
    );
    assert.equal(campaignState(f.s, f.owner.id, f.c.id, f.created.id).history.length, 1);
  } finally {
    f.s.close();
  }
});
test('selected request controls count, slides and factual scope without changing recurring settings', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    let calls = 0,
      prompt = '';
    const before = preparationState(f.s, f.owner.id, f.c.id).profile;
    const deps = {
      generate: generator(f, p => {
        calls++;
        prompt = p;
      }),
    };
    const out = await prepareBatch(f.s, f.owner.id, f.c.id, 'manual-selected', deps, false, {
      id: selected.id,
      version: selected.version,
    });
    assert.match(prompt, /게시물 1개, 각각 카드 3장/);
    assert.match(prompt, /사람이 선택한 기획/);
    assert.match(prompt, /1\. 질문 2\. 확인된 사실/);
    assert.doesNotMatch(prompt, /UNSELECTED/);
    const state = preparationState(f.s, f.owner.id, f.c.id);
    assert.equal(state.items.length, 1);
    assert.equal(state.items[0].project?.slides.length, 3);
    assert.deepEqual(state.profile, before);
    assert.equal(state.profile.settings.enabled, false);
    assert.equal(out.run?.data.campaignVersion, 2);
    assert.equal(out.run?.data.campaignId, selected.id);
    await prepareBatch(f.s, f.owner.id, f.c.id, 'manual-selected', deps, false, {
      id: selected.id,
      version: selected.version,
    });
    assert.equal(calls, 1);
    await assert.rejects(
      prepareBatch(f.s, f.owner.id, f.c.id, 'manual-selected', deps),
      /CONFLICT/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('editing selected plan during generation rejects whole late batch and records failure', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    await assert.rejects(
      prepareBatch(
        f.s,
        f.owner.id,
        f.c.id,
        'changed',
        {
          generate: generator(f, () => {
            campaignAction(f.s, f.owner.id, f.c.id, {
              action: 'update',
              id: selected.id,
              version: 2,
              plan: { ...f.plan, title: '수정된 질문' },
              stage: 'held',
              decision: '추가 자료 확인',
            });
          }),
        },
        false,
        { id: selected.id, version: 2 }
      ),
      /STALE_CONTEXT/
    );
    const state = preparationState(f.s, f.owner.id, f.c.id);
    assert.equal(state.items.length, 0);
    assert.equal(f.s.list(f.owner.id).length, 0);
    assert.equal(state.runs[0].state, 'failed');
  } finally {
    f.s.close();
  }
});
test('old direction and video plans do not cause paid calls, ordinary sources or automatic activation', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    let calls = 0;
    const deps = { generate: generator(f, () => calls++) };
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: selected.id,
      version: 2,
      plan: { ...f.plan, format: 'short_video' },
      stage: 'selected',
      decision: '영상으로 전달',
    });
    await assert.rejects(
      prepareBatch(f.s, f.owner.id, f.c.id, 'video', deps, false, { id: selected.id, version: 3 }),
      /영상 기획/
    );
    assert.equal(calls, 0);
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 방향' } },
    });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'confirm',
      version: 2,
      brandVersion: f.c.version,
    });
    await assert.rejects(
      prepareBatch(f.s, f.owner.id, f.c.id, 'stale', deps, false, { id: selected.id, version: 3 }),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 0);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('unsupported request versions and selections fail before any provider call', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const deps = { generate: generator(f, () => calls++) };
    await assert.rejects(
      prepareBatch(f.s, f.owner.id, f.c.id, 'not-selected', deps, false, {
        id: f.created.id,
        version: 1,
      }),
      /먼저/
    );
    for (const bad of [null, false, {}, { id: f.created.id, version: 0 }])
      await assert.rejects(prepareBatch(f.s, f.owner.id, f.c.id, 'bad', deps, false, bad as never));
    assert.equal(calls, 0);
  } finally {
    f.s.close();
  }
});
test('plan history and production snapshot survive whole database backup/restore', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-campaign-')),
    file = path.join(dir, 'db.sqlite'),
    f = fixture(file);
  try {
    const selected = f.select();
    await prepareBatch(f.s, f.owner.id, f.c.id, 'backup', { generate: generator(f) }, false, {
      id: selected.id,
      version: 2,
    });
    backupDatabase(file, path.join(dir, 'backup'));
    restoreDatabase(path.join(dir, 'backup'), path.join(dir, 'restored'));
    const restored = new CoraStore(path.join(dir, 'restored', 'studio.sqlite'));
    try {
      assert.equal(campaignState(restored, f.owner.id, f.c.id, selected.id).history.length, 2);
      assert.equal(preparationState(restored, f.owner.id, f.c.id).runs[0].data.campaignVersion, 2);
    } finally {
      restored.close();
    }
    assert.equal(releaseDenial('/api/cora/campaign', 'POST', { action: 'create' }), null);
    assert.ok(releaseDenial('/api/cora/campaign', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('AI proposals save complete candidates with real selected references; replay consumes no new call', async () => {
  const f = fixture();
  try {
    let calls = 0,
      prompt = '';
    const input = { requestKey: 'ideas', briefId: f.brief.id, count: 2, sourceIds: ['fact'] };
    const generate = async (_u: string, p: string) => {
      calls++;
      prompt = p;
      return {
        text: JSON.stringify({
          plans: [
            { ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] },
            {
              ...f.plan,
              outlineSteps: ['첫 질문', '다른 사실', '실행 기준'],
              title: '해석임을 어떻게 표시하나?',
              readerQuestion: '내 판단을 독자에게 어떻게 알릴까?',
            },
          ],
        }),
        provider: 'fixture',
        model: 'fixture',
        cost: null,
      };
    };
    const out = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.ok('entries' in out);
    assert.equal(out.entries.length, 2);
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 3);
    assert.doesNotMatch(prompt, /UNSELECTED/);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).items.length, 0);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).calls, 1);
    const replay = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.equal(replay.reused, true);
    assert.equal(calls, 1);
    await assert.rejects(
      proposeCampaign(f.s, f.owner.id, f.c.id, { ...input, count: 1 }, generate),
      /CONFLICT/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('invalid AI proposal leaves all existing candidates intact and never retries failed key', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const input = { requestKey: 'invalid', briefId: f.brief.id, count: 2, sourceIds: ['fact'] },
      generate = async () => {
        calls++;
        return {
          text: JSON.stringify({
            plans: [
              { ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] },
              {
                ...f.plan,
                outlineSteps: ['첫 질문', '다른 사실', '실행 기준'],
                title: '다른 질문',
                sourceIds: ['unused'],
              },
            ],
          }),
          provider: 'fixture',
          model: 'fixture',
          cost: null,
        };
      };
    await assert.rejects(proposeCampaign(f.s, f.owner.id, f.c.id, input, generate), /사실 자료/);
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 1);
    const prior = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.equal(prior.run?.state, 'failed');
    assert.equal(calls, 1);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).calls, 1);
  } finally {
    f.s.close();
  }
});
test('AI direction/brand changes and malformed JSON cannot commit partial candidates', async () => {
  for (const mode of ['stale', 'brand', 'json'] as const) {
    const f = fixture();
    try {
      await assert.rejects(
        proposeCampaign(
          f.s,
          f.owner.id,
          f.c.id,
          { requestKey: mode, briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
          async () => {
            if (mode === 'stale') {
              strategyAction(f.s, f.owner.id, f.c.id, {
                action: 'save',
                version: 1,
                draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 방향' } },
              });
              strategyAction(f.s, f.owner.id, f.c.id, {
                action: 'confirm',
                version: 2,
                brandVersion: f.c.version,
              });
            }
            if (mode === 'brand')
              f.s.clients.save(
                f.owner.id,
                {
                  name: '합성 자료실 변경',
                  audience: '콘텐츠 운영자',
                  goal: '자료 확인',
                  voice: '간결',
                  visualRules: '여백',
                  pillars: '실험',
                  avoid: '성장 보장',
                  accent: '#205b4a',
                },
                f.c.id,
                f.c.version
              );
            return {
              text:
                mode === 'json'
                  ? 'unfinished'
                  : JSON.stringify({
                      plans: [
                        { ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] },
                      ],
                    }),
              provider: 'fixture',
              model: 'fixture',
              cost: null,
            };
          }
        )
      );
      {
        assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 1);
        assert.equal(preparationState(f.s, f.owner.id, f.c.id).runs[0].state, 'failed');
      }
    } finally {
      f.s.close();
    }
  }
});
test('proposal limits and wrong sources/owners are rejected before provider or run reservation', async () => {
  const f = fixture();
  try {
    let calls = 0;
    const generate = async () => {
      calls++;
      return { text: '{}', provider: 'fixture', model: 'fixture', cost: null };
    };
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        { requestKey: 'foreign-source', briefId: f.brief.id, count: 1, sourceIds: ['foreign'] },
        generate
      )
    );
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.other.id,
        f.c.id,
        { requestKey: 'foreign-owner', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
        generate
      )
    );
    const prep = preparationState(f.s, f.owner.id, f.c.id);
    assert.equal(prep.runs.length, 0);
    const input = { requestKey: 'failure1', briefId: f.brief.id, count: 1, sourceIds: ['fact'] };
    for (let i = 0; i < 3; i++)
      await assert.rejects(
        proposeCampaign(f.s, f.owner.id, f.c.id, { ...input, requestKey: 'failure' + i }, generate)
      );
    assert.equal(calls, 3);
    await assert.rejects(
      proposeCampaign(f.s, f.owner.id, f.c.id, { ...input, requestKey: 'limited' }, generate),
      /CALL_LIMIT/
    );
    assert.equal(calls, 3);
  } finally {
    f.s.close();
  }
});

test('versioned plan view returns immutable past request, not the latest edited plan', () => {
  const f = fixture();
  try {
    const selected = f.select();
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: selected.id,
      version: 2,
      plan: { ...f.plan, title: '새 제목' },
      stage: 'held',
      decision: '자료 추가',
    });
    const past = campaignState(f.s, f.owner.id, f.c.id, selected.id, 2);
    assert.equal(past.view?.plan.title, f.plan.title);
    assert.equal(past.view?.stage, 'selected');
    assert.equal(past.entries[0].version, 3);
    assert.throws(() => campaignState(f.s, f.other.id, f.c.id, selected.id, 2), /NOT_FOUND/);
    assert.throws(() => campaignState(f.s, f.owner.id, f.c.id, selected.id, 9), /NOT_FOUND/);
    assert.throws(() => campaignState(f.s, f.owner.id, f.c.id, selected.id, 0), /버전/);
  } finally {
    f.s.close();
  }
});
test('production export preserves exact historical version and only its selected facts', () => {
  const f = fixture();
  try {
    const selected = f.select();
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: selected.id,
      version: 2,
      plan: { ...f.plan, title: '수정 제목' },
      stage: 'excluded',
      decision: '현재 사용하지 않는다',
    });
    const v = campaignExport(f.s, f.owner.id, f.c.id, selected.id, 2);
    assert.equal(v.format, 'cora-production-request-v1');
    assert.equal(v.request.version, 2);
    assert.equal(v.request.stage, 'selected');
    assert.equal(v.request.plan.title, f.plan.title);
    assert.deepEqual(
      v.brief.knowledge.map(k => k.id),
      ['fact']
    );
    assert.equal(v.brief.snapshot, null);
    assert.doesNotMatch(JSON.stringify(v), /UNSELECTED_SECRET_SOURCE/);
    assert.throws(() => campaignExport(f.s, f.other.id, f.c.id, selected.id, 2), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('only explicitly selected feedback is scoped, snapshotted and replayed without a new call', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    const second = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'create',
      requestKey: 'secret',
      briefId: f.brief.id,
      plan: { ...f.plan, title: 'UNSELECTED_FEEDBACK' },
    }).entry;
    campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: second.id,
      version: 1,
      plan: second.plan,
      stage: 'excluded',
      decision: 'UNSELECTED_FEEDBACK_REASON',
    });
    const profileBefore = preparationState(f.s, f.owner.id, f.c.id).profile;
    let calls = 0,
      prompt = '';
    const input = {
      requestKey: 'reviewed',
      briefId: f.brief.id,
      count: 1,
      sourceIds: ['fact'],
      feedback: [{ id: selected.id, version: 2 }],
    };
    const generate = async (_o: string, p: string) => {
      calls++;
      prompt = p;
      return {
        provider: 'fixture',
        model: 'fixture',
        cost: null,
        text: JSON.stringify({
          plans: [
            {
              ...f.plan,
              outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'],
              title: '새로운 적용 질문',
            },
          ],
        }),
      };
    };
    const out = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.match(prompt, /reviewed-editorial-feedback/);
    assert.match(prompt, /원문에 근거해서 독자 질문/);
    assert.doesNotMatch(prompt, /UNSELECTED_FEEDBACK/);
    assert.doesNotMatch(prompt, /UNSELECTED_SECRET_SOURCE/);
    assert.deepEqual(out.run?.data.feedbackRefs, input.feedback);
    assert.equal((out.run?.data.editorialFeedback as { title: string }[])[0].title, f.plan.title);
    assert.deepEqual(preparationState(f.s, f.owner.id, f.c.id).profile, profileBefore);
    const replay = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.equal(replay.reused, true);
    assert.equal(calls, 1);
    await assert.rejects(
      proposeCampaign(f.s, f.owner.id, f.c.id, { ...input, feedback: [] }, generate),
      /CONFLICT/
    );
    assert.equal(calls, 1);
  } finally {
    f.s.close();
  }
});
test('feedback opt-in omitted keeps original proposal behavior and sends no decision text', async () => {
  const f = fixture();
  try {
    f.select();
    let prompt = '';
    await proposeCampaign(
      f.s,
      f.owner.id,
      f.c.id,
      { requestKey: 'no-feedback', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
      async (_o, p) => {
        prompt = p;
        return {
          provider: 'fixture',
          model: 'fixture',
          cost: null,
          text: JSON.stringify({
            plans: [{ ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] }],
          }),
        };
      }
    );
    assert.match(prompt, /<reviewed-editorial-feedback>\[\]<\/reviewed-editorial-feedback>/);
    assert.doesNotMatch(prompt, /원문에 근거해서 독자 질문에 답할 수 있다/);
  } finally {
    f.s.close();
  }
});
test('invalid, duplicate, foreign, undecided and stale feedback fail before reserving a call', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    let calls = 0;
    const gen = async () => {
      calls++;
      return { provider: 'fixture', model: 'fixture', cost: null, text: '{}' };
    };
    const base = { briefId: f.brief.id, count: 1, sourceIds: ['fact'] };
    for (const [i, feedback] of [
      null,
      {},
      [false],
      [{ id: 'foreign', version: 1 }],
      [{ id: selected.id, version: 1 }],
      [
        { id: selected.id, version: 2 },
        { id: selected.id, version: 2 },
      ],
      Array.from({ length: 6 }, (_, i) => ({ id: 'id' + i, version: 1 })),
    ].entries())
      await assert.rejects(
        proposeCampaign(
          f.s,
          f.owner.id,
          f.c.id,
          { ...base, requestKey: 'bad-feedback' + i, feedback },
          gen
        )
      );
    const v = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'create',
      requestKey: 'undecided',
      briefId: f.brief.id,
      plan: { ...f.plan, title: '미결정' },
    }).entry;
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        { ...base, requestKey: 'undecided', feedback: [{ id: v.id, version: 1 }] },
        gen
      ),
      /이유/
    );
    assert.equal(calls, 0);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).runs.length, 0);
  } finally {
    f.s.close();
  }
});
test('feedback edited while provider runs rejects new candidates atomically with audit snapshot', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        {
          requestKey: 'feedback-changed',
          briefId: f.brief.id,
          count: 1,
          sourceIds: ['fact'],
          feedback: [{ id: selected.id, version: 2 }],
        },
        async () => {
          campaignAction(f.s, f.owner.id, f.c.id, {
            action: 'update',
            id: selected.id,
            version: 2,
            plan: f.plan,
            stage: 'excluded',
            decision: '선택 이유를 바꾸었다',
          });
          return {
            provider: 'fixture',
            model: 'fixture',
            cost: null,
            text: JSON.stringify({
              plans: [{ ...f.plan, outlineSteps: ['독자 질문', '확인된 사실', '다음 행동'] }],
            }),
          };
        }
      ),
      /CONFLICT/
    );
    assert.equal(campaignState(f.s, f.owner.id, f.c.id).entries.length, 1);
    const run = preparationState(f.s, f.owner.id, f.c.id).runs[0];
    assert.equal(run.state, 'failed');
    assert.equal((run.data.editorialFeedback as { stage: string }[])[0].stage, 'selected');
  } finally {
    f.s.close();
  }
});
test('previous brief feedback is never copied into a new confirmed direction', async () => {
  const f = fixture();
  try {
    const selected = f.select();
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, answers: { ...f.draft.answers, promise: '새 방향' } },
    });
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'confirm',
      version: 2,
      brandVersion: f.c.version,
    });
    const brief = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    let calls = 0;
    await assert.rejects(
      proposeCampaign(
        f.s,
        f.owner.id,
        f.c.id,
        {
          requestKey: 'old-feedback',
          briefId: brief.id,
          count: 1,
          sourceIds: ['fact'],
          feedback: [{ id: selected.id, version: 2 }],
        },
        async () => {
          calls++;
          return { provider: 'fixture', model: 'fixture', cost: null, text: '{}' };
        }
      ),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 0);
  } finally {
    f.s.close();
  }
});

// S33: a declared four-card proposal must contain exactly four usable card steps.
test('proposed carousel uses one numbered step per card and preserves the manual plan contract', () => {
  const f = fixture();
  try {
    const raw = {
      ...f.plan,
      slideCount: 4,
      outline: 'ignored old free text',
      outlineSteps: ['  첫 질문  ', '확인된 사실', '적용할 기준', '다음 행동'],
    };
    const plan = validateProposedContentPlan(raw, f.brief);
    assert.equal(plan.outline, '1장: 첫 질문\n2장: 확인된 사실\n3장: 적용할 기준\n4장: 다음 행동');
    assert.equal(plan.slideCount, 4);
    assert.equal('outlineSteps' in plan, false);
    assert.equal(validateContentPlan(f.plan, f.brief).outline, f.plan.outline);
  } finally {
    f.s.close();
  }
});
test('proposed short video numbers scenes while retaining the separate editor handoff', () => {
  const f = fixture();
  try {
    const plan = validateProposedContentPlan(
      {
        ...f.plan,
        format: 'short_video',
        outlineSteps: ['첫 장면 질문', '중간 근거', '마지막 행동'],
      },
      f.brief
    );
    assert.equal(plan.format, 'short_video');
    assert.equal(plan.outline, '장면 1: 첫 장면 질문\n장면 2: 중간 근거\n장면 3: 마지막 행동');
  } finally {
    f.s.close();
  }
});
test('proposed card count rejects missing, extra or legacy free text without inventing steps', () => {
  const f = fixture();
  try {
    for (const steps of [
      undefined,
      null,
      '질문, 근거',
      [],
      ['질문', '근거'],
      ['질문', '근거', '기준', '결론', '행동'],
    ])
      assert.throws(
        () =>
          validateProposedContentPlan({ ...f.plan, slideCount: 4, outlineSteps: steps }, f.brief),
        /AI_OUTPUT_FORMAT/
      );
  } finally {
    f.s.close();
  }
});
test('empty, multiline, repeated and oversized proposal steps are rejected', () => {
  const f = fixture();
  try {
    for (const steps of [
      ['질문', ' ', '행동'],
      ['질문', null, '행동'],
      ['질문', '근거\n4장 추가', '행동'],
      ['같 은 질문', '같은질문', '행동'],
      ['a', 'A', '행동'],
      ['질문', 'x'.repeat(601), '행동'],
    ])
      assert.throws(
        () => validateProposedContentPlan({ ...f.plan, outlineSteps: steps }, f.brief),
        /AI_OUTPUT_FORMAT/
      );
    const steps = Array.from({ length: 8 }, (_, i) => String(i) + 'x'.repeat(390));
    assert.throws(
      () => validateProposedContentPlan({ ...f.plan, slideCount: 8, outlineSteps: steps }, f.brief),
      /AI_OUTPUT_FORMAT/
    );
  } finally {
    f.s.close();
  }
});
test('count mismatch rejects the entire proposal batch, keeps prior selection/receipt and never retries', async () => {
  const f = fixture();
  try {
    f.select();
    const before = campaignState(f.s, f.owner.id, f.c.id).entries;
    let calls = 0;
    const input = {
      requestKey: 'mismatched-cards',
      briefId: f.brief.id,
      count: 2,
      sourceIds: ['fact'],
    };
    const generate = async () => {
      calls++;
      return {
        provider: 'fixture',
        model: 'fixture',
        cost: 0,
        text: JSON.stringify({
          plans: [
            { ...f.plan, outlineSteps: ['질문', '근거', '행동'] },
            {
              ...f.plan,
              title: '카드 불일치',
              slideCount: 4,
              outlineSteps: ['첫 장', '근거', '사례', '결론', '추가 장'],
            },
          ],
        }),
      };
    };
    await assert.rejects(
      proposeCampaign(f.s, f.owner.id, f.c.id, input, generate),
      /AI_OUTPUT_FORMAT/
    );
    assert.deepEqual(campaignState(f.s, f.owner.id, f.c.id).entries, before);
    const run = preparationState(f.s, f.owner.id, f.c.id).runs[0];
    assert.equal(run.state, 'failed');
    assert.equal(run.error, 'AI_OUTPUT_FORMAT');
    assert.equal(run.data.cost, 0);
    assert.equal(run.data.model, 'fixture');
    const replay = await proposeCampaign(f.s, f.owner.id, f.c.id, input, generate);
    assert.equal(replay.reused, true);
    assert.equal(calls, 1);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).items.length, 0);
  } finally {
    f.s.close();
  }
});
test('valid proposal saves canonical steps in history and passes the selected plan into card production', async () => {
  const f = fixture();
  try {
    const out = await proposeCampaign(
      f.s,
      f.owner.id,
      f.c.id,
      { requestKey: 'structured', briefId: f.brief.id, count: 1, sourceIds: ['fact'] },
      async (_o, p) => {
        assert.match(p, /outlineSteps/);
        return {
          provider: 'fixture',
          model: 'fixture',
          cost: null,
          text: JSON.stringify({
            plans: [{ ...f.plan, outlineSteps: ['何が事実か', '原文を確認', '次の行動'] }],
          }),
        };
      }
    );
    assert.ok('entries' in out);
    const entry = out.entries[0];
    assert.equal(entry.plan.outline, '1장: 何が事実か\n2장: 原文を確認\n3장: 次の行動');
    assert.equal(
      campaignState(f.s, f.owner.id, f.c.id, entry.id).history[0].plan.outline,
      entry.plan.outline
    );
    const selected = campaignAction(f.s, f.owner.id, f.c.id, {
      action: 'update',
      id: entry.id,
      version: 1,
      plan: entry.plan,
      stage: 'selected',
      decision: '출처 기반 질문 확인',
    }).entry;
    let prompt = '';
    await prepareBatch(
      f.s,
      f.owner.id,
      f.c.id,
      'structured-cards',
      { generate: generator(f, p => (prompt = p)) },
      false,
      { id: selected.id, version: 2 }
    );
    assert.match(prompt, /3장: 次の行動/);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).items[0].project?.slides.length, 3);
  } finally {
    f.s.close();
  }
});
