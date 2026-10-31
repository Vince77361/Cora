import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CoraStore } from '../lib/cora/store';
test('Store module registry creates a feature module once per store and exposes email lookup', () => {
  const s = new CoraStore(':memory:');
  try {
    let n = 0;
    const a = s.module('x', db => {
      n++;
      db.exec('CREATE TABLE IF NOT EXISTS module_probe(id TEXT)');
      return { db };
    });
    const b = s.module('x', () => {
      n++;
      return { db: null };
    });
    assert.equal(a, b);
    assert.equal(n, 1);
    const u = s.signup('Module@Example.test'.toLowerCase(), 'password123');
    assert.equal(s.userIdByEmail(' module@example.test '), u.id);
    assert.equal(s.userIdByEmail('none@example.test'), null);
  } finally {
    s.close();
  }
});
