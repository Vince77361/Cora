import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSource } from './support/source-text';
import { campaignCandidateContext } from '../lib/cora/campaign-candidate-context';
import { blankAnswers, type StrategyBrief } from '../lib/cora/strategy-model';
import { planSeed } from '../lib/cora/campaign-model';
const brief = (id: string, version: number, audience: string, goal: string): StrategyBrief => ({
  id,
  version,
  profileVersion: version,
  brandVersion: 1,
  createdAt: '2026-10-13T00:00:00Z',
  answers: { ...blankAnswers, audience, goal },
  knowledge: [
    {
      id: 'source',
      title: id + ' 자료',
      text: '합성 원문만 읽고 이해합니다.',
      url: '',
      enabled: true,
    },
  ],
  snapshot: null,
  proposal: null,
});
test('candidate context uses its exact historical brief, never latest brand or another candidate', () => {
  const old = brief('old', 1, '옛 독자\n원문', '옛 목적'),
    now = brief('current', 2, '현재 독자', '현재 목적'),
    entry = { briefId: old.id, brandVersion: 1, plan: planSeed(old) },
    before = JSON.stringify({ old, now, entry });
  assert.deepEqual(campaignCandidateContext(entry, [now, old]), {
    available: true,
    briefVersion: 1,
    audience: '옛 독자\n원문',
    goal: '옛 목적',
    sources: [{ id: 'source', title: 'old 자료' }],
  });
  assert.equal(JSON.stringify({ old, now, entry }), before);
});
test('missing or wrong brand-version brief and duplicate binding stay unavailable', () => {
  const b = brief('old', 1, '독자', '목적'),
    entry = { briefId: b.id, brandVersion: 1, plan: planSeed(b) };
  assert.deepEqual(campaignCandidateContext(entry, []), { available: false });
  assert.deepEqual(campaignCandidateContext({ ...entry, brandVersion: 2 }, [b]), {
    available: false,
  });
  assert.deepEqual(campaignCandidateContext(entry, [{ ...b, id: 'other' }]), { available: false });
  assert.deepEqual(campaignCandidateContext(entry, [b, b]), { available: false });
});
test('missing source does not replace with all available material; saved source order is literal', () => {
  const b = brief('old', 1, '', ''),
    entry = {
      briefId: b.id,
      brandVersion: 1,
      plan: { ...planSeed(b), sourceIds: ['missing', 'source'] },
    };
  assert.deepEqual(campaignCandidateContext(entry, [b]), {
    available: true,
    briefVersion: 1,
    audience: '',
    goal: '',
    sources: [
      { id: 'missing', title: null },
      { id: 'source', title: 'old 자료' },
    ],
  });
});
test('editor and every candidate render the same context; current brief is not a historical fallback', () => {
  const s = readSource('components/cora/campaign-planner.tsx');
  assert.match(s, /<CampaignCandidateContext entry=\{v\} briefs=\{state\?\.briefs\?\?\[\]\}/);
  assert.match(s, /<CampaignCandidateContext entry=\{\{briefId:form.briefId/);
  assert.match(
    readSource('components/cora/campaign-candidate-context.tsx'),
    /현재 브랜드나 다른 브리프로 채우지 않습니다/
  );
});
