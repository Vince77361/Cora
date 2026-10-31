import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
import type { SimulationProvider } from '@/features/publishing/services/queue';
function setup(file = ':memory:') {
  const s = new CoraStore(file),
    a = s.signup('queue-owner@example.test', 'password123'),
    b = s.signup('queue-review@example.test', 'password123'),
    draft = outline(sampleBrief, ideasFor(sampleBrief)[0]),
    p = s.save(a.id, draft)!,
    r = s.requestReview(a.id, p.id, 1, b.email)!;
  s.decideReview(b.id, r.id, 'approved', 'OK');
  const pub = s.preparePublication(a.id, r.id, 'brand', '');
  return { s, a, b, draft, p, r, pub };
}
const provider: SimulationProvider = {
  async submit() {
    return { state: 'submitted', submissionId: 'sub-1' };
  },
  async status(id) {
    return { state: 'published', submissionId: id, publicUrl: 'https://example.test/post' };
  },
};
test('Durable queue survives reopen, deduplicates, polls at 10s, retains audit after source deletion', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-queue-'));
  let f = setup(path.join(dir, 'db.sqlite'));
  let s = f.s;
  try {
    const id = s.publicationQueue.enqueue(f.a.id, f.pub.id, 1000);
    assert.equal(s.publicationQueue.enqueue(f.a.id, f.pub.id, 1000), id);
    await s.publicationQueue.tick(f.a.id, id, provider, 1000);
    s.close();
    s = new CoraStore(path.join(dir, 'db.sqlite'));
    let polls = 0;
    const p = {
      ...provider,
      async status(id: string) {
        polls++;
        return provider.status(id);
      },
    };
    await s.publicationQueue.tick(f.a.id, id, p, 10999);
    assert.equal(polls, 0);
    await s.publicationQueue.tick(f.a.id, id, p, 11000);
    assert.equal(polls, 1);
    assert.equal(s.publicationQueue.list(f.a.id)[0].state, 'published');
    assert.equal(s.publicationQueue.list(f.a.id)[0].attempts, 1);
    s.delete(f.a.id, f.p.id, 1);
    assert.equal(s.publicationQueue.list(f.a.id)[0].draft_id, null);
    const inspect = new DatabaseSync(path.join(dir, 'db.sqlite'));
    try {
      assert.equal(
        (
          inspect.prepare('SELECT snapshot FROM publication_queue WHERE id=?').get(id) as {
            snapshot: string;
          }
        ).snapshot,
        '{}'
      );
    } finally {
      inspect.close();
    }
    assert.ok(s.publicationQueue.history(f.a.id, id).length >= 5);
    assert.equal(s.publicationQueue.list(f.b.id).length, 0);
    assert.throws(() => s.publicationQueue.history(f.b.id, id), /NOT_FOUND/);
  } finally {
    s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test('Concurrent workers only submit once; expired submit lease becomes unknown without retry', async () => {
  const f = setup();
  try {
    const q = f.s.publicationQueue,
      id = q.enqueue(f.a.id, f.pub.id, 0);
    let release!: (x: any) => void,
      calls = 0;
    const waiting: SimulationProvider = {
      ...provider,
      submit: () => {
        calls++;
        return new Promise(r => (release = r));
      },
    };
    const first = q.tick(f.a.id, id, waiting, 1);
    await q.tick(f.a.id, id, waiting, 2);
    assert.equal(calls, 1);
    await q.tick(f.a.id, id, waiting, 30001);
    assert.equal(q.list(f.a.id)[0].state, 'unknown');
    release({ state: 'submitted', submissionId: 'late' });
    await first;
    await q.tick(f.a.id, id, waiting, 60000);
    assert.equal(calls, 1);
    assert.equal(q.list(f.a.id)[0].state, 'unknown');
  } finally {
    f.s.close();
  }
});
test('Ambiguous sends never retry; known IDs reconcile conservatively and reject mismatched results', async () => {
  const f = setup();
  try {
    const q = f.s.publicationQueue,
      id = q.enqueue(f.a.id, f.pub.id, 0);
    await q.tick(
      f.a.id,
      id,
      {
        ...provider,
        async submit() {
          throw Error('private secret');
        },
      },
      1
    );
    await q.tick(f.a.id, id, provider, 50000);
    assert.equal(q.list(f.a.id)[0].attempts, 1);
    assert.equal(q.list(f.a.id)[0].state, 'unknown');
    assert.ok(!JSON.stringify(q.history(f.a.id, id)).includes('private'));
  } finally {
    f.s.close();
  }
  const g = setup();
  try {
    const q = g.s.publicationQueue,
      id = q.enqueue(g.a.id, g.pub.id, 0);
    await q.tick(g.a.id, id, provider, 0);
    await q.tick(
      g.a.id,
      id,
      {
        ...provider,
        async status() {
          return {
            state: 'published',
            submissionId: 'wrong',
            publicUrl: 'https://example.test/wrong',
          };
        },
      },
      10000
    );
    assert.equal(q.list(g.a.id)[0].state, 'unknown');
    assert.equal(q.list(g.a.id)[0].submission_id, 'sub-1');
    await q.tick(g.a.id, id, provider, 20000);
    assert.equal(q.list(g.a.id)[0].state, 'published');
    assert.equal(q.list(g.a.id)[0].attempts, 1);
  } finally {
    g.s.close();
  }
});
test('Approval edits, revocation, cancellation and deletion block unstarted work', async () => {
  for (const change of ['edit', 'revoke', 'cancel', 'delete']) {
    const f = setup();
    try {
      const q = f.s.publicationQueue,
        id = q.enqueue(f.a.id, f.pub.id, 0);
      if (change === 'edit') f.s.save(f.a.id, { ...f.draft, caption: 'new' }, f.p.id, 1);
      if (change === 'revoke') f.s.cancelReview(f.a.id, f.r.id);
      if (change === 'cancel') f.s.cancelPublication(f.a.id, f.pub.id);
      if (change === 'delete') f.s.delete(f.a.id, f.p.id, 1);
      let calls = 0;
      await q.tick(
        f.a.id,
        id,
        {
          ...provider,
          async submit() {
            calls++;
            return provider.submit(f.p);
          },
        },
        1
      );
      assert.equal(calls, 0);
      assert.equal(q.list(f.a.id)[0].state, 'blocked');
    } finally {
      f.s.close();
    }
  }
  const f = setup();
  try {
    const q = f.s.publicationQueue,
      id = q.enqueue(f.a.id, f.pub.id, 0);
    assert.equal(q.cancel(f.b.id, id), false);
    assert.equal(q.cancel(f.a.id, id), true);
    await q.tick(f.a.id, id, provider, 1);
    assert.equal(q.list(f.a.id)[0].state, 'cancelled');
  } finally {
    f.s.close();
  }
});

test('Separate database connections cannot acquire the same send and cannot cancel after claim', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cora-workers-')),
    f = setup(path.join(dir, 'db.sqlite')),
    second = new CoraStore(path.join(dir, 'db.sqlite'));
  try {
    const id = f.s.publicationQueue.enqueue(f.a.id, f.pub.id, 0);
    let calls = 0,
      release!: (x: any) => void;
    const slow: SimulationProvider = {
      ...provider,
      submit: () => {
        calls++;
        return new Promise(r => (release = r));
      },
    };
    const first = f.s.publicationQueue.tick(f.a.id, id, slow, 1);
    await second.publicationQueue.tick(f.a.id, id, slow, 2);
    assert.equal(second.publicationQueue.cancel(f.a.id, id), false);
    release({ state: 'submitted', submissionId: 'shared' });
    await first;
    assert.equal(calls, 1);
    assert.equal(second.publicationQueue.list(f.a.id)[0].state, 'submitted');
  } finally {
    second.close();
    f.s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
