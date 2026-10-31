import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CoraStore } from '../lib/cora/store';
import {
  blankAnswers,
  emptyStrategy,
  validateStrategy,
  type StrategyDraft,
  type StrategyBrief,
} from '../lib/cora/strategy-model';
import {
  strategyAction,
  strategyState,
  strategyContext,
  proposeStrategy,
} from '../lib/cora/strategy';
import { converseStrategy, strategyChatAction } from '../lib/cora/strategy-chat';
import { changedAnswers } from '../lib/cora/strategy-chat-model';
import { validateStrategyRecovery } from '../lib/cora/strategy-recovery-model';
import { strategyRecovery } from '../lib/cora/strategy-recovery';
import { strategyExport } from '../lib/cora/strategy-report';
import { campaignAction, proposeCampaign } from '../lib/cora/campaign';
import { prepareBatch } from '../lib/cora/preparation-service';
import { AdCreativeStore } from '../lib/cora/ad-creative';
import { planSeed } from '../lib/cora/campaign-model';
import { productionRequestAction, productionRequestState } from '../lib/cora/production-requests';
import { prepareAdStrategyBinding } from '../lib/cora/ad-strategy-binding';
import { adBriefSnapshot, requestAdBrief, requestBriefAd } from '../lib/cora/ad-brief-request';
const channels = (x: unknown) => (x as { channels?: string[] }).channels;
const draft = (extra = {}) => ({
  ...emptyStrategy(),
  answers: {
    ...blankAnswers,
    audience: '자료를 읽는 담당자',
    promise: '확인된 원문 설명',
    goal: '자료 이해',
    kpi: '댓글 질문',
    capacity: '원문으로 카드 제작',
    boundaries: '추측하지 않음',
  },
  knowledge: [
    {
      id: 'fact',
      title: '확인된 사실',
      text: '합성 자료실은 자료를 확인하는 온라인 워크숍을 운영합니다.',
      url: '',
      enabled: true,
    },
  ],
  ...extra,
});
function fixture(file = ':memory:') {
  const s = new CoraStore(file),
    u = s.signup('channels@synthetic.test', 'synthetic-password'),
    other = s.signup('other-channels@synthetic.test', 'synthetic-password'),
    c = s.clients.save(u.id, {
      name: '합성 자료실',
      audience: '담당자',
      goal: '자료 이해',
      voice: '차분',
      visualRules: '여백',
      pillars: '자료',
      avoid: '과장',
      accent: '#205b4a',
    });
  return { s, u, other, c };
}
const save = (f: ReturnType<typeof fixture>, version: number, value: unknown) =>
  strategyAction(f.s, f.u.id, f.c.id, { action: 'save', version, draft: value });
const confirm = (f: ReturnType<typeof fixture>, version: number) =>
  strategyAction(f.s, f.u.id, f.c.id, { action: 'confirm', version, brandVersion: f.c.version })
    .brief!;
