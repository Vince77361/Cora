import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { workspaceClientEntry, workspaceClientQuery } from '@/lib/navigation/workspace-links';

test('workspace deep link chooses the authorized customer, independent of list order', () => {
  const first = { id: randomUUID() },
    target = { id: randomUUID() };
  for (const rows of [
    [first, target],
    [target, first],
  ])
    assert.deepEqual(workspaceClientEntry(rows, '?clientId=' + target.id + '&tab=executions'), {
      clientId: target.id,
      message: '',
    });
});
test('absent client link keeps default/new-customer entry and ignores unrelated parameters', () => {
  const first = { id: randomUUID() };
  assert.deepEqual(workspaceClientEntry([first], '?tab=campaign'), {
    clientId: first.id,
    message: '',
  });
  assert.deepEqual(workspaceClientEntry([], ''), { clientId: '', message: '' });
});
test('unavailable or revoked customer link never falls back to another customer', () => {
  const first = { id: randomUUID() },
    revoked = randomUUID();
  for (const rows of [[first], []]) {
    const result = workspaceClientEntry(rows, '?clientId=' + revoked);
    assert.equal(result.clientId, '');
    assert.match(result.message, /직접 선택/);
  }
});
test('empty, malformed and duplicated customer links do not bypass membership', () => {
  const first = { id: randomUUID() };
  for (const query of [
    '?clientId=',
    '?clientId=bad',
    '?clientId=%20' + first.id,
    '?clientId=bad&clientId=' + first.id,
  ]) {
    const result = workspaceClientEntry([first], query);
    assert.equal(result.clientId, '');
    assert.ok(result.message);
  }
});
test('client navigation preserves the tab and exact plan only within the same customer', () => {
  const client = randomUUID(),
    other = randomUUID(),
    plan = randomUUID(),
    query = '?clientId=' + client + '&tab=campaign&planId=' + plan + '&planVersion=2';
  const same = new URLSearchParams(workspaceClientQuery(query, client));
  assert.equal(same.get('planId'), plan);
  assert.equal(same.get('planVersion'), '2');
  const changed = new URLSearchParams(workspaceClientQuery(query, other));
  assert.equal(changed.get('clientId'), other);
  assert.equal(changed.get('tab'), 'campaign');
  assert.equal(changed.has('planId'), false);
  assert.equal(changed.has('planVersion'), false);
  assert.equal(
    workspaceClientEntry([{ id: client }, { id: other }], changed.toString()).clientId,
    other
  );
  assert.throws(() => workspaceClientQuery(query, ''));
});
