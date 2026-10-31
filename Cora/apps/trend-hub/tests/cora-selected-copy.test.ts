import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CoraStore } from '../lib/cora/store';
import { strategyAction, strategyState } from '../lib/cora/strategy';
import { emptyStrategy, blankAnswers } from '../lib/cora/strategy-model';
import { campaignAction } from '../lib/cora/campaign';
import { planSeed } from '../lib/cora/campaign-model';
import {
  prepareBatch,
  preparationModules,
  preparationAction,
  revisePrepared,
} from '../lib/cora/preparation-service';
import { validateSelectedCopy, selectedCopyContract } from '../lib/cora/selected-copy-contract';
import { stopExecution } from '../lib/cora/execution-stop';
function setup(file = ':memory:', count = 1) {
  const s = new CoraStore(file),
    u = s.signup('owner@copy.test', 'synthetic-password'),
    other = s.signup('other@copy.test', 'synthetic-password');
  const c = s.clients.save(u.id, {
    name: '합성 문안',
    audience: '독자',
    goal: '근거 확인',
    voice: '간결',
    visualRules: '여백',
    pillars: '교육',
    avoid: '성과 보장',
    accent: '#205b4a',
  });
  strategyAction(s, u.id, c.id, {
    action: 'save',
    version: 0,
    draft: {
      ...emptyStrategy(),
      answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
      knowledge: [
        {
          id: 'fact',
          title: '선택 원문',
          text: '독자 질문과 확인 자료를 구분해 기록합니다.',
          url: '',
          enabled: true,
        },
        { id: 'unused', title: '제외 자료', text: 'UNSELECTED_SENTINEL', url: '', enabled: true },
      ],
    },
  });
  strategyAction(s, u.id, c.id, { action: 'confirm', version: 1, brandVersion: 1 });
  const brief = strategyState(s, u.id, c.id).briefs[0],
    plan = {
      ...planSeed(brief),
      title: '확인 자료를 기록하는 방법',
      readerQuestion: '어떤 내용을 기록할까?',
      outline: '질문, 자료, 행동',
      sourceIds: ['fact'],
      slideCount: 3,
      count,
    };
  const entry = campaignAction(s, u.id, c.id, {
    action: 'create',
    requestKey: 'manual',
    briefId: brief.id,
    plan,
  }).entry;
  const selected = campaignAction(s, u.id, c.id, {
    action: 'update',
    id: entry.id,
    version: 1,
    plan,
    stage: 'selected',
    decision: '근거가 있어 선택',
  }).entry;
  const p = preparationModules(s).p;
  const candidate = {
    title: '확인 자료 구분',
    reason: '선택 질문에 따른 편집 제안',
    sourceIds: ['strategy:' + brief.id + ':fact'],
    slides: [
      { headline: '기록할 내용', body: '질문을 먼저 나눕니다.' },
      { headline: '자료의 근거', body: '원문과 편집 의견을 구분합니다.' },
      { headline: '다음 판단', body: '담당자에게 확인합니다.' },
    ],
    caption: '확인할 질문 하나를 적어 보세요.',
  };
  return { s, u, other, c, p, selected, candidate };
}
function response(candidates: unknown[], cost: number | null = 0) {
  return { text: JSON.stringify({ candidates }), provider: 'fixture', model: 'fixture', cost };
}
const run = (
  f: ReturnType<typeof setup>,
  key: string,
  generate: () => Promise<ReturnType<typeof response>>
) =>
  prepareBatch(f.s, f.u.id, f.c.id, key, { generate }, false, {
    id: f.selected.id,
    version: f.selected.version,
  });