function db(s: CoraStore) {
  return s.module('channel-test-db', d => d);
}
const proposal = {
  summary: '자료를 설명하는 운영 방향',
  series: [
    {
      title: '원문을 어떻게 확인할까?',
      format: '카드',
      reason: '원문 설명',
      sourceIds: ['fact'],
      observe: '댓글 질문',
    },
  ],
  questions: [],
};
const receipt = (value: unknown) => ({
  text: JSON.stringify(value),
  provider: 'fixture',
  model: 'fixture',
  cost: null,
});
test('explicit multiple channels validate and copy independently; absent and empty stay distinct without snapshot inference', () => {
  const input = draft({ channels: ['youtube', 'instagram'] });
  const out = validateStrategy(input);
  assert.deepEqual(channels(out), ['youtube', 'instagram']);
  assert.notEqual(channels(out), input.channels);
  assert.deepEqual(input.channels, ['youtube', 'instagram']);
  assert.deepEqual(channels(validateStrategy(draft({ channels: [] }))), []);
  assert.equal(Object.hasOwn(validateStrategy(draft()), 'channels'), false);
  const snap = {
    platform: 'tiktok',
    handle: 'synthetic',
    accountType: 'creator',
    source: 'owner_export',
    observedAt: '2026-10-12T00:00:00Z',
    periodStart: '2026-10-01T00:00:00Z',
    periodEnd: '2026-10-11T00:00:00Z',
    timezone: 'Asia/Seoul',
    theme: '자료',
    followers: null,
    posts: [],
  };
  assert.equal(Object.hasOwn(validateStrategy(draft({ snapshots: [snap] })), 'channels'), false);
});
test('invalid channels fail before saved profile/version/brief changes; aliases, duplicate, unknown and non-array are not repaired', () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['instagram'] }));
    confirm(f, 1);
    const before = strategyState(f.s, f.u.id, f.c.id);
    const schema = JSON.stringify(
      db(f.s).prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all()
    );
    for (const bad of [
      null,
      'instagram',
      {},
      ['Instagram'],
      ['blog'],
      ['instagram', 'instagram'],
      ['instagram', 'youtube', 'tiktok', 'instagram'],
      [1],
    ])
      assert.throws(() => save(f, 1, draft({ channels: bad })), /채널/);
    assert.deepEqual(strategyState(f.s, f.u.id, f.c.id), before);
    assert.equal(
      JSON.stringify(
        db(f.s).prepare('SELECT type,name,sql FROM sqlite_master ORDER BY name').all()
      ),
      schema
    );
    assert.throws(
      () =>
        strategyAction(f.s, f.other.id, f.c.id, {
          action: 'save',
          version: 1,
          draft: draft({ channels: ['youtube'] }),
        }),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});
