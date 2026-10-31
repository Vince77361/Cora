import { studioDraft } from '../lib/cora/studio-draft';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { CoraStore } from '../lib/cora/store';
import { AdCreativeStore, adConceptToDraft, type AdResult } from '../lib/cora/ad-creative';
import { blankAnswers, type StrategyBrief } from '../lib/cora/strategy-model';
import { adDraftReference } from '../lib/cora/ad-draft-reference';
import { validateDraft, importDraft } from '../lib/cora/model';
import { DraftRecovery } from '../lib/cora/recovery';
import { copyDraftForRatio } from '../lib/cora/editor/ratio-copy';
import { requestAdDraft, adBriefSnapshot } from '../lib/cora/ad-brief-request';
import { SkillIdentityError } from '../lib/cora/client-skill-request';
const actor = '11111111-1111-4111-8111-111111111111',
  client = '22222222-2222-4222-8222-222222222222';
const account = {
  handle: 'synthetic_ad',
  brand: '브랜드',
  pillars: ['자료'],
  voice: '간결',
  visualRules: '여백',
  avoid: [],
  captions: ['첫 캡션', '둘 캡션', '셋 캡션'],
  accent: '#205b4a',
};
const brief = {
  product: '상품',
  facts: '확인된 원문',
  audience: '담당자',
  goal: 'leads' as const,
  cta: '안내 보기',
  disclosure: '광고',
  landingUrl: '',
};
const fact = { id: 'fact', title: '자료', text: '확인 원문', url: '', enabled: true };
const b: StrategyBrief = {
  id: 'brief',
  version: 2,
  profileVersion: 1,
  brandVersion: 1,
  createdAt: '2026-10-13T00:00:00Z',
  answers: { ...blankAnswers, goal: '목표' },
  knowledge: [fact],
  snapshot: null,
  proposal: null,
};
const rules = {
  clientId: client,
  version: 1,
  goal: '목표',
  evidence: '확인',
  confirmedBy: actor,
  confirmedAt: b.createdAt,
  changes: [],
  name: '브랜드',
  audience: '담당자',
  voice: '간결',
  visualRules: '여백',
  pillars: '자료',
  avoid: '',
  accent: '#205b4a',
};
const concept = {
  name: '기획',
  hook: '표지',
  caption: '광고 · 안내 보기',
  slides: [
    { headline: '표지', body: '원문' },
    { headline: '본문', body: '자료' },
    { headline: '안내', body: '안내 보기' },
  ],
};
const result: AdResult = {
  id: 'ad',
  clientId: client,
  createdAt: b.createdAt,
  account: { ...account, updatedAt: b.createdAt },
  brief,
  strategyBrief: adBriefSnapshot(b),
  concepts: [0, 1, 2].map(i => ({
    concept: { ...concept, name: '안 ' + i },
    checks: [],
    draft: {
      ...adConceptToDraft({ ...account, updatedAt: b.createdAt }, brief, concept, []),
      clientId: client,
      brandRules: rules,
    },
  })),
};
const state = {
  client: { id: client, version: 1, updatedAt: b.createdAt },
  profile: { draft: { knowledge: [fact] } },
  briefs: [b],
};
type Hook = {
  value?: unknown;
  ok?: boolean;
  fetch?: () => void;
  json?: () => void;
  error?: boolean;
};
function harness(hook?: (n: number, u: string) => Hook | undefined, results = [result]) {
  const calls: { url: string; method: string; json: number }[] = [];
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url),
      entry = { url: u, method: init?.method ?? 'GET', json: 0 };
    calls.push(entry);
    const h = hook?.(calls.length, u);
    h?.fetch?.();
    if (h?.error) throw new Error('network fixture');
    return {
      ok: h?.ok ?? true,
      json: async () => {
        entry.json++;
        h?.json?.();
        return (
          h?.value ??
          (u.endsWith('/session')
            ? { user: { id: actor } }
            : u.includes('/strategy?')
              ? state
              : { results })
        );
      },
    } as Response;
  }) as typeof fetch;
  return { calls, fetcher };
}
const options = (
  h: ReturnType<typeof harness>,
  current = () => true,
  signal = new AbortController().signal
) => ({ current, signal, fetcher: h.fetcher });
const bring = (h: ReturnType<typeof harness>, current = () => true) =>
  requestAdDraft(actor, client, result, 1, options(h, current));