test('selected copy exact bounds reject only over-limit fields without truncation', () => {
  const v = {
    slides: [
      { headline: '가'.repeat(30), body: '가'.repeat(80) },
      { headline: '나'.repeat(30), body: '나'.repeat(150) },
    ],
    caption: '다'.repeat(500),
  };
  validateSelectedCopy(v);
  for (const patch of [
    { caption: '다'.repeat(501) },
    { slides: [{ ...v.slides[0], headline: '가'.repeat(31) }, v.slides[1]] },
    { slides: [{ ...v.slides[0], body: '가'.repeat(81) }, v.slides[1]] },
    { slides: [v.slides[0], { ...v.slides[1], body: '나'.repeat(151) }] },
  ])
    assert.throws(() => validateSelectedCopy({ ...v, ...patch }), /AI_OUTPUT_FORMAT/);
  assert.equal(v.caption.length, 500);
});
test('duplicate comparison covers NFC, case, punctuation and spaces, keeping field boundaries and text', () => {
  const original = { headline: '한글 ABC!', body: '설명 하나.' };
  for (const second of [
    original,
    { headline: '한글 abc', body: '설명  하나' },
    { headline: '한글 ABC!'.normalize('NFD'), body: '설명 하나.' },
  ])
    assert.throws(
      () => validateSelectedCopy({ slides: [original, second], caption: '' }),
      /AI_OUTPUT_FORMAT/
    );
  validateSelectedCopy({
    slides: [
      { headline: 'a', body: 'bc' },
      { headline: 'ab', body: 'c' },
    ],
    caption: '',
  });
  validateSelectedCopy({ slides: [original, { ...original, body: '다른 설명' }], caption: '' });
  assert.equal(original.headline, '한글 ABC!');
});
test('one invalid candidate rejects entire selected batch, preserves zero/null receipt and never replay-calls', async () => {
  for (const cost of [0, null]) {
    const f = setup(':memory:', 2);
    try {
      let calls = 0;
      const before = JSON.stringify(f.selected);
      const generate = async () => {
        calls++;
        return response(
          [f.candidate, { ...f.candidate, title: '다른 제목', caption: '길'.repeat(501) }],
          cost
        );
      };
      await assert.rejects(run(f, 'bad', generate), /AI_OUTPUT_FORMAT/);
      assert.equal(f.s.list(f.u.id).length, 0);
      assert.equal(f.p.items(f.u.id, f.c.id).length, 0);
      const replay = await run(f, 'bad', generate);
      assert.equal(replay.reused, true);
      assert.equal(calls, 1);
      assert.equal(replay.run?.data.cost, cost);
      assert.deepEqual(replay.run?.data.copyContract, selectedCopyContract);
      assert.equal(replay.run?.state, 'failed');
      assert.equal(JSON.stringify(f.selected), before);
      assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
    } finally {
      f.s.close();
    }
  }
});
test('valid selected batch preserves provider text and lets humans edit longer copy; ordinary batch is unchanged', async () => {
  const f = setup();
  try {
    const out = await run(f, 'good', async () => response([f.candidate]));
    assert.equal(out.run?.state, 'succeeded');
    const item = f.p.items(f.u.id, f.c.id)[0],
      project = f.s.get(f.u.id, item.projectId!)!;
    assert.equal(project.caption, f.candidate.caption);
    const changed = preparationAction(f.s, f.u.id, {
      action: 'edit',
      clientId: f.c.id,
      itemId: item.id,
      version: project.version,
      patch: { caption: '人'.repeat(501) },
    }) as { project: typeof project };
    assert.equal(changed.project.caption.length, 501);
    const profile = f.p.profile(f.u.id, f.c.id);
    f.p.saveProfile(
      f.u.id,
      f.c.id,
      { ...profile.settings, count: 1, slideCount: 3 },
      profile.version,
      Date.now()
    );
    const ordinary = await prepareBatch(f.s, f.u.id, f.c.id, 'ordinary', {
      generate: async () => response([{ ...f.candidate, caption: '長'.repeat(501) }]),
    });
    assert.equal(ordinary.run?.state, 'succeeded');
    assert.equal(ordinary.run?.data.copyContract, undefined);
  } finally {
    f.s.close();
  }
});
test('late valid selected response remains blocked after stop or brand change; foreign actor never calls', async () => {
  for (const mode of ['stop', 'brand']) {
    const f = setup();
    try {
      let release!: (v: ReturnType<typeof response>) => void;
      const pending = run(f, 'pending', () => new Promise(r => (release = r)));
      const r = f.p.runs(f.u.id, f.c.id)[0];
      if (mode === 'stop')
        stopExecution(f.s, f.u.id, { action: 'stop', clientId: f.c.id, id: r.id, confirm: true });
      else f.s.clients.save(f.u.id, { ...f.c, voice: '변경' }, f.c.id, 1);
      release(response([f.candidate]));
      await assert.rejects(pending, /RUN_STOPPED|STALE_CONTEXT/);
      assert.equal(f.s.list(f.u.id).length, 0);
      assert.equal(f.p.runById(f.u.id, f.c.id, r.id)?.data.cost, 0);
      let called = false;
      await assert.rejects(
        prepareBatch(
          f.s,
          f.other.id,
          f.c.id,
          'foreign',
          {
            generate: async () => {
              called = true;
              return response([f.candidate]);
            },
          },
          false,
          { id: f.selected.id, version: 2 }
        ),
        /NOT_FOUND/
      );
      assert.equal(called, false);
    } finally {
      f.s.close();
    }
  }
});
test('successful contract and result survive reopen; same key only reads old receipt without applying again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'selected-copy-')),
    file = join(dir, 'synthetic.sqlite'),
    f = setup(file);
  try {
    await run(f, 'saved', async () => response([f.candidate]));
    f.s.close();
    const s = new CoraStore(file);
    try {
      const replay = await prepareBatch(
        s,
        f.u.id,
        f.c.id,
        'saved',
        {
          generate: async () => {
            throw new Error('MUST_NOT_CALL');
          },
        },
        false,
        { id: f.selected.id, version: 2 }
      );
      assert.equal(replay.reused, true);
      assert.deepEqual(replay.run?.data.copyContract, selectedCopyContract);
      assert.equal(s.list(f.u.id).length, 1);
      assert.equal(s.get(f.u.id, s.list(f.u.id)[0].id)?.caption, f.candidate.caption);
    } finally {
      s.close();
    }
  } finally {
    try {
      f.s.close();
    } catch {}
    rmSync(dir, { recursive: true, force: true });
  }
});

