import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPreparationSelection } from '../lib/cora/preparation-selection';
const item = { id: 'candidate', project: { version: 2, idea: 'current' } };
type Item = { id: string; project: typeof item.project | null };
test('opening refreshes the server copy after checkpoint and applies its current version', async () => {
  const order: string[] = [];
  let applied: Item | undefined;
  await openPreparationSelection({
    itemId: 'candidate',
    checkpoint: async () => {
      order.push('checkpoint');
    },
    read: async () => {
      order.push('read');
      return { items: [{ id: 'other', project: null }, item] };
    },
    isCurrent: () => true,
    apply: i => {
      applied = i;
      order.push('apply');
    },
  });
  assert.deepEqual(order, ['checkpoint', 'read', 'apply']);
  assert.equal(applied, item);
  assert.equal(applied?.project?.version, 2);
});
test('failed checkpoint preserves the old input and prevents a new read', async () => {
  let reads = 0;
  await assert.rejects(
    openPreparationSelection({
      itemId: 'candidate',
      checkpoint: async () => {
        throw Error('recovery failed');
      },
      read: async () => {
        reads++;
        return { items: [item] };
      },
      isCurrent: () => true,
      apply: () => assert.fail('must preserve input'),
    }),
    /recovery failed/
  );
  assert.equal(reads, 0);
});
test('scope changed during checkpoint prevents the read', async () => {
  let current = true,
    reads = 0;
  assert.equal(
    await openPreparationSelection({
      itemId: 'candidate',
      checkpoint: async () => {
        current = false;
      },
      read: async () => {
        reads++;
        return { items: [item] };
      },
      isCurrent: () => current,
      apply: () => assert.fail('old scope'),
    }),
    false
  );
  assert.equal(reads, 0);
});
test('late response after identity or brand changes never replaces the edit', async () => {
  let resolve!: (value: { items: (typeof item)[] }) => void,
    current = true;
  const response = new Promise<{ items: (typeof item)[] }>(r => {
    resolve = r;
  });
  const result = openPreparationSelection({
    itemId: 'candidate',
    checkpoint: async () => {},
    read: () => response,
    isCurrent: () => current,
    apply: () => assert.fail('late response'),
  });
  await Promise.resolve();
  current = false;
  resolve({ items: [item] });
  assert.equal(await result, false);
});
test('deleted or moved content in the new snapshot does not open the stale list item', async () => {
  for (const items of [
    [],
    [{ id: 'candidate', project: null }],
    [{ ...item, id: 'different' }],
  ] as Item[][])
    await assert.rejects(
      openPreparationSelection({
        itemId: 'candidate',
        checkpoint: async () => {},
        read: async () => ({ items }),
        isCurrent: () => true,
        apply: () => assert.fail('unavailable'),
      }),
      /열 수 없습니다/
    );
});
test('failed authoritative read preserves the previous edit without retry', async () => {
  let reads = 0;
  await assert.rejects(
    openPreparationSelection({
      itemId: 'candidate',
      checkpoint: async () => {},
      read: async () => {
        reads++;
        throw Error('permission revoked');
      },
      isCurrent: () => true,
      apply: () => assert.fail('failed read'),
    }),
    /permission revoked/
  );
  assert.equal(reads, 1);
});
