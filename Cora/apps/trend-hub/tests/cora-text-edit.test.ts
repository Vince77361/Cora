import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
test('Text edits preserve metadata and reject stale, foreign and non-text assets', () => {
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('edit-a@example.test', 'password-123'),
      b = s.signup('edit-b@example.test', 'password-123'),
      item = s.addItem(a.id, 'blog', 'Test', {
        text: 'original',
        source: 'source facts',
        provider: 'test',
      });
    const edited = s.editItemText(a.id, item.id, 'original', 'changed');
    assert.equal(edited.id, item.id);
    assert.equal(edited.data.source, 'source facts');
    assert.equal(edited.data.humanEdited, true);
    assert.equal(s.items(a.id).length, 1);
    assert.throws(() => s.editItemText(a.id, item.id, 'original', 'stale overwrite'), /CONFLICT/);
    assert.throws(() => s.editItemText(b.id, item.id, 'changed', 'attack'), /NOT_FOUND/);
    assert.equal(s.item(a.id, item.id)?.data.text, 'changed');
    const analysis = s.addItem(a.id, 'analysis', 'analysis', { text: 'x' });
    assert.throws(() => s.editItemText(a.id, analysis.id, 'x', 'fake analysis'), /NOT_FOUND/);
  } finally {
    s.close();
  }
});