const revise = async (
  f: ReturnType<typeof setup>,
  key: string,
  target: string,
  reply: unknown,
  cost: number | null = 0,
  extra: Record<string, unknown> = {}
) => {
  const item = f.p.items(f.u.id, f.c.id)[0],
    project = f.s.get(f.u.id, item.projectId!)!;
  return revisePrepared(
    f.s,
    f.u.id,
    f.c.id,
    {
      itemId: item.id,
      version: project.version,
      target,
      note: '원래 범위만 수정',
      requestKey: key,
      ...extra,
    },
    {
      generate: async (_owner, prompt) => {
        assert.match(prompt, /원래 선택기획 제한/);
        return { text: JSON.stringify(reply), provider: 'fixture', model: 'fixture', cost };
      },
    }
  );
};
test('selected AI revision derives original contract and rejects all over-limit targets without changing approval or memory', async () => {
  for (const [target, reply] of [
    ['headline', { headline: '가'.repeat(31) }],
    ['first', { headline: '정상 제목', body: '가'.repeat(81) }],
    ['body', { bodies: ['가'.repeat(151), '정상'] }],
    ['caption', { caption: '가'.repeat(501) }],
  ] as const) {
    const f = setup();
    try {
      await run(f, 'initial', async () => response([f.candidate]));
      const item = f.p.items(f.u.id, f.c.id)[0],
        draft = f.s.get(f.u.id, item.projectId!)!;
      f.s.save(f.u.id, { ...draft, workStatus: 'ready' }, draft.id, draft.version);
      const before = f.s.get(f.u.id, draft.id)!;
      await assert.rejects(
        revise(f, 'bad-' + target, target, reply, 0, { copyContract: null }),
        /AI_OUTPUT_FORMAT/
      );
      assert.deepEqual(f.s.get(f.u.id, draft.id), before);
      assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
      const failed = f.p.run(f.u.id, f.c.id, 'bad-' + target)!;
      assert.equal(failed.state, 'failed');
      assert.equal(failed.data.cost, 0);
      assert.deepEqual(failed.data.copyContract, selectedCopyContract);
      assert.equal(failed.data.sourceRunId, item.runId);
      const replay = await revisePrepared(
        f.s,
        f.u.id,
        f.c.id,
        {
          itemId: item.id,
          version: before.version,
          target,
          note: '확인',
          requestKey: 'bad-' + target,
        },
        {
          generate: async () => {
            throw new Error('MUST_NOT_CALL');
          },
        }
      );
      assert.equal(replay.reused, true);
      assert.equal(replay.run?.state, 'failed');
    } finally {
      f.s.close();
    }
  }
});
test('partial AI copy checks exact target bounds while retaining untouched longer human text, design and slide IDs', async () => {
  const f = setup();
  try {
    await run(f, 'initial', async () => response([f.candidate]));
    const item = f.p.items(f.u.id, f.c.id)[0],
      draft = f.s.get(f.u.id, item.projectId!)!;
    const manual = {
      ...draft,
      caption: '人'.repeat(501),
      slides: draft.slides.map((x, i) => ({ ...x, body: i === 1 ? '人'.repeat(151) : x.body })),
    };
    f.s.save(f.u.id, manual, draft.id, draft.version);
    const before = f.s.get(f.u.id, draft.id)!;
    const out = await revise(f, 'valid-first', 'first', {
      headline: '가'.repeat(30),
      body: '나'.repeat(80),
    });
    const after = f.s.get(f.u.id, draft.id)!;
    assert.equal(out.run?.state, 'succeeded');
    assert.equal(after.caption, before.caption);
    assert.deepEqual(after.slides.slice(1), before.slides.slice(1));
    assert.deepEqual(after.design, before.design);
    assert.deepEqual(
      after.slides.map(x => x.id),
      before.slides.map(x => x.id)
    );
    assert.equal(after.slides[0].body.length, 80);
    assert.equal(after.workStatus, 'draft');
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('selected AI caption and body exact maxima succeed without trimming to the limits', async () => {
  for (const [target, reply] of [
    ['caption', { caption: '가'.repeat(500) }],
    ['body', { bodies: ['나'.repeat(150), '다'.repeat(150)] }],
  ] as const) {
    const f = setup();
    try {
      await run(f, 'initial', async () => response([f.candidate]));
      const out = await revise(f, 'boundary', target, reply);
      assert.equal(out.run?.state, 'succeeded');
      const project = f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!;
      assert.equal(
        target === 'caption' ? project.caption.length : project.slides[1].body.length,
        target === 'caption' ? 500 : 150
      );
    } finally {
      f.s.close();
    }
  }
});
test('AI partial revision cannot introduce equivalent duplicate cards and retains unknown response cost', async () => {
  const f = setup();
  try {
    await run(f, 'initial', async () => response([f.candidate]));
    const before = f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!,
      other = before.slides[1];
    await assert.rejects(
      revise(
        f,
        'duplicate',
        'first',
        { headline: other.headline + '!', body: other.body + '  ' },
        null
      ),
      /AI_OUTPUT_FORMAT/
    );
    assert.deepEqual(f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!, before);
    assert.equal(f.p.memory(f.u.id, f.c.id).length, 0);
    assert.equal(f.p.run(f.u.id, f.c.id, 'duplicate')?.data.cost, null);
  } finally {
    f.s.close();
  }
});
test('caption-only AI change preserves pre-existing human duplicate slides; legacy revisions keep old bounds', async () => {
  const f = setup();
  try {
    await run(f, 'initial', async () => response([f.candidate]));
    const draft = f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!;
    f.s.save(
      f.u.id,
      {
        ...draft,
        slides: draft.slides.map((x, i) =>
          i === 2 ? { ...x, headline: draft.slides[1].headline, body: draft.slides[1].body } : x
        ),
      },
      draft.id,
      draft.version
    );
    const before = f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!;
    await revise(f, 'caption', 'caption', { caption: '새 질문' });
    assert.deepEqual(f.s.get(f.u.id, f.s.list(f.u.id)[0].id)!.slides, before.slides);
  } finally {
    f.s.close();
  }
  const legacy = setup();
  try {
    const out = await run(legacy, 'legacy', async () => response([legacy.candidate]));
    legacy.s.module('legacy-contract-fixture', db => {
      const data = { ...out.run!.data };
      delete data.copyContract;
      db.prepare('UPDATE preparation_runs SET body=? WHERE id=?').run(
        JSON.stringify(data),
        out.run!.id
      );
      return true;
    });
    const item = legacy.p.items(legacy.u.id, legacy.c.id)[0],
      draft = legacy.s.get(legacy.u.id, legacy.s.list(legacy.u.id)[0].id)!;
    const revised = await revisePrepared(
      legacy.s,
      legacy.u.id,
      legacy.c.id,
      {
        itemId: item.id,
        version: draft.version,
        target: 'caption',
        note: '옛 계약 유지',
        requestKey: 'legacy-revision',
        copyContract: selectedCopyContract,
      },
      {
        generate: async () => ({
          text: JSON.stringify({ caption: '옛'.repeat(501) }),
          provider: 'fixture',
          model: 'fixture',
          cost: 0,
        }),
      }
    );
    assert.equal(revised.run?.data.copyContract, undefined);
    assert.equal(legacy.s.get(legacy.u.id, legacy.s.list(legacy.u.id)[0].id)!.caption.length, 501);
  } finally {
    legacy.s.close();
  }
});
