import { test } from 'node:test';
import assert from 'node:assert/strict';
import { instagramPayload, BlotatoAdapter } from '@/features/publishing/services/blotato';
import { CoraStore } from '@/lib/db/store';
import { outline, ideasFor, sampleBrief } from '@/features/card-editor/utils/model';
const input = {
  accountId: 'acct-1',
  text: 'Approved caption',
  mediaUrls: ['https://media.example.test/approved.png'],
};
test('Blotato contract keeps schedule at root and rejects ambiguous/past time or private media', () => {
  const p = instagramPayload({ ...input, scheduledTime: '2035-01-01T09:00:00+09:00' });
  assert.equal(p.scheduledTime, '2035-01-01T00:00:00.000Z');
  assert.equal(p.post.content.platform, p.post.target.targetType);
  assert.equal('scheduledTime' in p.post, false);
  for (const t of ['2035-01-01T09:00', '2000-01-01T00:00:00Z'])
    assert.throws(() => instagramPayload({ ...input, scheduledTime: t }));
  for (const url of [
    'http://example.test/a',
    'https://127.0.0.1/a',
    'https://user:pw@example.test/a',
  ])
    assert.throws(() => instagramPayload({ ...input, mediaUrls: [url] }));
});
test('Blotato transport contract separates submission, scheduled, published and unknown; never retries POST', async () => {
  const calls: { url: string; method: string; body: any }[] = [];
  let response: any = { postSubmissionId: 'sub-1' };
  let timeout = false;
  const transport = async (url: any, init: any) => {
    calls.push({
      url: String(url),
      method: init.method,
      body: init.body ? JSON.parse(init.body) : null,
    });
    if (timeout) throw new Error('timeout with private details');
    return new Response(JSON.stringify(response), { status: 200 });
  };
  const a = new BlotatoAdapter('test-key-not-real', transport as typeof fetch);
  assert.equal((await a.submit(input)).state, 'submitted');
  assert.equal(calls[0].url, 'https://backend.blotato.com/v2/posts');
  assert.equal(calls[0].body.post.accountId, 'acct-1');
  response = {
    postSubmissionId: 'sub-1',
    status: 'scheduled',
    scheduledTime: '2035-01-01T00:00:00Z',
  };
  assert.equal((await a.status('sub-1')).state, 'scheduled');
  response = {
    postSubmissionId: 'sub-1',
    status: 'published',
    publicUrl: 'https://www.instagram.com/p/test/',
  };
  assert.equal((await a.status('sub-1')).state, 'published');
  response = { postSubmissionId: 'wrong', status: 'published', publicUrl: 'https://example.test/' };
  assert.equal((await a.status('sub-1')).state, 'unknown');
  timeout = true;
  const before = calls.length;
  const r = await a.submit(input);
  assert.equal(r.state, 'unknown');
  assert.equal(calls.length, before + 1);
  assert.ok(!JSON.stringify(r).includes('private'));
});
test('Publication preparation locks approved version, deduplicates, isolates users and reacts to edits/revocation', () => {
  const s = new CoraStore(':memory:');
  try {
    const a = s.signup('pub-owner@example.test', 'password-123'),
      b = s.signup('pub-review@example.test', 'password-123');
    const d = outline(sampleBrief, ideasFor(sampleBrief)[0]),
      p = s.save(a.id, d)!;
    const r = s.requestReview(a.id, p.id, 1, b.email)!;
    assert.throws(() => s.preparePublication(a.id, r.id, 'brand', ''));
    s.decideReview(b.id, r.id, 'approved', 'OK');
    const job = s.preparePublication(a.id, r.id, 'Brand', '');
    assert.equal(s.preparePublication(a.id, r.id, 'brand', '').id, job.id);
    assert.equal(job.effectiveStatus, 'awaiting_connection');
    for (let i = 0; i < 51; i++) s.preparePublication(a.id, r.id, 'extra-' + i, '');
    assert.equal(s.publications(a.id).length, 50);
    assert.equal(s.preparePublication(a.id, r.id, 'brand', '').id, job.id);
    assert.equal(s.publications(b.id).length, 0);
    assert.throws(() => s.preparePublication(b.id, r.id, 'brand', ''), /NOT_FOUND/);
    s.save(a.id, { ...d, caption: 'Changed' }, p.id, 1);
    assert.equal(s.publications(a.id)[0].effectiveStatus, 'needs_review');
    assert.equal(s.publications(a.id, job.id)[0].caption, d.caption);
    assert.throws(() => s.preparePublication(a.id, r.id, 'brand', ''));
    assert.equal(s.cancelPublication(b.id, job.id), false);
    assert.equal(s.cancelPublication(a.id, job.id), true);
    assert.equal(s.publications(a.id, job.id)[0].effectiveStatus, 'cancelled');
    const r2 = s.requestReview(a.id, p.id, 2, b.email)!;
    s.decideReview(b.id, r2.id, 'approved', 'OK');
    s.preparePublication(a.id, r2.id, 'brand', '');
    s.cancelReview(a.id, r2.id);
    assert.equal(s.publications(a.id).find(x => x.version === 2)?.effectiveStatus, 'needs_review');
  } finally {
    s.close();
  }
});
