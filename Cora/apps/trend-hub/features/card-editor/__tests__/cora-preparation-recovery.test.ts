import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { DraftRecovery } from '@/features/card-editor/services/recovery';
import { defaults } from '@/features/planning/services/preparation-model';
import {
  validateRecovery,
  type PreparationRecovery,
} from '@/features/card-editor/utils/recovery-model';
import {
  preparationModules,
  preparationAction,
  preparationState,
  prepareBatch,
} from '@/features/planning/services/preparation-service';
import { studioEntry, studioLink } from '@/lib/navigation/workspace-links';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
const brand = {
  name: '합성 브랜드',
  audience: '독자',
  goal: '원문 소개',
  voice: '담백',
  visualRules: '여백',
  pillars: '독서',
  avoid: '성장 보장',
  accent: '#205b4a',
};
function fixture() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@prep-recovery.test', 'synthetic-password'),
    editor = s.signup('editor@prep-recovery.test', 'synthetic-password'),
    other = s.signup('other@prep-recovery.test', 'synthetic-password'),
    c = s.clients.save(owner.id, brand);
  preparationModules(s);
  const recovery = s.module('recovery', db => new DraftRecovery(db));
  const payload: PreparationRecovery = {
    kind: 'preparation',
    clientId: c.id,
    brand: { ...brand, voice: '미저장 말투' },
    brandVersion: c.version,
    profileVersion: 0,
    settings: { ...defaults, material: '미저장 사실 자료', count: 0 },
    source: { title: '작성 중 자료', text: '원문 사실', url: 'https://example' },
    edit: null,
    note: '다음 수정 요청',
    target: 'first',
    scope: 'content',
  };
  return { s, owner, editor, other, c, recovery, payload };
}
test('old candidate recovery beyond300 retains its base, focused current version and CAS until explicit fresh editing', () => {
  const f = fixture();
  try {
    const p = preparationModules(f.s).p,
      project = f.s.save(f.owner.id, {
        ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
        clientId: f.c.id,
      })!;
    const run = p.reserve(f.owner.id, f.c.id, 'manual-fixture', 'batch', {}, Date.now());
    p.finish(f.owner.id, run.id, 'succeeded', '', {}, Date.now());
    const item = p.addItem(
      f.owner.id,
      f.c.id,
      run.id,
      project.id,
      { title: 'old', reason: 'fixture', sourceIds: [] },
      Date.now()
    );
    const newer = p.reserve(f.owner.id, f.c.id, 'newer-fixture', 'batch', {}, Date.now());
    p.finish(f.owner.id, newer.id, 'succeeded', '', {}, Date.now());
    for (let i = 0; i < 305; i++)
      p.addItem(
        f.owner.id,
        f.c.id,
        newer.id,
        project.id,
        { title: 'new ' + i, reason: 'fixture', sourceIds: [] },
        Date.now()
      );
    assert.equal(
      preparationState(f.s, f.owner.id, f.c.id).items.some(i => i.id === item),
      false
    );
    const id = randomUUID(),
      payload = {
        ...f.payload,
        edit: {
          itemId: item,
          projectId: project.id,
          version: 1,
          draft: { ...project, caption: '미저장 복구 문장' },
        },
      };
    f.recovery.put(f.owner.id, id, null, payload);
    f.s.save(f.owner.id, { ...project, caption: '다른 창에서 저장' }, project.id, 1);
    const recovered = f.recovery.get(f.owner.id, id).payload;
    if (recovered.kind !== 'preparation' || !recovered.edit) throw new Error();
    const current = preparationState(f.s, f.owner.id, f.c.id, Date.now(), item).items.find(
      i => i.id === item
    )!.project!;
    assert.equal(current.version, 2);
    assert.equal(recovered.edit.version, 1);
    assert.equal(recovered.edit.draft.caption, '미저장 복구 문장');
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'edit',
          clientId: f.c.id,
          itemId: item,
          version: 1,
          patch: { caption: recovered.edit!.draft.caption },
        }),
      /CONFLICT/
    );
    assert.equal(f.s.get(f.owner.id, project.id)!.caption, '다른 창에서 저장');
    assert.equal(f.recovery.get(f.owner.id, id).version, 1);
    preparationAction(f.s, f.owner.id, {
      action: 'edit',
      clientId: f.c.id,
      itemId: item,
      version: current.version,
      patch: { caption: '현재본에서 직접 편집' },
    });
    assert.equal(f.s.get(f.owner.id, project.id)!.version, 3);
    assert.equal(f.recovery.get(f.owner.id, id).version, 1);
  } finally {
    f.s.close();
  }
});
test('partial brand, production, material and feedback checkpoint cannot trigger production, mutate rules, or retain forged owner fields', () => {
  const f = fixture();
  try {
    const out = f.recovery.put(f.owner.id, randomUUID(), null, {
      ...f.payload,
      ownerId: f.other.id,
      confirmAutomatic: true,
    });
    assert.equal(out.kind, 'preparation');
    if (out.payload.kind !== 'preparation') throw new Error();
    assert.equal(out.payload.settings.count, 0);
    assert.equal(out.payload.source.url, 'https://example');
    assert.equal('ownerId' in out.payload, false);
    assert.equal('confirmAutomatic' in out.payload, false);
    assert.equal(f.s.clients.get(f.owner.id, f.c.id)?.voice, '담백');
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).runs.length, 0);
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).profile.version, 0);
    assert.throws(() => validateRecovery({ ...f.payload, note: 'x'.repeat(2001) }));
    assert.throws(() => validateRecovery({ ...f.payload, settings: { ...defaults, count: -1 } }));
  } finally {
    f.s.close();
  }
});
test('preparation checkpoints honor client editor revocation on list/read/write and deny foreign accounts', () => {
  const f = fixture();
  try {
    const m = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]),
      active = f.s.team.respond(f.editor.id, m.id, true, m.version),
      id = randomUUID();
    f.recovery.put(f.editor.id, id, null, f.payload);
    assert.throws(() => f.recovery.put(f.other.id, randomUUID(), null, f.payload), /NOT_FOUND/);
    f.s.team.remove(f.owner.id, active.id, active.version);
    assert.equal(f.recovery.list(f.editor.id).length, 0);
    assert.throws(() => f.recovery.get(f.editor.id, id), /NOT_FOUND/);
    assert.throws(() => f.recovery.put(f.editor.id, id, 1, f.payload), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('saved item identity is checked; recovery retains stale base version and never overwrites a new manual revision', async () => {
  const f = fixture();
  try {
    preparationAction(f.s, f.owner.id, {
      action: 'settings',
      clientId: f.c.id,
      version: 0,
      settings: {
        ...defaults,
        material: '합성 독서 모임에서 읽은 문장을 공유합니다.',
        count: 1,
        slideCount: 2,
      },
    });
    await prepareBatch(f.s, f.owner.id, f.c.id, 'fixture', {
      generate: async () => ({
        text: JSON.stringify({
          candidates: [
            {
              title: '독서 모임',
              reason: '자료 소개',
              sourceIds: ['brief'],
              slides: [
                { headline: '읽은 문장', body: '함께 공유합니다.' },
                { headline: '다음 이야기', body: '독서 모임입니다.' },
              ],
              caption: '모임 안내',
            },
          ],
        }),
        provider: 'contract',
        model: 'fixture',
        cost: null,
      }),
    });
    const item = preparationState(f.s, f.owner.id, f.c.id).items[0],
      p = item.project!;
    const payload = {
      ...f.payload,
      settings: { ...defaults },
      edit: {
        itemId: item.id,
        projectId: p.id,
        version: p.version,
        draft: { ...p, caption: '복구 캡션' },
      },
    };
    const id = randomUUID();
    f.recovery.put(f.owner.id, id, null, payload);
    assert.throws(
      () =>
        f.recovery.put(f.owner.id, randomUUID(), null, {
          ...payload,
          edit: { ...payload.edit, itemId: randomUUID() },
        }),
      /NOT_FOUND/
    );
    f.s.save(f.owner.id, { ...p, caption: '다른 창의 저장' }, p.id, p.version);
    const restored = f.recovery.get(f.owner.id, id).payload;
    if (restored.kind !== 'preparation' || !restored.edit) throw new Error();
    assert.equal(restored.edit.version, 1);
    assert.throws(
      () =>
        preparationAction(f.s, f.owner.id, {
          action: 'edit',
          clientId: f.c.id,
          itemId: item.id,
          version: restored.edit!.version,
          patch: { caption: restored.edit!.draft.caption },
        }),
      /CONFLICT/
    );
    assert.equal(f.s.get(f.owner.id, p.id)?.caption, '다른 창의 저장');
    const b = f.s.clients.save(f.owner.id, { ...brand, name: '다른 고객사' });
    f.s.save(f.owner.id, { ...p, clientId: b.id }, p.id, 2);
    assert.throws(() => f.recovery.get(f.owner.id, id), /NOT_FOUND/);
  } finally {
    f.s.close();
  }
});
test('studio links encode canonical IDs and reject malformed identities or hidden modules', () => {
  const clientId = randomUUID(),
    projectId = randomUUID();
  assert.deepEqual(studioEntry(studioLink({ clientId, projectId }).split('?')[1]), {
    clientId,
    projectId,
    view: 'clients',
    hasEntry: true,
  });
  assert.equal(studioEntry('?clientId=' + clientId + '&view=library').view, 'library');
  assert.throws(() => studioEntry('?clientId=' + clientId + '&view=ads'));
  assert.throws(() => studioEntry('?clientId=another-client'));
  assert.throws(() => studioEntry('?view=loop'));
  assert.equal(studioLink({ clientId: 'bad', view: 'loop' }), '/studio');
});

test('client reassignment does not expose the previous customer’s revision to the new client editor', async () => {
  const { listRevisions, restoreRevision } = await import('@/features/card-editor/utils/revisions');
  const { outline, ideasFor, sampleBrief } = await import('@/features/card-editor/utils/model');
  const f = fixture();
  try {
    const b = f.s.clients.save(f.owner.id, { ...brand, name: '새 고객사' }),
      draft = { ...outline(sampleBrief, ideasFor(sampleBrief)[0]), clientId: f.c.id },
      p = f.s.save(f.owner.id, draft)!;
    f.s.save(f.owner.id, { ...draft, clientId: b.id, caption: '새 고객사 자료' }, p.id, 1);
    const m = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [b.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    assert.deepEqual(
      listRevisions(f.s, f.editor.id, p.id).map(r => r.version),
      [2]
    );
    assert.throws(() => restoreRevision(f.s, f.editor.id, p.id, 1, 2), /NOT_FOUND/);
    assert.equal(restoreRevision(f.s, f.editor.id, p.id, 2, 2).draft.caption, '새 고객사 자료');
    assert.equal(listRevisions(f.s, f.owner.id, p.id).length, 2);
    assert.equal(restoreRevision(f.s, f.owner.id, p.id, 1, 2).draft.clientId, f.c.id);
  } finally {
    f.s.close();
  }
});

test('a prepared project reassigned to another client cannot leak through its former inbox, feedback, edit, AI request or inventory', async () => {
  const { revisePrepared } = await import('@/features/planning/services/preparation-service');
  const f = fixture();
  try {
    preparationAction(f.s, f.owner.id, {
      action: 'settings',
      clientId: f.c.id,
      version: 0,
      settings: {
        ...defaults,
        material: '합성 독서 모임에서 문장을 공유합니다.',
        count: 1,
        slideCount: 2,
      },
    });
    await prepareBatch(f.s, f.owner.id, f.c.id, 'fixture', {
      generate: async () => ({
        text: JSON.stringify({
          candidates: [
            {
              title: '자료 소개',
              reason: '제공 사실',
              sourceIds: ['brief'],
              slides: [
                { headline: '함께 읽기', body: '읽은 문장 공유' },
                { headline: '다음 이야기', body: '독서 모임' },
              ],
              caption: '자료 안내',
            },
          ],
        }),
        provider: 'contract',
        model: 'fixture',
        cost: null,
      }),
    });
    const item = preparationState(f.s, f.owner.id, f.c.id).items[0],
      p = item.project!,
      b = f.s.clients.save(f.owner.id, { ...brand, name: '다른 고객사' }),
      m = f.s.team.invite(f.owner.id, f.editor.email, 'editor', [], [f.c.id]);
    f.s.team.respond(f.editor.id, m.id, true, m.version);
    f.s.save(
      f.owner.id,
      { ...p, clientId: b.id, brandRules: undefined, caption: 'B고객사 전용 비공개 내용' },
      p.id,
      p.version
    );
    const state = preparationState(f.s, f.editor.id, f.c.id);
    assert.equal(state.items[0].project, null);
    assert.equal(state.backlog, 0);
    assert.doesNotMatch(JSON.stringify(state), /B고객사 전용 비공개 내용/);
    for (const actor of [f.owner.id, f.editor.id]) {
      assert.throws(
        () =>
          preparationAction(f.s, actor, {
            action: 'feedback',
            clientId: f.c.id,
            itemId: item.id,
            version: 2,
            scope: 'content',
            target: 'caption',
            note: '이전 고객사의 요청',
          }),
        /NOT_FOUND/
      );
      assert.throws(
        () =>
          preparationAction(f.s, actor, {
            action: 'edit',
            clientId: f.c.id,
            itemId: item.id,
            version: 2,
            patch: { caption: '이전 고객사의 덮어쓰기' },
          }),
        /NOT_FOUND/
      );
    }
    let calls = 0;
    await assert.rejects(
      revisePrepared(
        f.s,
        f.editor.id,
        f.c.id,
        {
          itemId: item.id,
          version: 2,
          target: 'caption',
          scope: 'content',
          note: '이전 고객사의 요청',
          requestKey: 'blocked-reassignment',
        },
        {
          generate: async () => {
            calls++;
            throw new Error('must not call');
          },
        }
      ),
      /NOT_FOUND/
    );
    assert.equal(calls, 0);
    assert.equal(f.s.get(f.owner.id, p.id)?.caption, 'B고객사 전용 비공개 내용');
    assert.equal(preparationState(f.s, f.owner.id, f.c.id).calls, 1);
  } finally {
    f.s.close();
  }
});
