import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '@/lib/db/store';
import { outline, sampleBrief, ideasFor } from '@/features/card-editor/utils/model';
import {
  preparationModules,
  preparationState,
  preparationAction,
} from '@/features/planning/services/preparation-service';
import { resultLibrary } from '@/features/library/services/result-library';
import { releaseDenial } from '@/lib/http/release';
import { strategyAction, strategyState } from '@/features/planning/services/strategy';
import { emptyStrategy, blankAnswers } from '@/features/planning/services/strategy-model';
import { campaignAction } from '@/features/planning/services/campaign';
import { planSeed } from '@/features/planning/services/campaign-model';
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@results.test', 'synthetic-password'),
    other = s.signup('other@results.test', 'synthetic-password'),
    ed = s.signup('editor@results.test', 'synthetic-password');
  const input = {
      name: '합성 결과실',
      audience: '실무자',
      goal: '질문',
      voice: '담백',
      visualRules: '여백',
      pillars: '출처',
      avoid: '성과 보장',
      accent: '#205b4a',
    },
    client = s.clients.save(owner.id, input),
    second = s.clients.save(owner.id, { ...input, name: '다른 고객사' });
  const p = preparationModules(s).p,
    project = s.save(owner.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: client.id,
      idea: '현재 Alpha 제목',
      caption: 'Beta 캡션',
      slides: [
        { id: 'slide-one', headline: 'Gamma 카드', body: 'Delta 본문' },
        { id: 'slide-two', headline: '두 번째', body: '확인 설명' },
      ],
    })!;
  const run = p.reserve(
    owner.id,
    client.id,
    'fixture',
    'batch',
    { prompt: 'PRIVATE_PROMPT' },
    Date.now()
  );
  p.finish(owner.id, run.id, 'succeeded', 'PRIVATE_ERROR', run.data, Date.now());
  const add = (title = '저장한 제목', reason = 'Epsilon 추천 이유') =>
    p.addItem(
      owner.id,
      client.id,
      run.id,
      project.id,
      { title, reason, sourceIds: ['fact'] },
      Date.now()
    );
  return { s, owner, other, ed, client, second, p, project, run, add };
}
test('result search matches current title/cards/caption and stored title/reason using literal substring, not SQL wildcard', () => {
  const f = setup();
  try {
    f.add('원래 Zeta 제목');
    for (const q of ['alpha', 'BETA', 'Gamma', 'Delta', 'epsilon', 'Zeta'])
      assert.equal(resultLibrary(f.s, f.owner.id, f.client.id, { q }).items.length, 1, q);
    for (const q of ['%', '_', "' OR 1=1 --", '없는 단어'])
      assert.equal(resultLibrary(f.s, f.owner.id, f.client.id, { q }).items.length, 0);
    assert.doesNotMatch(
      JSON.stringify(resultLibrary(f.s, f.owner.id, f.client.id)),
      /PRIVATE_PROMPT|PRIVATE_ERROR/
    );
  } finally {
    f.s.close();
  }
});
test('status counts cover matching search/availability before status filter; selection is not approval', () => {
  const f = setup();
  try {
    for (const [i, status] of ['pending', 'selected', 'held', 'excluded', 'archived'].entries()) {
      const id = f.add('match ' + i);
      if (status !== 'pending') f.p.decide(f.owner.id, f.client.id, id, 1, status);
    }
    const v = resultLibrary(f.s, f.owner.id, f.client.id, { q: 'match', status: 'held' });
    assert.equal(v.items.length, 1);
    assert.equal(v.items[0].status, 'held');
    assert.equal(
      v.counts.reduce((n, c) => n + c.count, 0),
      5
    );
    assert.match(v.notice, /선택은 게시 승인이 아닙니다/);
  } finally {
    f.s.close();
  }
});
test('result cursor reads all older candidates stably when newer ones arrive', () => {
  const f = setup();
  try {
    for (let i = 0; i < 55; i++) f.add('item ' + i);
    const a = resultLibrary(f.s, f.owner.id, f.client.id);
    assert.equal(a.items.length, 20);
    f.add('new');
    const b = resultLibrary(f.s, f.owner.id, f.client.id, { before: a.next! }),
      c = resultLibrary(f.s, f.owner.id, f.client.id, { before: b.next! });
    assert.equal(c.next, null);
    assert.equal(c.items.length, 15);
    assert.equal(new Set([...a.items, ...b.items, ...c.items].map(i => i.id)).size, 55);
  } finally {
    f.s.close();
  }
});
test('candidate outside recent300 remains selectable, editable and feedback-capable with CAS and focused state reload', () => {
  const f = setup();
  try {
    const old = f.add('old-target'),
      newer = f.p.reserve(f.owner.id, f.client.id, 'newer', 'batch', {}, Date.now());
    f.p.finish(f.owner.id, newer.id, 'succeeded', '', {}, Date.now());
    for (let i = 0; i < 305; i++)
      f.p.addItem(
        f.owner.id,
        f.client.id,
        newer.id,
        f.project.id,
        { title: 'later ' + i, reason: 'fixture', sourceIds: ['fact'] },
        Date.now()
      );
    assert.equal(
      f.p.items(f.owner.id, f.client.id).some(i => i.id === old),
      false
    );
    assert.ok(f.p.item(f.owner.id, f.client.id, old));
    const item = resultLibrary(f.s, f.owner.id, f.client.id, { q: 'old-target' }).items[0];
    assert.equal(item.id, old);
    preparationAction(f.s, f.owner.id, {
      action: 'decide',
      clientId: f.client.id,
      itemId: old,
      version: 1,
      status: 'selected',
    });
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'decide',
          clientId: f.client.id,
          itemId: old,
          version: 1,
          status: 'held',
        }),
      /CONFLICT/
    );
    const saved = preparationAction(f.s, f.owner.id, {
      action: 'edit',
      clientId: f.client.id,
      itemId: old,
      version: 1,
      patch: { caption: '수정 후' },
    }) as { project: { version: number } };
    assert.equal(saved.project.version, 2);
    preparationAction(f.s, f.owner.id, {
      action: 'feedback',
      clientId: f.client.id,
      itemId: old,
      version: 2,
      scope: 'content',
      target: 'caption',
      note: '이 콘텐츠만 설명 수정',
    });
    const focus = preparationState(f.s, f.owner.id, f.client.id, Date.now(), old).items.find(
      i => i.id === old
    )!;
    assert.equal(focus.project?.caption, '수정 후');
    assert.equal(focus.project?.version, 2);
    assert.equal(focus.status, 'selected');
    assert.equal(f.p.memory(f.owner.id, f.client.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('moved/deleted projects are unavailable and foreign content cannot match search or leak through results', () => {
  const f = setup();
  try {
    const id = f.add();
    const { id: pid, version, createdAt, updatedAt, ...draft } = f.project;
    f.s.save(
      f.owner.id,
      { ...draft, clientId: f.second.id, caption: 'FOREIGN_SENTINEL' },
      pid,
      version
    );
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, { availability: 'available' }).items.length,
      0
    );
    const v = resultLibrary(f.s, f.owner.id, f.client.id, { availability: 'unavailable' });
    assert.equal(v.items[0].id, id);
    assert.equal(v.items[0].project, null);
    assert.doesNotMatch(JSON.stringify(v), /FOREIGN_SENTINEL/);
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, { q: 'FOREIGN_SENTINEL' }).items.length,
      0
    );
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'edit',
          clientId: f.client.id,
          itemId: id,
          version: 2,
          patch: { caption: 'not allowed' },
        }),
      /NOT_FOUND/
    );
    f.s.delete(f.owner.id, pid, 2);
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, { availability: 'unavailable' }).items[0]
        .projectId,
      null
    );
  } finally {
    f.s.close();
  }
});
test('foreign owner/client and revoked editor denied; permitted scoped editor reads only assigned client', () => {
  const f = setup();
  try {
    f.add();
    assert.throws(() => resultLibrary(f.s, f.other.id, f.client.id), /NOT_FOUND/);
    const member = f.s.team.invite(f.owner.id, f.ed.email, 'editor', undefined, [f.client.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    assert.equal(resultLibrary(f.s, f.ed.id, f.client.id).items.length, 1);
    assert.throws(() => resultLibrary(f.s, f.ed.id, f.second.id), /NOT_FOUND/);
    f.s.team.remove(f.owner.id, member.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => resultLibrary(f.s, f.ed.id, f.client.id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('invalid queries/cursors/availability and foreign focused candidate fail', () => {
  const f = setup();
  try {
    const id = f.add();
    for (const input of [
      { q: 'x'.repeat(161) },
      { status: 'published' },
      { availability: 'private' },
      { before: '0' },
      { before: '1e3' },
      { before: '9007199254740992' },
    ])
      assert.throws(() => resultLibrary(f.s, f.owner.id, f.client.id, input), /INVALID_QUERY/);
    assert.throws(
      () => preparationState(f.s, f.owner.id, f.second.id, Date.now(), id),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});
test('result reads preserve settings, memory, runs, briefs and project versions without provider callbacks', () => {
  const f = setup();
  try {
    f.add();
    const before = preparationState(f.s, f.owner.id, f.client.id),
      project = f.s.get(f.owner.id, f.project.id);
    resultLibrary(f.s, f.owner.id, f.client.id);
    resultLibrary(f.s, f.owner.id, f.client.id, { q: 'Alpha' });
    assert.deepEqual(preparationState(f.s, f.owner.id, f.client.id), before);
    assert.deepEqual(f.s.get(f.owner.id, f.project.id), project);
  } finally {
    f.s.close();
  }
});
test('result endpoint permits GET only and does not activate preserved jobs', () => {
  assert.equal(releaseDenial('/api/cora/results', 'GET'), null);
  assert.ok(releaseDenial('/api/cora/results', 'POST', { action: 'generate' }));
});
test('result links the exact historical production plan, hides foreign/missing versions and preserves private run input', () => {
  const f = setup();
  try {
    strategyAction(f.s, f.owner.id, f.client.id, {
      action: 'save',
      version: 0,
      draft: {
        ...emptyStrategy(),
        answers: Object.fromEntries(Object.keys(blankAnswers).map(k => [k, '합성 답변'])),
        knowledge: [
          {
            id: 'fact',
            title: '합성 사실',
            text: '합성 자료실의 출처 확인 안내입니다.',
            url: '',
            enabled: true,
          },
        ],
      },
    });
    strategyAction(f.s, f.owner.id, f.client.id, {
      action: 'confirm',
      version: 1,
      brandVersion: 1,
    });
    const brief = strategyState(f.s, f.owner.id, f.client.id).briefs[0],
      plan = { ...planSeed(brief), title: '제작 당시 제목' };
    const created = campaignAction(f.s, f.owner.id, f.client.id, {
      action: 'create',
      requestKey: 'link-test',
      briefId: brief.id,
      plan,
    }).entry;
    campaignAction(f.s, f.owner.id, f.client.id, {
      action: 'update',
      id: created.id,
      version: 1,
      plan: { ...plan, title: '현재 제목' },
      stage: 'held',
      decision: '수정 확인',
    });
    const linked = f.p.reserve(
      f.owner.id,
      f.client.id,
      'linked',
      'batch',
      { campaignId: created.id, campaignVersion: 1, prompt: 'PRIVATE_PROMPT' },
      Date.now()
    );
    f.p.finish(f.owner.id, linked.id, 'succeeded', '', linked.data, Date.now());
    const id = f.p.addItem(
      f.owner.id,
      f.client.id,
      linked.id,
      f.project.id,
      { title: 'linked-target', reason: 'fixture', sourceIds: [] },
      Date.now()
    );
    assert.deepEqual(
      resultLibrary(f.s, f.owner.id, f.client.id, { q: 'linked-target' }).items.find(
        i => i.id === id
      )?.run?.campaign,
      { id: created.id, version: 1 }
    );
    assert.doesNotMatch(
      JSON.stringify(resultLibrary(f.s, f.owner.id, f.client.id)),
      /PRIVATE_PROMPT/
    );
    const wrong = f.p.reserve(
      f.owner.id,
      f.second.id,
      'foreign',
      'batch',
      { campaignId: created.id, campaignVersion: 1 },
      Date.now()
    );
    f.p.finish(f.owner.id, wrong.id, 'succeeded', '', wrong.data, Date.now());
    f.p.addItem(
      f.owner.id,
      f.second.id,
      wrong.id,
      null as unknown as string,
      { title: 'foreign', reason: 'fixture', sourceIds: [] },
      Date.now()
    );
    assert.equal(resultLibrary(f.s, f.owner.id, f.second.id).items[0].run?.campaign, null);
    const missing = f.p.reserve(
      f.owner.id,
      f.client.id,
      'missing',
      'batch',
      { campaignId: created.id, campaignVersion: 99 },
      Date.now()
    );
    f.p.finish(f.owner.id, missing.id, 'succeeded', '', missing.data, Date.now());
    f.p.addItem(
      f.owner.id,
      f.client.id,
      missing.id,
      f.project.id,
      { title: 'missing-target', reason: 'fixture', sourceIds: [] },
      Date.now()
    );
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, { q: 'missing-target' }).items[0].run?.campaign,
      null
    );
  } finally {
    f.s.close();
  }
});

test('legacy organization defaults do not rewrite rows; classification changes only candidate metadata and version', () => {
  const f = setup();
  try {
    const id = f.add(),
      before = preparationState(f.s, f.owner.id, f.client.id),
      project = f.s.get(f.owner.id, f.project.id);
    assert.deepEqual(f.p.item(f.owner.id, f.client.id, id)!.organization, { folder: '', tags: [] });
    preparationAction(f.s, f.owner.id, {
      action: 'classify',
      clientId: f.client.id,
      itemId: id,
      version: 1,
      organization: { folder: ' 교육 ', tags: ['팁', '팁', '실험'] },
    });
    const after = preparationState(f.s, f.owner.id, f.client.id),
      item = f.p.item(f.owner.id, f.client.id, id)!;
    assert.deepEqual(item.organization, { folder: '교육', tags: ['팁', '실험'] });
    assert.equal(item.version, 2);
    assert.equal(item.status, 'pending');
    assert.deepEqual(f.s.get(f.owner.id, f.project.id), project);
    for (const key of [
      'profile',
      'memory',
      'runs',
      'strategyBrief',
      'backlog',
      'calls',
      'globalCalls',
    ] as const)
      assert.deepEqual(after[key], before[key]);
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'classify',
          clientId: f.client.id,
          itemId: id,
          version: 1,
          organization: { folder: '잘못된 덮어쓰기', tags: [] },
        }),
      /CONFLICT/
    );
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'decide',
          clientId: f.client.id,
          itemId: id,
          version: 1,
          status: 'selected',
        }),
      /CONFLICT/
    );
    assert.deepEqual(f.p.item(f.owner.id, f.client.id, id)!.organization, item.organization);
  } finally {
    f.s.close();
  }
});
test('folder/tag filters match exact normalized literal labels, preserve status counts and stable pagination', () => {
  const f = setup();
  try {
    for (let i = 0; i < 25; i++) {
      const id = f.add();
      f.p.classify(f.owner.id, f.client.id, id, 1, { folder: '교육', tags: ['#팁', '%', 'A'] });
      if (i === 0) f.p.decide(f.owner.id, f.client.id, id, 2, 'held');
    }
    f.add();
    const a = resultLibrary(f.s, f.owner.id, f.client.id, { folder: '교육', tag: '%' });
    assert.equal(a.items.length, 20);
    assert.equal(
      a.counts.reduce((n, c) => n + c.count, 0),
      25
    );
    const b = resultLibrary(f.s, f.owner.id, f.client.id, {
      folder: '교육',
      tag: '%',
      before: a.next!,
    });
    assert.equal(b.items.length, 5);
    assert.equal(new Set([...a.items, ...b.items].map(i => i.id)).size, 25);
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, {
        folder: '교육',
        tag: '%',
        status: 'held',
      }).counts.reduce((n, c) => n + c.count, 0),
      25
    );
    assert.equal(resultLibrary(f.s, f.owner.id, f.client.id, { folder: '' }).items.length, 1);
    for (const tag of ['팁', 'a', "' OR 1=1 --"])
      assert.equal(resultLibrary(f.s, f.owner.id, f.client.id, { tag }).items.length, 0);
    assert.equal(
      resultLibrary(f.s, f.owner.id, f.client.id, { folder: '교육', tag: '#팁' }).items.length,
      20
    );
  } finally {
    f.s.close();
  }
});
test('classification is scoped to assigned client, revoked access denied and unavailable candidates remain organized', () => {
  const f = setup();
  try {
    const id = f.add();
    const op = (actor: string, client = f.client.id) =>
      preparationAction(f.s, actor, {
        action: 'classify',
        clientId: client,
        itemId: id,
        version: 1,
        organization: { folder: '보관', tags: ['확인'] },
      });
    assert.throws(() => op(f.other.id), /NOT_FOUND/);
    assert.throws(() => op(f.owner.id, f.second.id), /NOT_FOUND/);
    const member = f.s.team.invite(f.owner.id, f.ed.email, 'editor', undefined, [f.client.id]);
    f.s.team.respond(f.ed.id, member.id, true, member.version);
    op(f.ed.id);
    f.s.team.remove(f.owner.id, member.id, f.s.team.overview(f.owner.id).members[0].version);
    assert.throws(() => op(f.ed.id), /NOT_FOUND/);
    f.s.delete(f.owner.id, f.project.id, 1);
    const v = resultLibrary(f.s, f.owner.id, f.client.id, {
      availability: 'unavailable',
      folder: '보관',
      tag: '확인',
    });
    assert.equal(v.items[0].project, null);
    assert.deepEqual(v.items[0].organization, { folder: '보관', tags: ['확인'] });
    f.p.classify(f.owner.id, f.client.id, id, 2, { folder: '', tags: [] });
    assert.equal(resultLibrary(f.s, f.owner.id, f.client.id, { folder: '' }).items.length, 1);
  } finally {
    f.s.close();
  }
});
test('invalid classification and filter input never change metadata; focused release permits only explicit action', () => {
  const f = setup();
  try {
    const id = f.add();
    for (const organization of [
      null,
      { folder: 'x', tags: [''] },
      { folder: 'x', tags: Array(9).fill('tag') },
      { folder: 'x'.repeat(81), tags: [] },
      { folder: 'x', tags: ['t'.repeat(33)] },
      { folder: 'x', tags: ['bad\u0000tag'] },
      { folder: 'x', tags: [], status: 'selected' },
    ])
      assert.throws(() => f.p.classify(f.owner.id, f.client.id, id, 1, organization));
    assert.equal(f.p.item(f.owner.id, f.client.id, id)!.version, 1);
    for (const input of [{ folder: 'x'.repeat(81) }, { tag: 'x'.repeat(33) }, { tag: '' }])
      assert.throws(() => resultLibrary(f.s, f.owner.id, f.client.id, input));
    assert.equal(releaseDenial('/api/cora/preparation', 'POST', { action: 'classify' }), null);
    assert.ok(releaseDenial('/api/cora/preparation', 'POST', { action: 'publish' }));
  } finally {
    f.s.close();
  }
});
