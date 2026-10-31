import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { store } from '../lib/cora/store';
import { POST } from '../app/api/cora/platform-knowledge/route';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-file-actor-'));
process.env.CORA_DATA_DIR = dir;
const s = store(),
  db = s.module('file-actor-test', d => d);
after(() => {
  s.close();
  rmSync(dir, { recursive: true, force: true });
});
function req(token: string, actorId: unknown) {
  return new NextRequest('http://localhost:3212/api/cora/platform-knowledge', {
    method: 'POST',
    headers: {
      host: 'localhost:3212',
      origin: 'http://localhost:3212',
      'content-type': 'application/json',
      cookie: 'cora_session=' + token,
    },
    body: JSON.stringify({
      action: 'file',
      actorId,
      brand: 'B',
      name: 'facts.md',
      content: '계정 선택 때의 원문',
    }),
  });
}
test('selected file actor cannot switch to another cookie before request starts; no first knowledge DDL', async () => {
  const a = s.signup('file-a@example.test', 'synthetic-password'),
    b = s.signup('file-b@example.test', 'synthetic-password'),
    token = s.createSession(b.id);
  const before = db
    .prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name')
    .all();
  for (const actor of [a.id, '', null, 7]) {
    const result = await POST(req(token, actor));
    assert.equal(result.status, 401);
    assert.deepEqual(
      db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all(),
      before
    );
  }
});
test('same selected actor and legacy file request remain permitted', async () => {
  const a = s.signup('file-c@example.test', 'synthetic-password'),
    token = s.createSession(a.id);
  for (const actor of [a.id, undefined]) {
    const result = await POST(req(token, actor));
    assert.equal(result.status, 201);
    const v = await result.json();
    assert.equal(v.source.preview, '계정 선택 때의 원문');
  }
  assert.equal(
    (
      db.prepare('SELECT COUNT(*) n FROM knowledge_sources WHERE user_id=?').get(a.id) as {
        n: number;
      }
    ).n,
    2
  );
});