test('save/reconfirm/clear/reopen preserve immutable historical channels and selected export without read upgrades', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-channel-contract-'));
  const file = path.join(dir, 'db.sqlite');
  const f = fixture(file);
  try {
    save(f, 0, draft());
    const old = confirm(f, 1),
      raw = db(f.s).prepare('SELECT body FROM strategy_briefs WHERE id=?').get(old.id) as {
        body: string;
      };
    save(f, 1, draft({ channels: ['youtube', 'instagram'] }));
    assert.equal(channels(strategyState(f.s, f.u.id, f.c.id).briefs[0]), undefined);
    const b = confirm(f, 2);
    assert.deepEqual(channels(b), ['youtube', 'instagram']);
    assert.equal(confirm(f, 2).id, b.id);
    save(f, 2, draft({ channels: [] }));
    assert.deepEqual(channels(strategyState(f.s, f.u.id, f.c.id).briefs[0]), [
      'youtube',
      'instagram',
    ]);
    const cleared = confirm(f, 3);
    assert.deepEqual(channels(cleared), []);
    assert.equal(
      (
        db(f.s).prepare('SELECT body FROM strategy_briefs WHERE id=?').get(old.id) as {
          body: string;
        }
      ).body,
      raw.body
    );
    const exportData = strategyExport(f.s, f.u.id, f.c.id, 'brief', b.id).data as {
      brief: StrategyBrief;
    };
    assert.deepEqual(channels(exportData.brief), ['youtube', 'instagram']);
    f.s.close();
    const reopened = new CoraStore(file);
    try {
      const state = strategyState(reopened, f.u.id, f.c.id);
      assert.deepEqual(channels(state.profile.draft), []);
      assert.equal(state.briefs.length, 3);
      assert.deepEqual(channels(state.briefs[1]), ['youtube', 'instagram']);
      const before = JSON.stringify(db(reopened).prepare('SELECT * FROM strategy_profiles').all());
      strategyState(reopened, f.u.id, f.c.id);
      assert.equal(
        JSON.stringify(db(reopened).prepare('SELECT * FROM strategy_profiles').all()),
        before
      );
    } finally {
      reopened.close();
    }
  } finally {
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});
test('recovery and selected human answer changes preserve channels without automatic confirmation', () => {
  const f = fixture();
  try {
    const value = draft({ channels: ['tiktok', 'youtube'] });
    const recovery = {
      version: 0,
      draft: value,
      proposal: null,
      expectedProposal: null,
      material: { title: '', text: '', url: '' },
      snapshotText: '',
      updatedAt: new Date().toISOString(),
    };
    assert.deepEqual(channels(validateStrategyRecovery(recovery).draft), ['tiktok', 'youtube']);
    const saved = strategyRecovery(f.s, f.u.id, f.c.id, {
      operation: 'put',
      recoveryVersion: 0,
      recovery,
    });
    assert.deepEqual(channels(saved.payload?.draft), ['tiktok', 'youtube']);
    const changed = changedAnswers(value as StrategyDraft, [
      { key: 'goal', value: '사람이 수정한 목표' },
    ]);
    assert.deepEqual(channels(validateStrategy(changed)), ['tiktok', 'youtube']);
    assert.equal(strategyState(f.s, f.u.id, f.c.id).profile.version, 0);
    assert.equal(strategyState(f.s, f.u.id, f.c.id).briefs.length, 0);
  } finally {
    f.s.close();
  }
});
test('confirmed preparation context includes chosen channels only when explicit; unconfirmed changes do not replace them', () => {
  const f = fixture();
  try {
    save(f, 0, draft());
    const old = confirm(f, 1);
    const legacy =
      '확정 운영 브리프 v1 (사용자 목표와 편집 방향이며 사실 출처가 아님):' +
      JSON.stringify({ answers: old.answers, proposal: old.proposal });
    assert.equal(strategyContext(old), legacy);
    save(f, 1, draft({ channels: ['youtube'] }));
    const b = confirm(f, 2);
    save(f, 2, draft({ channels: ['tiktok'] }));
    const context = strategyContext(strategyState(f.s, f.u.id, f.c.id).briefs[0]);
    assert.match(context, /"channels":\["youtube"\]/);
    assert.doesNotMatch(context, /tiktok/);
    assert.equal(strategyContext(null), '');
  } finally {
    f.s.close();
  }
});
test('frozen production handoff and server/browser ad snapshots carry channels, retain old packets, and never copy caller channels', () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['instagram', 'youtube'] }));
    const b = confirm(f, 1);
    const plan = {
      ...planSeed(b),
      title: '확인된 자료 설명',
      readerQuestion: '원문은 무엇인가?',
      outline: '질문\n사실\n행동',
      sourceIds: ['fact'],
      slideCount: 3,
    };
    const created = campaignAction(f.s, f.u.id, f.c.id, {
      action: 'create',
      requestKey: 'manual',
      briefId: b.id,
      plan,
    }).entry;
    const selected = campaignAction(f.s, f.u.id, f.c.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan,
      stage: 'selected',
      decision: '원문 확인',
    }).entry;
    const req = productionRequestAction(f.s, f.u.id, f.c.id, {
      action: 'enqueue',
      confirm: true,
      campaignId: selected.id,
      campaignVersion: selected.version,
      channels: ['tiktok'],
    }).request;
    assert.deepEqual(channels(req.packet.brief), ['instagram', 'youtube']);
    const raw = JSON.stringify(req.packet);
    const ad = prepareAdStrategyBinding(f.s, f.u.id, f.c.id, {
      briefId: b.id,
      briefVersion: b.version,
      channels: ['tiktok'],
    });
    assert.deepEqual(channels(ad.binding.snapshot), ['instagram', 'youtube']);
    assert.deepEqual(ad.binding.snapshot, adBriefSnapshot(b));
    assert.equal(Object.keys(ad.binding.snapshot).length, 8);
    save(f, 1, draft({ channels: ['tiktok'] }));
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.u.id, f.c.id).requests[0].packet),
      raw
    );
    confirm(f, 2);
    assert.throws(() => ad.binding.assertCurrent(), /STALE_CONTEXT/);
    assert.equal(
      JSON.stringify(productionRequestState(f.s, f.u.id, f.c.id).requests[0].packet),
      raw
    );
  } finally {
    f.s.close();
  }
});
test('new strategy/chat AI inputs carry saved channels; six answer changes cannot silently change channel selection', async () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['youtube', 'tiktok'] }));
    let seriesPrompt = '',
      chatPrompt = '';
    await proposeStrategy(
      f.s,
      f.u.id,
      f.c.id,
      { version: 1, requestKey: 'series' },
      async (_u, p) => {
        seriesPrompt = p;
        return receipt(proposal);
      }
    );
    assert.match(seriesPrompt, /"channels":\["youtube","tiktok"\]/);
    const result = await converseStrategy(
      f.s,
      f.u.id,
      f.c.id,
      {
        version: 1,
        conversationVersion: 0,
        requestKey: 'chat',
        message: '확인할 질문을 알려 주세요.',
      },
      async (_u, p) => {
        chatPrompt = p;
        return receipt({
          reply: '질문을 확인합니다.',
          questions: [],
          changes: [{ key: 'goal', value: '원문을 설명', reason: '독자 질문' }],
        });
      }
    );
    assert.match(chatPrompt, /"channels":\["youtube","tiktok"\]/);
    const t = result.turn!;
    const applied = strategyChatAction(f.s, f.u.id, f.c.id, {
      action: 'chat-apply',
      version: 1,
      turnId: t.id,
      revision: t.revision,
      changes: [{ key: 'goal', value: '사람이 고른 목표' }],
    });
    assert.deepEqual(channels(applied.profile?.draft), ['youtube', 'tiktok']);
    assert.equal(strategyState(f.s, f.u.id, f.c.id).briefs.length, 0);
  } finally {
    f.s.close();
  }
});

