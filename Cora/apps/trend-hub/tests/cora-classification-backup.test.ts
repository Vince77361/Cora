import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  classificationBackup,
  parseClassificationBackup,
  saveClassification,
  ClassificationCheckpointError,
} from '../lib/cora/classification-backup';
import { CoraStore } from '../lib/cora/store';
import { DraftRecovery } from '../lib/cora/recovery';
import { outline, sampleBrief, ideasFor } from '../lib/cora/model';
import { preparationModules, preparationState } from '../lib/cora/preparation-service';
const actor = randomUUID(),
  clientId = randomUUID(),
  payload = {
    kind: 'classification' as const,
    clientId,
    itemId: randomUUID(),
    version: 1,
    title: '합성 후보',
    brand: '합성 브랜드',
    folder: ' 미완성 ',
    tagsText: '첫 태그\n\n' + Array(9).fill('아직 미완성').join('\n'),
  };
test('classification local backup preserves unfinished text, strips unrelated fields and rejects wrong actor/client/format/size', () => {
  const raw = classificationBackup(actor, {
    ...payload,
    ...{ secret: 'never', ownerId: 'forged' },
  });
  assert.deepEqual(parseClassificationBackup(raw, actor, clientId), payload);
  assert.doesNotMatch(raw, /never|ownerId/);
  for (const [text, a, c] of [
    [raw, randomUUID(), clientId],
    [raw, actor, randomUUID()],
    ['{bad', actor, clientId],
    ['x'.repeat(16001), actor, clientId],
    [JSON.stringify({ ...JSON.parse(raw), schema: 2 }), actor, clientId],
    [JSON.stringify({ ...JSON.parse(raw), unexpected: true }), actor, clientId],
    [JSON.stringify({ ...JSON.parse(raw), payload: { ...payload, version: 0 } }), actor, clientId],
    [
      JSON.stringify({
        ...JSON.parse(raw),
        payload: { kind: 'brief', brief: sampleBrief, clientId },
      }),
      actor,
      clientId,
    ],
  ])
    assert.throws(() => parseClassificationBackup(text, a, c));
});
test('checkpoint failure does not classify automatically; explicit fallback performs one guarded save', async () => {
  let calls = 0,
    cleanup = 0;
  const checkpoint = async () => {
      throw new Error('quota');
    },
    classify = async () => {
      calls++;
    },
    after = async () => {
      cleanup++;
    };
  await assert.rejects(
    saveClassification(checkpoint, classify, after),
    ClassificationCheckpointError
  );
  assert.equal(calls, 0);
  assert.equal(cleanup, 0);
  await saveClassification(checkpoint, classify, after, true);
  assert.equal(calls, 1);
  assert.equal(cleanup, 1);
});
test('classify conflict/network failures never trigger retry, cleanup or checkpoint fallback', async () => {
  for (const error of [new Error('CONFLICT'), new Error('network'), new Error('NOT_FOUND')]) {
    let checkpoints = 0,
      calls = 0,
      cleanup = 0;
    const checkpoint = async () => {
        checkpoints++;
      },
      classify = async () => {
        calls++;
        throw error;
      };
    await assert.rejects(
      saveClassification(checkpoint, classify, async () => {
        cleanup++;
      }),
      e => e === error
    );
    assert.equal(checkpoints, 1);
    assert.equal(calls, 1);
    assert.equal(cleanup, 0);
  }
});
function setup() {
  const s = new CoraStore(':memory:'),
    owner = s.signup('owner@backup.test', 'synthetic-password'),
    other = s.signup('other@backup.test', 'synthetic-password'),
    client = s.clients.save(owner.id, { name: '합성 백업 브랜드', accent: '#205b4a' }),
    p = preparationModules(s).p,
    project = s.save(owner.id, {
      ...outline(sampleBrief, ideasFor(sampleBrief)[0]),
      clientId: client.id,
    })!,
    run = p.reserve(owner.id, client.id, 'synthetic', 'batch', {}, Date.now());
  p.finish(owner.id, run.id, 'succeeded', '', {}, Date.now());
  const item = p.addItem(
      owner.id,
      client.id,
      run.id,
      project.id,
      { title: '후보', reason: '검수', sourceIds: [] },
      Date.now()
    ),
    r = s.module('recovery', db => new DraftRecovery(db)),
    draft = { ...payload, clientId: client.id, itemId: item };
  return { s, owner, other, client, p, project, item, r, draft };
}
test('full recovery quota does not block explicit candidate save or change unrelated drafts/content', async () => {
  const f = setup();
  try {
    for (let i = 0; i < 30; i++)
      f.r.put(f.owner.id, randomUUID(), null, { kind: 'brief', brief: sampleBrief });
    const before = f.r.list(f.owner.id),
      content = f.s.get(f.owner.id, f.project.id);
    const checkpoint = async () => {
        f.r.put(f.owner.id, randomUUID(), null, f.draft);
      },
      classify = async () => {
        f.p.classify(f.owner.id, f.client.id, f.item, 1, { folder: '완성', tags: ['교육'] });
      };
    await assert.rejects(
      saveClassification(checkpoint, classify, async () => {}),
      ClassificationCheckpointError
    );
    assert.equal(f.p.item(f.owner.id, f.client.id, f.item)!.version, 1);
    const local = parseClassificationBackup(
      classificationBackup(f.owner.id, f.draft),
      f.owner.id,
      f.client.id
    );
    assert.equal(local.version, 1);
    await saveClassification(checkpoint, classify, async () => {}, true);
    assert.equal(f.p.item(f.owner.id, f.client.id, f.item)!.version, 2);
    assert.deepEqual(f.r.list(f.owner.id), before);
    assert.deepEqual(f.s.get(f.owner.id, f.project.id), content);
  } finally {
    f.s.close();
  }
});
test('local import is read-only; original version and authenticated candidate checks still prevent stale/forged writes', async () => {
  const f = setup();
  try {
    const before = preparationState(f.s, f.owner.id, f.client.id),
      raw = classificationBackup(f.owner.id, f.draft),
      local = parseClassificationBackup(raw, f.owner.id, f.client.id);
    assert.deepEqual(preparationState(f.s, f.owner.id, f.client.id), before);
    f.p.classify(f.owner.id, f.client.id, f.item, 1, { folder: '최신', tags: ['최신'] });
    await assert.rejects(
      saveClassification(
        async () => {},
        async () => {
          f.p.classify(f.owner.id, f.client.id, local.itemId, local.version, {
            folder: '이전 입력',
            tags: [],
          });
        },
        async () => {},
        true
      ),
      /CONFLICT/
    );
    // Forging the file's actor cannot grant server access to a private candidate.
    const forged = parseClassificationBackup(
      classificationBackup(f.other.id, local),
      f.other.id,
      f.client.id
    );
    assert.throws(
      () => preparationState(f.s, f.other.id, forged.clientId, Date.now(), forged.itemId),
      /NOT_FOUND/
    );
    assert.equal(f.p.item(f.owner.id, f.client.id, f.item)!.organization.folder, '최신');
  } finally {
    f.s.close();
  }
});