async function setup(file = ':memory:') {
  const s = new CoraStore(file),
    owner = s.signup('owner@adref.test', 'synthetic-password'),
    editor = s.signup('editor@adref.test', 'synthetic-password');
  const c = s.clients.save(owner.id, { name: '브랜드', accent: '#205b4a' }),
    other = s.clients.save(owner.id, { name: '다른 고객사', accent: '#205b4a' });
  const m = s.team.invite(owner.id, editor.email, 'editor', [], [c.id]);
  s.team.respond(editor.id, m.id, true, m.version);
  const r = s.clients.rules(owner.id, c.id)!,
    frozen = { ...adBriefSnapshot(b), brandVersion: r.version };
  const ads = s.module('ads', db => new AdCreativeStore(db)).forClient(c.id);
  const ad = await ads.generate(
    owner.id,
    account,
    brief,
    async () => JSON.stringify({ concepts: [concept, concept, concept] }),
    undefined,
    r,
    { snapshot: frozen, assertCurrent: () => {} }
  );
  const draft = validateDraft({
    ...ad.concepts[1].draft,
    adBriefReference: adDraftReference(ad, 1),
  });
  return { s, owner, editor, c, other, ad, draft, m };
}
test('seven-field reference survives validation and rejects full-text, mismatched client/version and invalid concept', () => {
  const d = validateDraft({
    ...result.concepts[1].draft,
    adBriefReference: adDraftReference(result, 1),
  });
  assert.equal(Object.keys(d.adBriefReference!).length, 7);
  assert.equal(d.adBriefReference?.conceptIndex, 1);
  for (const ref of [
    { ...d.adBriefReference, answers: b.answers },
    { ...d.adBriefReference, clientId: actor },
    { ...d.adBriefReference, brandVersion: 2 },
    { ...d.adBriefReference, conceptIndex: 3 },
  ])
    assert.throws(() => validateDraft({ ...d, adBriefReference: ref }));
  assert.equal(validateDraft(result.concepts[0].draft).adBriefReference, undefined);
});
test('editor saves agency reference, revisions and recovery without copying operating brief into personal draft', async () => {
  const f = await setup();
  try {
    const p = f.s.saveNewAccessible(f.editor.id, f.draft),
      updated = f.s.saveAccessible(f.editor.id, { ...p, caption: '사람 수정' }, p.id, 1)!;
    assert.deepEqual(updated.adBriefReference, f.draft.adBriefReference);
    assert.deepEqual(
      f.s.module('ref-history', db =>
        db
          .prepare('SELECT body FROM revisions WHERE project_id=? ORDER BY version DESC')
          .all(p.id)
          .map(x => JSON.parse(String((x as { body: string }).body)).adBriefReference)
      ),
      [f.draft.adBriefReference, f.draft.adBriefReference]
    );
    assert.equal(f.s.get(f.editor.id, p.id), null);
    const recovery = f.s.module('recovery', db => new DraftRecovery(db)),
      saved = recovery.put(f.editor.id, crypto.randomUUID(), null, {
        kind: 'cards',
        draft: updated,
        source: { projectId: p.id, version: 2 },
      });
    assert.equal(saved.payload.kind, 'cards');
    if (saved.payload.kind === 'cards') {
      assert.deepEqual(saved.payload.draft.adBriefReference, f.draft.adBriefReference);
      assert.equal('strategyBrief' in saved.payload.draft, false);
    }
    f.s.team.remove(f.owner.id, f.m.id, f.m.version + 1);
    assert.equal(
      f.s.saveAccessible(f.editor.id, { ...updated, caption: 'revoked' }, p.id, 2),
      null
    );
    assert.equal(f.s.get(f.owner.id, p.id)?.version, 2);
  } finally {
    f.s.close();
  }
});
test('forged source owner, result, client or version cannot write a project or initialize extra schema', async () => {
  const f = await setup();
  try {
    const snapshot = () =>
      f.s.module('readonly-ref-proof', db => ({
        schema: db
          .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
          .all(),
        projects: db.prepare('SELECT * FROM projects').all(),
        revisions: db.prepare('SELECT * FROM revisions').all(),
        ads: db.prepare('SELECT * FROM ad_creatives').all(),
      }));
    const before = snapshot();
    for (const ref of [
      { ...f.draft.adBriefReference, adId: 'missing' },
      { ...f.draft.adBriefReference, briefVersion: 1 },
      { ...f.draft.adBriefReference, profileVersion: 99 },
      { ...f.draft.adBriefReference, conceptIndex: 3 },
    ])
      assert.throws(() => f.s.save(f.owner.id, { ...f.draft, adBriefReference: ref as any }));
    assert.throws(
      () =>
        f.s.saveNewAccessible(f.editor.id, {
          ...f.draft,
          clientId: f.other.id,
          brandRules: undefined,
        }),
      /NOT_FOUND/
    );
    assert.throws(() => f.s.save(f.editor.id, f.draft));
    assert.deepEqual(snapshot(), before);
  } finally {
    f.s.close();
  }
});
test('reconnect and later brand revision retain historical reference; removing provenance resets ready status', async () => {
  const dir = mkdtempSync('/tmp/cora-ad-ref-'),
    f = await setup(dir + '/studio.sqlite');
  const id = f.s.save(f.owner.id, { ...f.draft, workStatus: 'ready' })!.id,
    owner = f.owner.id,
    ref = f.draft.adBriefReference;
  f.s.close();
  const s = new CoraStore(dir + '/studio.sqlite');
  try {
    const p = s.get(owner, id)!;
    assert.deepEqual(p.adBriefReference, ref);
    s.clients.save(owner, { name: '새 브랜드', accent: '#205b4a' }, f.c.id, 1);
    const next = s.save(owner, { ...p, reviewNotes: '역사 검토' }, id, 1)!;
    assert.deepEqual(next.adBriefReference, ref);
    assert.equal(next.brandRules?.version, 1);
    assert.equal(next.workStatus, 'ready');
    const cleared = s.save(owner, { ...next, adBriefReference: undefined }, id, 2)!;
    assert.equal(cleared.workStatus, 'draft');
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('generic import clears provenance; same-client ratio copy retains it; reassignment clears it without changing old revision', async () => {
  const f = await setup();
  try {
    assert.equal(importDraft(f.draft).adBriefReference, undefined);
    const copy = copyDraftForRatio(f.draft, '9:16');
    assert.deepEqual(copy.adBriefReference, f.draft.adBriefReference);
    assert.notEqual(copy.slides[0].id, f.draft.slides[0].id);
    const p = f.s.save(f.owner.id, f.draft)!;
    const moved = f.s.save(f.owner.id, { ...p, clientId: f.other.id }, p.id, 1)!;
    assert.equal(moved.adBriefReference, undefined);
    const old = f.s.module(
      'ref-old-revision',
      db =>
        db.prepare('SELECT body FROM revisions WHERE project_id=? AND version=1').get(p.id) as {
          body: string;
        }
    );
    assert.deepEqual(JSON.parse(old.body).adBriefReference, f.draft.adBriefReference);
  } finally {
    f.s.close();
  }
});
test('explicit stored concept import uses only GET, preserves source bytes, and attaches reference to the selected concept', async () => {
  const h = harness(),
    before = JSON.stringify({ result, state }),
    d = await bring(h);
  assert.deepEqual(d?.adBriefReference, adDraftReference(result, 1));
  assert.equal(d?.caption, result.concepts[1].draft.caption);
  assert.equal(h.calls.length, 10);
  assert.ok(h.calls.every(x => x.method === 'GET'));
  assert.equal(JSON.stringify({ result, state }), before);
});
test('old/withdrawn/changed brief and changed stored ad reject import without generation or retry', async () => {
  for (const changed of [
    { ...state, briefs: [{ ...b, id: 'new' }, b] },
    { ...state, profile: { draft: { knowledge: [{ ...fact, enabled: false }] } } },
    { ...state, client: { ...state.client, version: 2 } },
  ]) {
    const h = harness(n => (n === 2 ? { value: changed } : undefined));
    await assert.rejects(bring(h));
    assert.equal(
      h.calls.some(x => x.url.includes('ad-creative')),
      false
    );
  }
  for (const n of [5, 9]) {
    const h = harness(step =>
      step === n ? { value: { results: [{ ...result, createdAt: 'changed' }] } } : undefined
    );
    await assert.rejects(bring(h), /저장된 광고/);
  }
  const late = harness(n =>
    n === 7 ? { value: { ...state, client: { ...state.client, updatedAt: 'changed' } } } : undefined
  );
  await assert.rejects(bring(late), /가져오는 중/);
});
test('every import fetch/JSON boundary discards changed inputs, abort, late errors and unmounted state', async () => {
  for (let n = 1; n <= 10; n++) {
    let current = true;
    const h = harness(step =>
      step === n
        ? {
            fetch: () => {
              current = false;
            },
          }
        : undefined
    );
    assert.equal(await bring(h, () => current), null);
    assert.equal(h.calls[n - 1].json, 0);
    let live = true;
    const j = harness(step =>
      step === n
        ? {
            json: () => {
              live = false;
            },
          }
        : undefined
    );
    assert.equal(await bring(j, () => live), null);
    assert.equal(j.calls.length, n);
  }
  const abort = new AbortController(),
    h = harness();
  abort.abort();
  assert.equal(
    await requestAdDraft(
      actor,
      client,
      result,
      1,
      options(h, () => true, abort.signal)
    ),
    null
  );
  assert.equal(h.calls.length, 0);
  let live = true;
  const late = harness(n =>
    n === 5
      ? {
          error: true,
          fetch: () => {
            live = false;
          },
        }
      : undefined
  );
  assert.equal(await bring(late, () => live), null);
});
test('fresh actor/session mismatch at each import identity check rejects application', async () => {
  for (const n of [1, 3, 4, 6, 8, 10]) {
    const h = harness(step => (step === n ? { value: { user: { id: 'other' } } } : undefined));
    await assert.rejects(bring(h), SkillIdentityError);
    assert.ok(h.calls.every(c => c.method === 'GET'));
  }
});
test('legacy unbound stored ad import remains exact and never reads/selects a strategy brief', async () => {
  const legacy = { ...result, strategyBrief: undefined },
    h = harness(undefined, [legacy]);
  assert.deepEqual(
    await requestAdDraft(actor, client, legacy, 0, options(h)),
    validateDraft(legacy.concepts[0].draft)
  );
  assert.equal(h.calls.length, 3);
  assert.equal(
    h.calls.some(c => c.url.includes('/strategy')),
    false
  );
});

test('saved project response becomes an editor draft without losing provenance or leaking project metadata', () => {
  const draft = validateDraft({
      ...result.concepts[1].draft,
      adBriefReference: adDraftReference(result, 1),
    }),
    p = {
      ...draft,
      id: 'saved-project',
      version: 1,
      createdAt: b.createdAt,
      updatedAt: b.createdAt,
    },
    reopened = studioDraft(p);
  assert.deepEqual(reopened.adBriefReference, draft.adBriefReference);
  assert.equal('id' in reopened, false);
  assert.equal('version' in reopened, false);
  assert.equal(reopened.caption, draft.caption);
});