test('actual batch and campaign prompts use confirmed channels while saved unconfirmed selection stays separate', async () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['youtube', 'instagram'] }));
    const b = confirm(f, 1);
    save(f, 1, draft({ channels: ['tiktok'] }));
    let batchPrompt = '',
      campaignPrompt = '';
    await prepareBatch(f.s, f.u.id, f.c.id, 'channels-batch', {
      generate: async (_u, p) => {
        batchPrompt = p;
        return receipt({
          candidates: [0, 1].map(i => ({
            title: '자료 질문 ' + i,
            reason: '원문 설명',
            sourceIds: ['strategy:' + b.id + ':fact'],
            slides: [0, 1, 2, 3].map(j => ({
              headline: '질문 ' + i + ' ' + j,
              body: '원문 설명 ' + i + ' ' + j,
            })),
            caption: '자료 설명 ' + i,
          })),
        });
      },
    });
    assert.match(batchPrompt, /"channels":\["youtube","instagram"\]/);
    assert.doesNotMatch(batchPrompt, /"channels":\["tiktok"\]/);
    await proposeCampaign(
      f.s,
      f.u.id,
      f.c.id,
      { briefId: b.id, requestKey: 'channels-campaign', count: 1, sourceIds: ['fact'] },
      async (_u, p) => {
        campaignPrompt = p;
        return receipt({
          plans: [
            {
              title: '원문 확인 방법',
              readerQuestion: '어떻게 원문을 확인할까?',
              angle: '근거부터 확인',
              outlineSteps: ['질문을 고른다', '원문을 확인한다', '안내를 읽는다'],
              captionNotes: '댓글 질문 확인',
              sourceIds: ['fact'],
              format: 'carousel',
              count: 1,
              slideCount: 3,
            },
          ],
        });
      }
    );
    assert.ok(
      campaignPrompt.includes(
        '<selected-production-channels>["youtube","instagram"]</selected-production-channels>'
      )
    );
    assert.ok(!campaignPrompt.includes('<selected-production-channels>["tiktok"]'));
    assert.deepEqual(channels(strategyState(f.s, f.u.id, f.c.id).profile.draft), ['tiktok']);
    assert.deepEqual(channels(strategyState(f.s, f.u.id, f.c.id).briefs[0]), [
      'youtube',
      'instagram',
    ]);
  } finally {
    f.s.close();
  }
});
test('channel changes during awaited proposal reject the late result without replacing history or automatic retry', async () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['youtube'] }));
    const b = confirm(f, 1);
    let calls = 0;
    await assert.rejects(
      proposeStrategy(f.s, f.u.id, f.c.id, { version: 1, requestKey: 'channel-race' }, async () => {
        calls++;
        save(f, 1, draft({ channels: ['tiktok'] }));
        return receipt(proposal);
      }),
      /STALE_CONTEXT/
    );
    assert.equal(calls, 1);
    const state = strategyState(f.s, f.u.id, f.c.id);
    assert.equal(state.proposal, null);
    assert.deepEqual(channels(state.profile.draft), ['tiktok']);
    assert.deepEqual(state.briefs[0], b);
    assert.equal(state.briefs.length, 1);
  } finally {
    f.s.close();
  }
});
test('browser ad response validation accepts the exact optional channel snapshot and rejects missing or altered channels', async () => {
  const f = fixture();
  try {
    save(f, 0, draft({ channels: ['instagram', 'youtube'] }));
    const b = confirm(f, 1),
      rules = f.s.clients.rules(f.u.id, f.c.id);
    const account = {
      handle: 'synthetic',
      brand: '合成',
      pillars: ['자료'],
      voice: '차분',
      visualRules: '여백',
      avoid: [],
      captions: ['자료 확인', '원문 설명', '질문 기록'],
      accent: '#205b4a',
    };
    const brief = {
      product: '워크숍',
      facts: '온라인 워크숍 운영',
      audience: '담당자',
      goal: 'leads' as const,
      cta: '일정 확인',
      disclosure: '광고',
      landingUrl: '',
    };
    const concept = {
      name: '자료 설명',
      hook: '원문 확인',
      caption: '광고 · 일정 확인',
      slides: [0, 1, 2].map(i => ({ headline: '자료 ' + i, body: '원문 설명' })),
    };
    const ads = f.s.module('ad-creative', d => new AdCreativeStore(d)).forClient(f.c.id),
      binding = prepareAdStrategyBinding(f.s, f.u.id, f.c.id, {
        briefId: b.id,
        briefVersion: b.version,
      }).binding;
    const result = await ads.generate(
      f.u.id,
      account,
      brief,
      async () => JSON.stringify({ concepts: [concept, concept, concept] }),
      write => write(),
      rules,
      binding
    );
    const state = {
      client: { id: f.c.id, version: f.c.version },
      profile: { draft: draft({ channels: ['instagram', 'youtube'] }) },
      briefs: [b],
    };
    const opts = (value: unknown) => ({
      current: () => true,
      signal: new AbortController().signal,
      fetcher: (async (url: string | URL | Request, init?: RequestInit) =>
        ({
          ok: true,
          json: async () =>
            String(url).endsWith('/session')
              ? { user: { id: f.u.id } }
              : String(url).includes('/strategy?')
                ? state
                : { result: value },
        }) as Response) as typeof fetch,
    });
    const selected = await requestAdBrief(f.u.id, f.c.id, b.id, opts(result));
    assert.ok(selected);
    const valid = await requestBriefAd(f.u.id, f.c.id, selected, account, brief, opts(result));
    assert.deepEqual(channels(valid?.strategyBrief), ['instagram', 'youtube']);
    const { channels: discarded, ...missing } = result.strategyBrief!;
    void discarded;
    await assert.rejects(
      requestBriefAd(
        f.u.id,
        f.c.id,
        selected,
        account,
        brief,
        opts({ ...result, strategyBrief: missing })
      ),
      /다릅니다/
    );
    await assert.rejects(
      requestBriefAd(
        f.u.id,
        f.c.id,
        selected,
        account,
        brief,
        opts({ ...result, strategyBrief: { ...result.strategyBrief, channels: ['tiktok'] } })
      ),
      /다릅니다/
    );
  } finally {
    f.s.close();
  }
});
