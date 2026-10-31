import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CoraStore } from '@/lib/db/store';
import { DraftRecovery } from '@/features/card-editor/services/recovery';
import { AccountService } from '@/features/auth/services/account';
import { validateRecovery } from '@/features/card-editor/utils/recovery-model';
import {
  preparationModules,
  preparationState,
  preparationAction,
} from '@/features/planning/services/preparation-service';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@classification.test', 'synthetic-password'),
    editor = s.signup('editor@classification.test', 'synthetic-password'),
    other = s.signup('other@classification.test', 'synthetic-password');
  const client = s.clients.save(owner.id, { name: '합성 브랜드', accent: '#205b4a' }),
    second = s.clients.save(owner.id, { name: '다른 브랜드', accent: '#205b4a' }),
    project = s.save(owner.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: client.id,
    })!,
    p = preparationModules(s).p;
  const run = p.reserve(owner.id, client.id, 'synthetic', 'batch', {}, Date.now());
  p.finish(owner.id, run.id, 'succeeded', '', {}, Date.now());
  const add = () =>
      p.addItem(
        owner.id,
        client.id,
        run.id,
        project.id,
        { title: '합성 후보', reason: '기능 검수', sourceIds: [] },
        Date.now()
      ),
    itemId = add(),
    r = s.module('recovery', db => new DraftRecovery(db)),
    a = s.module('account', db => new AccountService(db));
  const payload = {
    kind: 'classification' as const,
    clientId: client.id,
    itemId,
    version: 1,
    title: '합성 후보',
    brand: client.name,
    folder: ' 미완성 폴더 ',
    tagsText: '첫 태그\n\n' + Array(9).fill('아직 정리 중').join('\n'),
  };
  return { s, owner, editor, other, client, second, project, p, add, r, a, payload };
}
test('unfinished classification checkpoints preserve exact input without saving candidate or content', () => {
  const f = setup();
  try {
    const before = preparationState(f.s, f.owner.id, f.client.id),
      project = f.s.get(f.owner.id, f.project.id),
      id = randomUUID();
    const saved = f.r.put(f.owner.id, id, null, {
      ...f.payload,
      ownerId: 'forged',
      status: 'selected',
    });
    assert.deepEqual(saved.payload, f.payload);
    assert.equal(saved.clientId, f.client.id);
    assert.deepEqual(preparationState(f.s, f.owner.id, f.client.id), before);
    assert.deepEqual(f.s.get(f.owner.id, f.project.id), project);
    assert.throws(() =>
      preparationAction(f.s, f.owner.id, {
        action: 'classify',
        clientId: f.client.id,
        itemId: f.payload.itemId,
        version: 1,
        organization: { folder: f.payload.folder, tags: f.payload.tagsText.split('\n') },
      })
    );
    assert.deepEqual(f.r.get(f.owner.id, id).payload, f.payload);
    assert.equal(f.p.item(f.owner.id, f.client.id, f.payload.itemId)!.version, 1);
  } finally {
    f.s.close();
  }
});
test('classification checkpoint rejects invalid identifiers and overlong partial input', () => {
  const f = setup();
  try {
    for (const patch of [
      { clientId: 'bad' },
      { itemId: randomUUID(), version: 0 },
      { version: 1.1 },
      { folder: 'x'.repeat(81) },
      { tagsText: 'x'.repeat(2001) },
      { title: 'x'.repeat(201) },
      { brand: 'x'.repeat(81) },
    ])
      assert.throws(() => validateRecovery({ ...f.payload, ...patch }));
    assert.throws(
      () => f.r.put(f.owner.id, randomUUID(), null, { ...f.payload, itemId: randomUUID() }),
      /NOT_FOUND/
    );
    assert.throws(
      () => f.r.put(f.owner.id, randomUUID(), null, { ...f.payload, clientId: f.second.id }),
      /NOT_FOUND/
    );
  } finally {
    f.s.close();
  }
});
test('restoring stale candidate version never overwrites a newer classification', () => {
  const f = setup();
  try {
    const id = randomUUID();
    f.r.put(f.owner.id, id, null, f.payload);
    f.p.classify(f.owner.id, f.client.id, f.payload.itemId, 1, {
      folder: '최신 분류',
      tags: ['최신'],
    });
    const restored = f.r.get(f.owner.id, id).payload;
    assert.equal(restored.kind, 'classification');
    if (restored.kind !== 'classification') throw new Error('wrong kind');
    assert.equal(restored.version, 1);
    assert.throws(
      () =>
        f.p.classify(f.owner.id, f.client.id, restored.itemId, restored.version, {
          folder: restored.folder,
          tags: ['정리 완료'],
        }),
      /CONFLICT/
    );
    assert.deepEqual(f.p.item(f.owner.id, f.client.id, restored.itemId)!.organization, {
      folder: '최신 분류',
      tags: ['최신'],
    });
    assert.equal(f.r.list(f.owner.id).length, 1);
  } finally {
    f.s.close();
  }
});
test('client grants and private ownership apply to classification reads, writes and export after revocation', () => {
  const f = setup();
  try {
    const member = f.s.team.invite(f.owner.id, f.editor.email, 'editor', undefined, [f.client.id]),
      active = f.s.team.respond(f.editor.id, member.id, true, member.version),
      id = randomUUID();
    f.r.put(f.editor.id, id, null, f.payload);
    assert.equal(f.r.list(f.editor.id)[0].clientId, f.client.id);
    assert.ok(f.a.export(f.editor.id).tables.recovery_drafts);
    assert.throws(() => f.r.get(f.owner.id, id), /NOT_FOUND/);
    assert.throws(() => f.r.put(f.other.id, randomUUID(), null, f.payload), /NOT_FOUND/);
    f.s.team.remove(f.owner.id, active.id, active.version);
    assert.equal(f.r.list(f.editor.id).length, 0);
    assert.throws(() => f.r.get(f.editor.id, id), /NOT_FOUND/);
    assert.throws(() => f.r.put(f.editor.id, id, 1, f.payload), /NOT_FOUND/);
    assert.equal(f.a.export(f.editor.id).tables.recovery_drafts, undefined);
  } finally {
    f.s.close();
  }
});
test('metadata checkpoints survive project move/deletion and focused old candidate reads without foreign content', () => {
  const f = setup();
  try {
    const id = randomUUID();
    f.r.put(f.owner.id, id, null, f.payload);
    f.s.save(
      f.owner.id,
      { ...f.s.get(f.owner.id, f.project.id)!, clientId: f.second.id, caption: 'FOREIGN_SENTINEL' },
      f.project.id,
      1
    );
    for (let i = 0; i < 301; i++) f.add();
    const v = preparationState(f.s, f.owner.id, f.client.id, Date.now(), f.payload.itemId);
    assert.equal(v.items.find(i => i.id === f.payload.itemId)!.project, null);
    assert.doesNotMatch(JSON.stringify(v.items), /FOREIGN_SENTINEL/);
    assert.equal(f.r.get(f.owner.id, id).payload.kind, 'classification');
    f.s.delete(f.owner.id, f.project.id, 2);
    assert.equal(f.r.get(f.owner.id, id).payload.kind, 'classification');
  } finally {
    f.s.close();
  }
});
test('classification draft CAS and tombstones preserve independent preparation recovery', () => {
  const f = setup();
  try {
    const a = randomUUID(),
      b = randomUUID();
    f.r.put(f.owner.id, a, null, f.payload);
    f.r.put(f.owner.id, b, null, {
      kind: 'brief',
      clientId: f.client.id,
      brief: { ...sampleBrief, material: '다른 초안' },
    });
    f.r.put(f.owner.id, a, 1, { ...f.payload, tagsText: '정리 완료' });
    assert.throws(() => f.r.put(f.owner.id, a, 1, f.payload), /CONFLICT/);
    f.r.clear(f.owner.id, a, 2);
    assert.throws(() => f.r.put(f.owner.id, a, null, f.payload), /NOT_FOUND/);
    assert.equal(f.r.get(f.owner.id, b).payload.kind, 'brief');
  } finally {
    f.s.close();
  }
});
