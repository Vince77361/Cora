import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers, type AccountSnapshot } from '../lib/cora/strategy-model';
import {
  strategyExport,
  strategyReportHtml,
  diagnosisReportVersion,
} from '../lib/cora/strategy-report';
const snapshot: AccountSnapshot = {
  platform: 'instagram',
  handle: '합성 <보고서>',
  accountType: 'creator',
  source: 'owner_export',
  observedAt: '2026-10-09T00:00:00Z',
  periodStart: '2026-09-01T00:00:00Z',
  periodEnd: '2026-10-08T00:00:00Z',
  timezone: 'UTC',
  theme: '설명',
  followers: 1000,
  posts: [
    {
      id: 'one',
      url: 'https://example.com/one',
      publishedAt: '2026-09-15T00:00:00Z',
      format: 'carousel',
      likes: 10,
      comments: 0,
      shares: null,
      saves: null,
      views: null,
      reach: null,
    },
  ],
};
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@report-version.test', 'synthetic-password'),
    other = s.signup('other@report-version.test', 'synthetic-password'),
    c = s.clients.save(owner.id, {
      name: '합성 보고서',
      audience: '독자',
      goal: '설명',
      voice: '간결',
      visualRules: '여백',
      pillars: '자료',
      avoid: '보장',
      accent: '#205b4a',
    }),
    draft = {
      ...emptyStrategy(),
      snapshots: [snapshot],
      answers: Object.fromEntries(
        Object.keys(blankAnswers).map(k => [k, '합성 ' + k])
      ) as typeof blankAnswers,
      knowledge: [
        {
          id: 'fact',
          title: '합성',
          text: '합성 보고서 기술 검수 자료입니다.',
          url: '',
          enabled: true,
        },
      ],
    };
  strategyAction(s, owner.id, c.id, { action: 'save', version: 0, draft });
  return { s, owner, other, c, draft };
}
test('bound HTML and JSON reject an old screen profile version rather than exporting newer metrics', () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, snapshots: [{ ...snapshot, followers: 2000 }] },
    });
    assert.throws(
      () =>
        strategyReportHtml(f.s, f.owner.id, f.c.id, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
      /CONFLICT/
    );
    assert.throws(
      () =>
        strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis', undefined, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
      /CONFLICT/
    );
  } finally {
    f.s.close();
  }
});
test('same saved version preserves selected format, null/zero metrics, escaped HTML and stored state', () => {
  const f = setup();
  try {
    const before = strategyState(f.s, f.owner.id, f.c.id),
      expected = { profileVersion: 1, brandVersion: 1 },
      x = strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis', undefined, 'carousel', expected)
        .data as {
        profileVersion: number;
        brandVersion: number;
        diagnosis: { engagementRate: number; averageViews: null };
        assessment: unknown;
      };
    assert.equal(x.profileVersion, 1);
    assert.equal(x.brandVersion, 1);
    assert.equal(x.diagnosis.engagementRate, 1);
    assert.equal(x.diagnosis.averageViews, null);
    assert.deepEqual(x.assessment, strategyState(f.s, f.owner.id, f.c.id, 'carousel').assessment);
    const html = strategyReportHtml(f.s, f.owner.id, f.c.id, 'carousel', expected);
    assert.match(html, /합성 &lt;보고서&gt;/);
    assert.match(html, /운영 입력 v1/);
    assert.match(html, /조회 형식: carousel/);
    assert.deepEqual(strategyState(f.s, f.owner.id, f.c.id), before);
  } finally {
    f.s.close();
  }
});
test('brand edit invalidates both report formats even without a profile change', () => {
  const f = setup();
  try {
    f.s.clients.save(f.owner.id, { ...f.c, name: '바뀐 합성 브랜드' }, f.c.id, 1);
    assert.equal(strategyState(f.s, f.owner.id, f.c.id).profile.version, 1);
    for (const read of [
      () =>
        strategyReportHtml(f.s, f.owner.id, f.c.id, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
      () =>
        strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis', undefined, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
    ])
      assert.throws(read, /CONFLICT/);
    assert.match(
      strategyReportHtml(f.s, f.owner.id, f.c.id, undefined, {
        profileVersion: 1,
        brandVersion: 2,
      }),
      /바뀐 합성 브랜드/
    );
  } finally {
    f.s.close();
  }
});
test('bound report keeps current participant access and rejects revoked or unrelated readers', () => {
  const f = setup();
  try {
    const editor = f.s.signup('editor@report-version.test', 'synthetic-password'),
      member = f.s.team.invite(f.owner.id, editor.email, 'editor', [], [f.c.id]);
    f.s.team.respond(editor.id, member.id, true, member.version);
    assert.equal(
      strategyExport(f.s, editor.id, f.c.id, 'diagnosis', undefined, undefined, {
        profileVersion: 1,
        brandVersion: 1,
      }).filename,
      'cora-account-diagnosis.json'
    );
    assert.throws(
      () =>
        strategyReportHtml(f.s, f.other.id, f.c.id, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
      /NOT_FOUND/
    );
    const version = f.s.team.overview(f.owner.id).members[0].version;
    f.s.team.remove(f.owner.id, member.id, version);
    assert.throws(
      () =>
        strategyExport(f.s, editor.id, f.c.id, 'diagnosis', undefined, undefined, {
          profileVersion: 1,
          brandVersion: 1,
        }),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});
test('version query is either absent for legacy callers or one complete safe positive pair', () => {
  assert.equal(diagnosisReportVersion(new URLSearchParams()), undefined);
  assert.deepEqual(
    diagnosisReportVersion(new URLSearchParams('profileVersion=12&brandVersion=3')),
    { profileVersion: 12, brandVersion: 3 }
  );
  for (const query of [
    'profileVersion=1',
    'brandVersion=1',
    'profileVersion=1&brandVersion=',
    'profileVersion=0&brandVersion=1',
    'profileVersion=-1&brandVersion=1',
    'profileVersion=1.2&brandVersion=1',
    'profileVersion=1e2&brandVersion=1',
    'profileVersion=9007199254740992&brandVersion=1',
    'profileVersion=1&profileVersion=1&brandVersion=1',
    'profileVersion=1&brandVersion=1&brandVersion=2',
  ])
    assert.throws(() => diagnosisReportVersion(new URLSearchParams(query)), /저장 버전/);
});
test('old unbound reports still read latest saved state; confirmed brief export keeps its immutable contract', () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.c.id, { action: 'confirm', version: 1, brandVersion: 1 });
    const brief = strategyState(f.s, f.owner.id, f.c.id).briefs[0];
    strategyAction(f.s, f.owner.id, f.c.id, {
      action: 'save',
      version: 1,
      draft: { ...f.draft, snapshots: [{ ...snapshot, followers: 2000 }] },
    });
    const x = strategyExport(f.s, f.owner.id, f.c.id, 'diagnosis').data as {
      profileVersion: number;
      diagnosis: { followers: number };
    };
    assert.equal(x.profileVersion, 2);
    assert.equal(x.diagnosis.followers, 2000);
    assert.match(strategyReportHtml(f.s, f.owner.id, f.c.id), /운영 입력 v2/);
    assert.deepEqual(strategyExport(f.s, f.owner.id, f.c.id, 'brief', brief.id).data, {
      kind: 'cora-confirmed-brief-v1',
      clientId: f.c.id,
      brief,
    });
  } finally {
    f.s.close();
  }
});
