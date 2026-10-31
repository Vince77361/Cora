import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { store } from '../lib/cora/store';
import { knowledge } from '../lib/cora/platform/knowledge';
import { POST } from '../app/api/cora/platform-knowledge/route';
const dir = mkdtempSync(path.join(os.tmpdir(), 'cora-command-actor-'));
process.env.CORA_DATA_DIR = dir;
const s = store(),
  db = s.module('command-actor-test', d => d);
after(() => {
  s.close();
  rmSync(dir, { recursive: true, force: true });
});
const a = s.signup('command-a@example.test', 'synthetic-password'),
  b = s.signup('command-b@example.test', 'synthetic-password'),
  token = s.createSession(b.id);
function req(payload: Record<string, unknown>) {
  return new NextRequest('http://localhost:3212/api/cora/platform-knowledge', {
    method: 'POST',
    headers: {
      host: 'localhost:3212',
      origin: 'http://localhost:3212',
      'content-type': 'application/json',
      cookie: 'cora_session=' + token,
    },
    body: JSON.stringify(payload),
  });
}
function snapshot() {
  return db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
}
test('selected note actor cannot become another cookie actor before route; no first DDL or row', async () => {
  const before = snapshot();
  const result = await POST(
    req({ action: 'note', actorId: a.id, brand: 'B', title: '원제목', text: '  원문\n유지  ' })
  );
  assert.equal(result.status, 401);
  assert.deepEqual(snapshot(), before);
});
test('mismatched link actor is rejected before URL validation and first DDL; no fetch', async () => {
  const before = snapshot();
  const result = await POST(
    req({ action: 'link', actorId: a.id, brand: 'B', url: 'http://example.test/never-fetch' })
  );
  assert.equal(result.status, 401);
  assert.deepEqual(snapshot(), before);
});
test('selected delete actor cannot remove current cookie own row; all stored rows exact', async () => {
  const k = knowledge(s),
    source = k.addNote(b.id, 'B', '남겨둘 자료', '삭제하면 안 되는 원문');
  const before = db.prepare('SELECT * FROM knowledge_sources ORDER BY rowid').all(),
    schema = snapshot();
  const result = await POST(req({ action: 'delete', actorId: a.id, id: source.id }));
  assert.equal(result.status, 401);
  assert.deepEqual(db.prepare('SELECT * FROM knowledge_sources ORDER BY rowid').all(), before);
  assert.deepEqual(snapshot(), schema);
});
test('same actor and legacy note caller preserve exact text; same actor delete permitted', async () => {
  for (const actor of [b.id, undefined]) {
    const response = await POST(
      req({ action: 'note', actorId: actor, brand: 'B', title: '원제목', text: '  원문\n유지  ' })
    );
    assert.equal(response.status, 201);
    const v = await response.json();
    assert.equal(v.source.preview, '  원문\n유지  ');
    const row = db.prepare('SELECT text FROM knowledge_sources WHERE id=?').get(v.source.id) as {
      text: string;
    };
    assert.equal(row.text, '  원문\n유지  ');
    const deleted = await POST(req({ action: 'delete', actorId: actor, id: v.source.id }));
    assert.equal(deleted.status, 200);
    assert.deepEqual(await deleted.json(), { deleted: true });
  }
});
