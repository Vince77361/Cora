import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strategyNext } from '../lib/cora/strategy-next';
import { emptyStrategy, blankAnswers, type StrategyBrief } from '../lib/cora/strategy-model';
const draft = {
  ...emptyStrategy(),
  answers: Object.fromEntries(
    Object.keys(blankAnswers).map(k => [k, '합성 답변'])
  ) as typeof blankAnswers,
  knowledge: [
    {
      id: 'fact',
      title: '검토한 원문',
      text: '검토한 충분한 사실 자료입니다.',
      url: '',
      enabled: true,
    },
  ],
};
const base = {
  draft,
  profileVersion: 1,
  brandVersion: 1,
  proposal: null,
  brief: undefined as StrategyBrief | undefined,
  unsaved: false,
  recovery: false,
};
const brief: StrategyBrief = {
  id: 'brief',
  version: 1,
  profileVersion: 1,
  brandVersion: 1,
  createdAt: new Date().toISOString(),
  answers: draft.answers,
  knowledge: draft.knowledge,
  snapshot: null,
  proposal: null,
};
test('new disconnected account directs missing questions and source without demanding account access', () => {
  const v = strategyNext({ ...base, draft: emptyStrategy() });
  assert.deepEqual(
    v.map(x => x.id),
    ['direction', 'facts']
  );
  assert.equal(v[0].question, 0);
  assert.equal(
    v.some(x => x.target === 'account'),
    false
  );
});
test('reviewed source and complete direction can confirm without AI series', () => {
  const v = strategyNext(base);
  assert.equal(v[0].id, 'brief');
  assert.equal(v[0].required, true);
  assert.equal(v[1].id, 'series');
  assert.equal(v[1].required, false);
});
test('matching confirmed versions lead to preparation while older brand/profile/series require reconfirmation', () => {
  assert.equal(strategyNext({ ...base, brief })[0].id, 'prepare');
  assert.equal(strategyNext({ ...base, brief })[0].target, 'campaign');
  for (const change of [
    { brandVersion: 2 },
    { profileVersion: 2 },
    { proposal: { summary: '수정', series: [], questions: [] } },
  ])
    assert.equal(strategyNext({ ...base, brief, ...change })[0].id, 'brief');
});
test('unsaved or recoverable inputs take priority and prevent a misleading prepare link', () => {
  for (const change of [{ unsaved: true }, { recovery: true }]) {
    const v = strategyNext({ ...base, brief, ...change });
    assert.match(v[0].id, /unsaved|recovery/);
    assert.equal(
      v.some(x => x.id === 'prepare' || x.id === 'brief' || x.id === 'series'),
      false
    );
  }
});
test('disabled or too-short source cannot satisfy preparation prerequisites; missing question is precise', () => {
  const v = strategyNext({
    ...base,
    draft: {
      ...draft,
      answers: { ...draft.answers, kpi: '' },
      knowledge: [{ ...draft.knowledge[0], enabled: false }],
    },
    brief,
  });
  assert.deepEqual(
    v.map(x => x.id),
    ['direction', 'facts']
  );
  assert.equal(v[0].question, 3);
  assert.equal(
    strategyNext({
      ...base,
      draft: { ...draft, knowledge: [{ ...draft.knowledge[0], text: '짧음' }] },
    })[0].id,
    'facts'
  );
});
test('derived checklist is deterministic and never mutates source/brief, adds deadlines or predicts success', () => {
  const original = JSON.stringify({ base, brief }),
    a = strategyNext({ ...base, brief }),
    b = strategyNext({ ...base, brief });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify({ base, brief }), original);
  assert.doesNotMatch(JSON.stringify(a), /바이럴|성장 확률|마감|분 안에|시간 안에/);
});
test('truncated source displays an explicit optional source verification task', () => {
  const v = strategyNext({
    ...base,
    draft: {
      ...draft,
      knowledge: [
        {
          ...draft.knowledge[0],
          origin: {
            kind: 'text_file',
            name: 'a.md',
            importedAt: new Date().toISOString(),
            truncated: true,
          },
        },
      ],
    },
    brief,
  });
  assert.equal(v.find(x => x.id === 'excerpt')?.required, false);
});
